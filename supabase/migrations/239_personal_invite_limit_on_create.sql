-- 個人の招待リンク: 新しく作る前に、必ず本数の上限を確かめる。
--
-- 238 の ensure_personal_invite は、作り直し（今のリンクがある）のときだけ「24 時間に 10 本まで」を確かめていた。
-- revoke_invite（150）は本人の招待も失効できるので、失効させてから取り直すと今のリンクが無い扱いになり、
-- 上限を通らずに行を増やせた。今のリンクがあるかどうかに関わらず、INSERT の前に数える。
-- ほかは 238 と同じ。

CREATE OR REPLACE FUNCTION public.ensure_personal_invite(p_reset boolean DEFAULT false)
RETURNS TABLE (code text, use_count integer, max_uses integer) AS $$
DECLARE
    current_user_id uuid := auth.uid();
    caller_is_beta_member boolean;
    current_invite public.invites%ROWTYPE;
    has_current_invite boolean;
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

    has_current_invite := FOUND;

    IF has_current_invite AND NOT COALESCE(p_reset, false) THEN
        RETURN QUERY SELECT current_invite.code, current_invite.use_count, current_invite.max_uses;
        RETURN;
    END IF;

    -- 新しく作るのは 24 時間に 10 本まで（行を際限なく増やさせない）。
    -- 今のリンクがあるかどうかに関わらず、作る前に数える。revoke_invite で自分のリンクを失効させてから
    -- 取り直しても、同じ上限に当たる。上限で止まったときは、今のリンクを失効させない
    SELECT count(*)
      INTO recent_link_count
      FROM public.invites i
     WHERE i.created_by = current_user_id
       AND i.is_personal
       AND i.created_at > now() - interval '24 hours';

    IF recent_link_count >= 10 THEN
        RAISE EXCEPTION 'invite reset limit reached' USING DETAIL = 'INVITE_RESET_LIMIT';
    END IF;

    IF has_current_invite THEN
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
