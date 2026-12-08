-- ================================================================
-- 214_activity_likes_select_own_or_owner.sql
-- 記録のいいね（mylist_activity_likes）は、付けた本人と記録の持ち主だけが読めるようにする。
--
-- 181 の SELECT は「記録が見えるか」だけを見ていた。公開の記録にいいねすると、鍵アカウントの人や
-- ブロックしている相手のものも含めて、誰がいつ付けたかが未ログインでも REST API から読めた。
-- 投稿のいいね（likes_select_self_or_post_author）と同じ範囲に絞る。
--
-- - 数は get_activity_like_counts()（213）が返す。アプリがこの関数を使うようになってから流す
--   （先に流すと、古いアプリではいいねの数が自分の分しか数えられなくなる。エラーにはならない）
-- - 付ける（INSERT）・外す（DELETE）のポリシーと、持ち主への通知（SECURITY DEFINER のトリガー）は変わらない
-- - 記録を上書きするトリガー（record_mylist_activity、SECURITY DEFINER）がいいねの有無を見るのも変わらない
-- ================================================================

DO $$
DECLARE
    policy_name text;
BEGIN
    FOR policy_name IN
        SELECT polname
        FROM pg_policy
        WHERE polrelid = 'public.mylist_activity_likes'::regclass
          AND polcmd = 'r'
    LOOP
        EXECUTE format('DROP POLICY %I ON public.mylist_activity_likes', policy_name);
    END LOOP;
END $$;

CREATE POLICY "mylist_activity_likes_select_self_or_activity_owner"
    ON public.mylist_activity_likes FOR SELECT
    USING (
        auth.uid() = user_id
        OR EXISTS (
            SELECT 1
            FROM public.mylist_activities a
            WHERE a.id = mylist_activity_likes.activity_id
              AND a.user_id = auth.uid()
        )
    );
