-- 招待コードの確認・償還をサーバー（service role）だけの経路に寄せる準備と、コードの強化（#220）。
--
-- これまで check_invite_code は anon / authenticated に、redeem_invite は authenticated に EXECUTE があり、
-- PostgREST を直接呼べば /auth のレート制限を通らずに招待コードを総当たりできた。authenticated には
-- Auth API で登録すれば誰でもなれる（#240）ので、anon だけを外しても塞がらない。
-- 発行するコードも gen_random_uuid() の先頭 10 桁（40 bit）だけだった。
--
-- この migration はアプリの deploy より前に流す（今のアプリのままでも動く）。
--   1) redeem_invite_for_user: サーバーが確かめた user_id を受け取って償還する、service role 専用の関数。
--      本文は 112 の redeem_invite と同じで、auth.uid() の代わりに p_user_id を使う。
--   2) create_invite: 新しく発行するコードを UUID の 32 桁すべてにする（version・variant の桁を除く 122 bit が乱数）。
--      本文は 130 と同じ。発行済みの 10 桁のコードはそのまま使える（照合は桁数を問わない）。
--
-- check_invite_code と redeem_invite を anon / authenticated から外すのは、アプリを deploy した後の migration 220 で行う。
-- 先に外すと、deploy 前のアプリの未ログインの確認（anon）と償還（authenticated）がすべて失敗し、新規登録が止まる。

-- ----------------------------------------------------------------
-- 1) redeem_invite_for_user
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.redeem_invite_for_user(p_user_id uuid, p_code text)
RETURNS void AS $$
DECLARE
    normalized_code text := upper(trim(p_code));
    target_invite public.invites%ROWTYPE;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'user required';
    END IF;

    -- 同一ユーザーが既に許可済みなら冪等に成功扱いとする（付与だけ失敗した人がログインし直せるように）
    IF EXISTS (SELECT 1 FROM public.invite_redemptions r WHERE r.user_id = p_user_id) THEN
        RETURN;
    END IF;

    IF normalized_code IS NULL OR normalized_code = '' THEN
        RAISE EXCEPTION 'invite invalid' USING DETAIL = 'INVITE_INVALID';
    END IF;

    SELECT *
      INTO target_invite
      FROM public.invites i
     WHERE i.code = normalized_code
     FOR UPDATE;

    IF NOT FOUND OR target_invite.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION 'invite invalid' USING DETAIL = 'INVITE_INVALID';
    END IF;

    IF target_invite.expires_at IS NOT NULL AND target_invite.expires_at <= now() THEN
        RAISE EXCEPTION 'invite expired' USING DETAIL = 'INVITE_EXPIRED';
    END IF;

    IF target_invite.use_count >= target_invite.max_uses THEN
        RAISE EXCEPTION 'invite exhausted' USING DETAIL = 'INVITE_EXHAUSTED';
    END IF;

    -- 同時多重リクエスト対策：並行トランザクションが先に償還を挿入していた場合は
    -- unique_violation で失敗させず冪等に成功扱いとし、use_count も増やさない。
    INSERT INTO public.invite_redemptions (invite_id, user_id)
    VALUES (target_invite.id, p_user_id)
    ON CONFLICT (user_id) DO NOTHING;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    UPDATE public.invites
       SET use_count = use_count + 1
     WHERE id = target_invite.id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- user_id を引数で受けるので、クライアント（anon / authenticated）には決して開けない
REVOKE ALL ON FUNCTION public.redeem_invite_for_user(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_invite_for_user(uuid, text) TO service_role;

-- ----------------------------------------------------------------
-- 2) create_invite: コードを 32 桁にする（本文は 130 と同じ）
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_invite(
    p_max_uses integer DEFAULT 1,
    p_expires_at timestamptz DEFAULT NULL
)
RETURNS text AS $$
DECLARE
    current_user_id uuid := auth.uid();
    caller_is_admin boolean;
    caller_is_beta_member boolean;
    normalized_max_uses integer := GREATEST(1, COALESCE(p_max_uses, 1));
    normalized_expires_at timestamptz := p_expires_at;
    active_invite_count integer;
    generated_code text;
    attempt integer := 0;
BEGIN
    IF current_user_id IS NULL THEN
        RAISE EXCEPTION 'login required';
    END IF;

    -- 停止・期限内制限中のアカウントに招待を発行させない（#233）。
    -- β権限だけを見ていたため、制限中でもコードを配って新規参加者を増やせた。
    IF NOT public.is_profile_active_for_writes(current_user_id) THEN
        RAISE EXCEPTION 'account restricted' USING DETAIL = 'INVITE_ACCOUNT_RESTRICTED';
    END IF;

    caller_is_admin := public.is_current_user_admin();
    caller_is_beta_member := COALESCE(
        (auth.jwt() -> 'app_metadata' ->> 'beta_member')::boolean,
        false
    );

    IF NOT caller_is_admin AND NOT caller_is_beta_member THEN
        -- β許可を持たないユーザーに発行させると自己招待でゲートを迂回できる
        RAISE EXCEPTION 'beta membership required' USING DETAIL = 'INVITE_FORBIDDEN';
    END IF;

    IF NOT caller_is_admin THEN
        -- 非管理者は1コードあたり最大10回まで、有効期限は最長30日にクランプ
        normalized_max_uses := LEAST(normalized_max_uses, 10);
        normalized_expires_at := LEAST(COALESCE(normalized_expires_at, now() + interval '30 days'), now() + interval '30 days');

        SELECT count(*)
          INTO active_invite_count
          FROM public.invites i
         WHERE i.created_by = current_user_id
           AND i.revoked_at IS NULL
           AND i.use_count < i.max_uses
           AND (i.expires_at IS NULL OR i.expires_at > now());

        IF active_invite_count >= 3 THEN
            RAISE EXCEPTION 'invite creation limit reached'
                USING DETAIL = 'INVITE_CREATE_LIMIT';
        END IF;
    END IF;

    LOOP
        attempt := attempt + 1;
        -- UUID の 32 桁すべて（122 bit）。先頭 10 桁（40 bit）だと総当たりの余地が残る（#220）
        generated_code := upper(replace(gen_random_uuid()::text, '-', ''));

        BEGIN
            INSERT INTO public.invites (code, created_by, max_uses, expires_at)
            VALUES (generated_code, current_user_id, normalized_max_uses, normalized_expires_at);
            RETURN generated_code;
        EXCEPTION WHEN unique_violation THEN
            IF attempt >= 5 THEN
                RAISE EXCEPTION 'failed to generate a unique invite code';
            END IF;
        END;
    END LOOP;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.create_invite(integer, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_invite(integer, timestamptz) TO authenticated, service_role;
