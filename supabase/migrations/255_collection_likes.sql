-- ================================================================
-- 255_collection_likes.sql
-- コレクションにいいねを付けられるようにする（#526）。いいねしたコレクションは /collections に並び、あとから開ける。
--
-- * 付けられるのは、自分に見えている、ほかの人の公開のコレクションだけ（user_collections の RLS: 鍵・ブロック・BAN）。
--   他人に見える書き込みなので、130 の方針どおり β権限とアカウント状態を求める
-- * 誰が付けたかを読めるのは、付けた本人とコレクションの持ち主だけ（投稿・アクティビティのいいねと同じ。214）。
--   ほかの人には、数だけを get_collection_like_count() で返す
-- * 持ち主への通知は 256
-- ================================================================

SET lock_timeout = '5s';

CREATE TABLE public.collection_likes (
    collection_id uuid        NOT NULL REFERENCES public.user_collections(id) ON DELETE CASCADE,
    user_id       uuid        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (collection_id, user_id)
);

-- 「いいねしたコレクション」を新しい順に読む
CREATE INDEX collection_likes_user_created_idx ON public.collection_likes (user_id, created_at DESC);

ALTER TABLE public.collection_likes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_likes_select_self_or_collection_owner"
    ON public.collection_likes FOR SELECT
    USING (
        auth.uid() = user_id
        OR EXISTS (
            SELECT 1 FROM public.user_collections c
            WHERE c.id = collection_likes.collection_id AND c.user_id = auth.uid()
        )
    );

CREATE POLICY "collection_likes_insert_self_on_visible_public"
    ON public.collection_likes FOR INSERT
    WITH CHECK (
        auth.uid() = user_id
        AND public.has_beta_write_access()
        AND public.is_profile_active_for_writes(user_id)
        AND EXISTS (
            SELECT 1 FROM public.user_collections c
            WHERE c.id = collection_likes.collection_id
              AND c.is_public
              AND c.user_id <> auth.uid()
        )
    );

CREATE POLICY "collection_likes_delete_self"
    ON public.collection_likes FOR DELETE
    USING (auth.uid() = user_id);

REVOKE ALL ON public.collection_likes FROM anon, authenticated;
GRANT SELECT, DELETE ON public.collection_likes TO authenticated;
GRANT INSERT (collection_id, user_id) ON public.collection_likes TO authenticated;

-- いいねの数。見えないコレクション・無いコレクションは NULL（数からも存在が分からない）。
-- SECURITY DEFINER なので、見えてよいかをここで確かめる（条件は user_collections の SELECT ポリシーと同じ）
CREATE FUNCTION public.get_collection_like_count(p_collection_id uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT (SELECT count(*) FROM public.collection_likes l WHERE l.collection_id = c.id)
    FROM public.user_collections c
    WHERE c.id = p_collection_id
      AND (auth.uid() = c.user_id OR (c.is_public AND public.can_view_profile_content(c.user_id)));
$$;

REVOKE ALL ON FUNCTION public.get_collection_like_count(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_collection_like_count(uuid) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
