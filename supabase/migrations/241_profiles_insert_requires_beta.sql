-- 241: プロフィールを作れるのは、クローズドβに参加している人だけにする（#240）
--
-- profiles の INSERT は「自分の行であること」しか見ていなかった（002）。招待の画面を通らずに
-- 登録した人も、REST でプロフィールを直接作れた。118 がここを対象外にしたのは、招待を使った直後は
-- JWT に beta_member がまだ載っていないことがあり、JWT を見ると正規の登録が止まるため。
--
-- そこで JWT ではなく auth.users の app_metadata を直接見る。beta_member は招待の償還や Discord の
-- 確認のときにサーバーが service role で書くので、書いた直後から効く（ログインし直しを待たない）。
-- 一般公開で app_config.closed_beta を false にすれば、この条件は常に通る（has_beta_write_access と同じ）。
--
-- ロック: DROP POLICY / CREATE POLICY は profiles に ACCESS EXCLUSIVE を取るが、行は読まないので一瞬で済む。

CREATE OR REPLACE FUNCTION public.can_create_own_profile()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        NOT COALESCE(
            (SELECT (value #>> '{}')::boolean FROM public.app_config WHERE key = 'closed_beta'),
            false
        )
        OR EXISTS (
            SELECT 1
            FROM auth.users u
            WHERE u.id = auth.uid()
              AND u.raw_app_meta_data -> 'beta_member' = 'true'::jsonb
        );
$$;

-- ポリシーの中で呼ぶので、ログイン済みの人には実行を許す。返すのは自分が作れるかどうかだけ
REVOKE ALL ON FUNCTION public.can_create_own_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_create_own_profile() TO authenticated, service_role;

-- 本番には同じ条件のポリシーが2本ある（002 のものと、migration に無い "Users can insert own profile"）。
-- 許可のポリシーは OR で合わさるので、両方を外してから1本にまとめる
DROP POLICY IF EXISTS "profiles: 自分のプロフィールを作成可" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "profiles_insert_own_when_member" ON public.profiles;

CREATE POLICY "profiles_insert_own_when_member"
    ON public.profiles FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = id AND public.can_create_own_profile());
