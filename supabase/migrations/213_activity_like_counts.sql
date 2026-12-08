-- ================================================================
-- 213_activity_like_counts.sql
-- 1. 記録（mylist_activities）のいいねの数を返す関数を足す
-- 2. notify_on_follow() に search_path を付け、API からの実行権限を外す
--
-- 1. は 214 の準備。mylist_activity_likes は「記録が見える人なら誰でも」行を読めて、公開の記録に
--    いいねした人の ID が、鍵アカウントやブロックの相手のものも含めて未ログインでも並んだ。
--    214 で、投稿のいいね（likes）と同じく「付けた本人と記録の持ち主だけ」に絞る。
--    絞ると行を数えられなくなるので、数だけを返す関数を先に用意する（投稿の get_post_counts と同じ形）。
--    この 213 は足すだけで、今の動きは変えない。アプリが関数を使うようになってから 214 を流す。
--
--    - SECURITY DEFINER なので、見えてよい記録かをここで確かめる。条件は記録の SELECT ポリシー（181）と同じ:
--      本人か、プロフィールを読めて（鍵・BAN・ブロック）マイリストが公開の人の記録
--    - 見えない記録・無い記録は行を返さない（数からも存在が分からない）
--
-- 2. notify_on_follow()（026）は、SECURITY DEFINER の関数でただ一つ search_path が無かった
--    （2026-12-08 に本番の pg_proc で確認）。トリガー専用なので、ほかのトリガー関数と同じく実行権限も外す。
--    中身は本番の定義のまま。
-- ================================================================

CREATE OR REPLACE FUNCTION public.get_activity_like_counts(p_activity_ids uuid[])
RETURNS TABLE (activity_id uuid, like_count bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF COALESCE(cardinality(p_activity_ids), 0) > 200 THEN
        RAISE EXCEPTION 'too many activity ids' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    SELECT a.id, count(l.user_id)
    FROM public.mylist_activities a
    LEFT JOIN public.mylist_activity_likes l ON l.activity_id = a.id
    WHERE a.id = ANY (p_activity_ids)
      AND (
          auth.uid() = a.user_id
          OR (
              public.can_view_profile_content(a.user_id)
              AND EXISTS (
                  SELECT 1
                  FROM public.profiles p
                  WHERE p.id = a.user_id
                    AND p.list_is_public = true
              )
          )
      )
    GROUP BY a.id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_activity_like_counts(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_activity_like_counts(uuid[]) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.notify_on_follow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.notifications (recipient_id, actor_id, type, post_id)
    VALUES (NEW.following_id, NEW.follower_id, 'follow', NULL);
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_on_follow() FROM PUBLIC, anon, authenticated;
