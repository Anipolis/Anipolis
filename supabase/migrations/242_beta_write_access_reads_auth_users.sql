-- 242: 書き込みの資格の判定が、参加の印を auth.users からも読むようにする
--
-- has_beta_write_access()（118）は JWT の app_metadata.beta_member だけを見ていた。印は、招待の償還や
-- Discord の確認のあとにサーバーが service role で付ける。そのときのログインの JWT は印を付ける前に
-- 発行されたものなので、次に JWT が更新されるまで（最長で1時間ほど）、登録したばかりの人は投稿・いいね・
-- フォローなどを RLS に断られていた（42501）。入口の確認（hooks）は auth.getUser() の結果を見るので通り、
-- 画面には入れるのに書けない、という状態になる。
--
-- JWT に無いときは auth.users を見る。印を付けた直後から効く。JWT に印がある人は今までどおり先に通るので、
-- 参加済みの人の書き込みで auth.users を読むことは無い（OR は左から順に確かめ、通った時点で止まる）。
-- 厳しさは変わらない（通るのは、サーバーが印を付けた人だけ）。
--
-- アプリ側でも、印を付けた直後にログインを取り直すようにした（grantBetaAccess）。こちらは、画面が古いビルドの
-- ままでも効くようにするためと、取り直しに失敗したときの備え。

CREATE OR REPLACE FUNCTION public.has_beta_write_access()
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
        OR COALESCE((auth.jwt() -> 'app_metadata' ->> 'beta_member')::boolean, false)
        OR EXISTS (
            SELECT 1
            FROM auth.users u
            WHERE u.id = auth.uid()
              AND u.raw_app_meta_data -> 'beta_member' = 'true'::jsonb
        )
        OR public.is_current_user_admin();
$$;

-- 権限は 118 のまま（ポリシーの中で呼ぶので anon・authenticated にも実行を許す）
REVOKE ALL ON FUNCTION public.has_beta_write_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_beta_write_access() TO anon, authenticated, service_role;
