-- ================================================================
-- 212_mfa_gate.sql
-- 二段階認証を設定した人は、コードを入れるまで DB を使えないようにする。
--
-- Supabase はパスワード（や Discord など）だけで本物のログイン（aal1）を発行する。これまで
-- コード入力を求めていたのはアプリの画面だけで、Supabase の API を直接呼べば、コードを
-- 入れていないログインのまま読み書きできた。判定を DB の入口に置く。
--
--   1. mfa_satisfied(): 今のログインで DB を使ってよいか。二段階認証を済ませている（aal2）か、
--      そもそも設定していなければ true。未ログイン・service role（auth.uid() が無い）も true
--   2. require_mfa_when_enrolled(): PostgREST がリクエストごとに最初に呼ぶ（pgrst.db_pre_request）。
--      表も RPC（SECURITY DEFINER の関数を含む）もここ1か所で止まり、403（42501 insufficient_aal）を返す
--   3. PostgREST を通らない経路には、同じ判定の制限つきポリシーを置く
--      - storage.objects（Storage の API）
--      - posts（Realtime の購読。supabase_realtime に入っている表のうち、公開範囲のあるもの）
--
-- 177（管理者は aal2 のときだけ管理者）とは役割が違い、両方要る。
-- 177 は設定を強制する側、こちらは設定した人のログインを本物にする側。
--
-- 適用: 設定している人がいない間は、誰にも影響しない（全員 mfa_satisfied() = true）。
-- ポリシーの追加は posts と storage.objects に一瞬だけ ACCESS EXCLUSIVE を取る（走査はしない）。
--
-- 戻し方: 入口の関数が壊れると API がすべて止まる。そのときは次の2行で外す。
--   ALTER ROLE authenticator RESET pgrst.db_pre_request;
--   NOTIFY pgrst, 'reload config';
-- ================================================================

CREATE OR REPLACE FUNCTION public.mfa_satisfied()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
        OR NOT EXISTS (
            SELECT 1
            FROM auth.mfa_factors f
            WHERE f.user_id = auth.uid()
              AND f.status = 'verified'
        );
$$;

REVOKE ALL ON FUNCTION public.mfa_satisfied() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mfa_satisfied() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.require_mfa_when_enrolled()
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
    IF NOT public.mfa_satisfied() THEN
        RAISE EXCEPTION 'insufficient_aal'
            USING ERRCODE = '42501',
                  HINT = '二段階認証のコードを入力してください';
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.require_mfa_when_enrolled() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.require_mfa_when_enrolled() TO anon, authenticated, service_role;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.require_mfa_when_enrolled';

DROP POLICY IF EXISTS "posts: 二段階認証のコード待ちは使えない" ON public.posts;
CREATE POLICY "posts: 二段階認証のコード待ちは使えない"
    ON public.posts
    AS RESTRICTIVE
    FOR ALL
    TO authenticated
    USING ((SELECT public.mfa_satisfied()))
    WITH CHECK ((SELECT public.mfa_satisfied()));

DROP POLICY IF EXISTS "storage: 二段階認証のコード待ちは使えない" ON storage.objects;
CREATE POLICY "storage: 二段階認証のコード待ちは使えない"
    ON storage.objects
    AS RESTRICTIVE
    FOR ALL
    TO authenticated
    USING ((SELECT public.mfa_satisfied()))
    WITH CHECK ((SELECT public.mfa_satisfied()));

NOTIFY pgrst, 'reload config';
