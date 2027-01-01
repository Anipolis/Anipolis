-- 招待を「1人1本のリンク」にする。
--
-- これまでは、利用者が使用回数（1〜10）と有効期限（最長30日）を決めて招待コードを発行していた。
-- 決めるのは運営でよく、利用者がやるのは「送る」だけでよい。1人に1本、期限のないリンクを持たせる。
--
--   1) invites.is_personal: 個人の招待リンクの印。有効なものは1人1本（部分一意索引）
--   2) ensure_personal_invite(p_reset): 自分のリンクを返す。無ければ作る。p_reset なら今のリンクを失効させて作り直す
--   3) get_my_invitees(): 自分の招待で参加した人
--   4) get_invite_inviter(p_code): 有効な個人のリンクの持ち主（登録画面の「〇〇さんから招待されました」用。service role だけ）
--   5) check_invite_code / redeem_invite_for_user: 発行者が利用制限中の招待は使えないようにする
--
-- 個人のリンクは 1本で 100 人まで。ふつうに使って届く数ではなく、リンクが意図しない場所に広まったときに
-- 自動で止まるための上限。画面には出さない。届いたら作り直せば続けられる。
--
-- 今のアプリ（古いビルド）のままでも動く。create_invite・revoke_invite は変えていない。
-- 管理者以外の create_invite を閉じるのは、本番のビルドが新しくなってから別の migration で行う
-- （先に閉じると、古いビルドの「招待コードを発行」が失敗する）。
--
-- ロック: invites は小さい表（本番は1行）。ADD COLUMN（定数の DEFAULT）と CREATE INDEX は一瞬で終わる。

-- ----------------------------------------------------------------
-- 1) 個人の招待リンクの印
-- ----------------------------------------------------------------
ALTER TABLE public.invites
    ADD COLUMN IF NOT EXISTS is_personal boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS invites_one_personal_link_per_user_idx
    ON public.invites (created_by)
    WHERE is_personal AND revoked_at IS NULL;

-- ----------------------------------------------------------------
-- 2) ensure_personal_invite
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_personal_invite(p_reset boolean DEFAULT false)
RETURNS TABLE (code text, use_count integer, max_uses integer) AS $$
DECLARE
    current_user_id uuid := auth.uid();
    caller_is_beta_member boolean;
    current_invite public.invites%ROWTYPE;
    recent_link_count integer;
    generated_code text;
    attempt integer := 0;
BEGIN
    IF current_user_id IS NULL THEN
        RAISE EXCEPTION 'login required';
    END IF;

    -- 発行の条件は create_invite（130・219）と同じ
    IF NOT public.is_profile_active_for_writes(current_user_id) THEN
        RAISE EXCEPTION 'account restricted' USING DETAIL = 'INVITE_ACCOUNT_RESTRICTED';
    END IF;

    caller_is_beta_member := COALESCE(
        (auth.jwt() -> 'app_metadata' ->> 'beta_member')::boolean,
        false
    );
    IF NOT public.is_current_user_admin() AND NOT caller_is_beta_member THEN
        -- 参加資格の無い人に作らせると、自分のリンクを自分で使って入口を通れる
        RAISE EXCEPTION 'beta membership required' USING DETAIL = 'INVITE_FORBIDDEN';
    END IF;

    -- 同じ人の同時の呼び出し（画面を2つ開く、続けて押す）を1つずつにする
    PERFORM pg_advisory_xact_lock(hashtextextended('personal_invite:' || current_user_id::text, 0));

    SELECT *
      INTO current_invite
      FROM public.invites i
     WHERE i.created_by = current_user_id
       AND i.is_personal
       AND i.revoked_at IS NULL
     FOR UPDATE;

    IF FOUND AND NOT COALESCE(p_reset, false) THEN
        RETURN QUERY SELECT current_invite.code, current_invite.use_count, current_invite.max_uses;
        RETURN;
    END IF;

    IF FOUND THEN
        -- 作り直しは 24 時間に 10 回まで（行を際限なく増やさせない）
        SELECT count(*)
          INTO recent_link_count
          FROM public.invites i
         WHERE i.created_by = current_user_id
           AND i.is_personal
           AND i.created_at > now() - interval '24 hours';

        IF recent_link_count >= 10 THEN
            RAISE EXCEPTION 'invite reset limit reached' USING DETAIL = 'INVITE_RESET_LIMIT';
        END IF;

        UPDATE public.invites SET revoked_at = now() WHERE id = current_invite.id;
    END IF;

    LOOP
        attempt := attempt + 1;
        -- UUID の 32 桁すべて（122 bit、219 と同じ）
        generated_code := upper(replace(gen_random_uuid()::text, '-', ''));

        BEGIN
            INSERT INTO public.invites (code, created_by, max_uses, expires_at, is_personal)
            VALUES (generated_code, current_user_id, 100, NULL, true);
            RETURN QUERY SELECT generated_code, 0, 100;
            RETURN;
        EXCEPTION WHEN unique_violation THEN
            IF attempt >= 5 THEN
                RAISE EXCEPTION 'failed to generate a unique invite code';
            END IF;
        END;
    END LOOP;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.ensure_personal_invite(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_personal_invite(boolean) TO authenticated, service_role;

-- ----------------------------------------------------------------
-- 3) get_my_invitees
--    invite_redemptions はクライアントから読めない（112）。自分の招待で参加した人だけを、新しい順に返す。
--    ブロックの関係にある相手は出さない。total は出さなかった分を除いた人数。
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_invitees()
RETURNS TABLE (user_id uuid, redeemed_at timestamptz, total bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT r.user_id, r.redeemed_at, count(*) OVER () AS total
      FROM public.invite_redemptions r
      JOIN public.invites i ON i.id = r.invite_id
     WHERE i.created_by = auth.uid()
       AND r.user_id <> auth.uid()
       AND NOT public.is_blocked_between(auth.uid(), r.user_id)
     ORDER BY r.redeemed_at DESC, r.user_id
     LIMIT 200;
$$;

REVOKE ALL ON FUNCTION public.get_my_invitees() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_invitees() TO authenticated, service_role;

-- ----------------------------------------------------------------
-- 4) get_invite_inviter
--    使える個人のリンクの持ち主を返す。管理者が作るコード（個人のリンクでないもの）は返さない。
--    コードを当てる手がかりを増やさないよう、check_invite_code と同じく service role だけが呼べる（220）。
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_invite_inviter(p_code text)
RETURNS TABLE (username text, display_name text, avatar_url text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT p.username, p.display_name, p.avatar_url
      FROM public.invites i
      JOIN public.profiles p ON p.id = i.created_by
     WHERE i.code = upper(trim(p_code))
       AND i.is_personal
       AND i.revoked_at IS NULL
       AND i.use_count < i.max_uses
       AND (i.expires_at IS NULL OR i.expires_at > now())
       AND public.is_profile_active_for_writes(i.created_by);
$$;

REVOKE ALL ON FUNCTION public.get_invite_inviter(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_invite_inviter(text) TO service_role;

-- ----------------------------------------------------------------
-- 5) 発行者が利用制限中の招待は使えない
--    制限中は発行できない（130）が、発行済みの招待は使えた。期限のないリンクでは、制限されたあとも
--    ずっと人を呼べてしまう。制限が明ければまた使える。
--    発行者が退会した招待（created_by が NULL）は、退会のときに失効している（150）。
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_invite_code(p_code text)
RETURNS boolean AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.invites i
         WHERE i.code = upper(trim(p_code))
           AND i.revoked_at IS NULL
           AND i.use_count < i.max_uses
           AND (i.expires_at IS NULL OR i.expires_at > now())
           AND public.is_profile_active_for_writes(i.created_by)
    );
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE;

-- 本文は 219 と同じ。発行者の利用制限の確認だけを足した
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

    IF NOT public.is_profile_active_for_writes(target_invite.created_by) THEN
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

-- CREATE OR REPLACE は権限を変えないが、220 の状態（service role だけ）を書いておく
REVOKE ALL ON FUNCTION public.check_invite_code(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_invite_code(text) TO service_role;
REVOKE ALL ON FUNCTION public.redeem_invite_for_user(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_invite_for_user(uuid, text) TO service_role;
