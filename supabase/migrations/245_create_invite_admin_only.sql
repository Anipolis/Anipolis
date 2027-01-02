-- ================================================================
-- 245_create_invite_admin_only.sql
-- 招待コードの発行（create_invite）を管理者だけにする（#820）。
--
-- 参加者の招待は 238 から1人1本のリンク（ensure_personal_invite）になり、回数と期限を決めて発行する画面は
-- 管理画面の「招待管理」だけになった。管理者以外の発行の道（10回まで・30日まで・同時に3つまで）を消す。
-- 管理者の発行は 219 と同じ（回数と期限は指定どおり、コードは UUID の 32 桁）。
-- 本番に、管理者以外が発行して残っている有効なコードは無い（2027-01-02 に確認）。
--
-- ロック: 関数の置き換えだけで、表のロックは取らない。
-- 古いビルドとの順序: #819 より新しいビルドは、管理者以外から create_invite を呼ばない。
-- ================================================================

SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.create_invite(
    p_max_uses integer DEFAULT 1,
    p_expires_at timestamptz DEFAULT NULL
)
RETURNS text AS $$
DECLARE
    current_user_id uuid := auth.uid();
    generated_code text;
    attempt integer := 0;
BEGIN
    IF current_user_id IS NULL THEN
        RAISE EXCEPTION 'login required';
    END IF;

    -- 停止・期限内制限中のアカウントに招待を発行させない（#233）
    IF NOT public.is_profile_active_for_writes(current_user_id) THEN
        RAISE EXCEPTION 'account restricted' USING DETAIL = 'INVITE_ACCOUNT_RESTRICTED';
    END IF;

    IF NOT public.is_current_user_admin() THEN
        RAISE EXCEPTION 'admin required' USING DETAIL = 'INVITE_FORBIDDEN';
    END IF;

    LOOP
        attempt := attempt + 1;
        -- UUID の 32 桁すべて（122 bit）。先頭 10 桁（40 bit）だと総当たりの余地が残る（#220）
        generated_code := upper(replace(gen_random_uuid()::text, '-', ''));

        BEGIN
            INSERT INTO public.invites (code, created_by, max_uses, expires_at)
            VALUES (generated_code, current_user_id, GREATEST(1, COALESCE(p_max_uses, 1)), p_expires_at);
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
