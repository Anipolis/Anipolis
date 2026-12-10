-- リポストの数に、引用リポスト（posts.quoted_post_id がその投稿を指す投稿）も含める。
--
-- これまで get_post_counts の repost_count は reposts の行だけを数えていたので、
-- 引用だけされた投稿は数が 0 のままで、引用した本人の画面でもリポストの記号に色が付かなかった。
--
-- 1) repost_count = そのままのリポスト（reposts）＋ 引用（posts.quoted_post_id）
-- 2) quoted_by_me を追加（自分が引用しているか。リポストの記号の色に使う）。
--    reposted_by_me は今までどおり「そのままのリポスト」だけを表す（メニューの「リポストを取り消す」に使うため）。
--
-- 返す列が増えるので DROP して作り直す（CREATE OR REPLACE は返す列を変えられない）。
-- この migration ファイルは 1 つのトランザクションで流れるので、関数が無い瞬間は外から見えない。
-- 表のロックは取らない（関数の定義だけを入れ替える）。
--
-- 新旧どちらのアプリとも動く:
--   - 古いアプリ × 新しい関数: 増えた列は読まれない。リポストの数に引用が入るだけ。
--   - 新しいアプリ × 古い関数: quoted_by_me が無いので false として扱う。
--
-- 引用の数え方は返信（reply_counts）と同じで、引用した投稿の公開範囲は見ない（数だけを返す）。
-- 引用した投稿の一覧（GET /api/posts/[id]/quotes）は RLS を通すので、見えない投稿は一覧に出ない。
-- 索引は posts_quoted_post_id_idx（027）を使う。

DROP FUNCTION IF EXISTS get_post_counts(uuid[], uuid);

CREATE FUNCTION get_post_counts(
    p_post_ids  uuid[],
    p_user_id   uuid DEFAULT NULL
)
RETURNS TABLE(
    post_id          uuid,
    like_count       bigint,
    repost_count     bigint,
    reply_count      bigint,
    liked_by_me      boolean,
    reposted_by_me   boolean,
    bookmarked_by_me boolean,
    quoted_by_me     boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF coalesce(cardinality(p_post_ids), 0) > 200 THEN
        RAISE EXCEPTION 'too many post ids (max 200)';
    END IF;

    RETURN QUERY
    WITH ids AS (
        -- 呼び出し元が閲覧できる投稿だけを集計対象にする
        SELECT DISTINCT p.id
        FROM public.posts p
        WHERE p.id = ANY(p_post_ids)
          AND public.can_view_profile_content(p.user_id)
          AND (NOT p.hidden_by_admin OR public.is_current_user_admin())
    ),
    like_counts AS (
        SELECT l.post_id, COUNT(*) AS cnt
        FROM likes l
        JOIN ids ON ids.id = l.post_id
        GROUP BY l.post_id
    ),
    repost_counts AS (
        SELECT r.post_id, COUNT(*) AS cnt
        FROM reposts r
        JOIN ids ON ids.id = r.post_id
        GROUP BY r.post_id
    ),
    quote_counts AS (
        SELECT q.quoted_post_id, COUNT(*) AS cnt
        FROM posts q
        JOIN ids ON ids.id = q.quoted_post_id
        GROUP BY q.quoted_post_id
    ),
    reply_counts AS (
        SELECT po.parent_id, COUNT(*) AS cnt
        FROM posts po
        JOIN ids ON ids.id = po.parent_id
        GROUP BY po.parent_id
    ),
    user_likes AS (
        SELECT l.post_id
        FROM likes l
        JOIN ids ON ids.id = l.post_id
        WHERE l.user_id = p_user_id
          AND p_user_id = auth.uid()
    ),
    user_reposts AS (
        SELECT r.post_id
        FROM reposts r
        JOIN ids ON ids.id = r.post_id
        WHERE r.user_id = p_user_id
          AND p_user_id = auth.uid()
    ),
    user_quotes AS (
        SELECT DISTINCT q.quoted_post_id
        FROM posts q
        JOIN ids ON ids.id = q.quoted_post_id
        WHERE q.user_id = p_user_id
          AND p_user_id = auth.uid()
    ),
    user_bookmarks AS (
        SELECT b.post_id
        FROM bookmarks b
        JOIN ids ON ids.id = b.post_id
        WHERE b.user_id = p_user_id
          AND p_user_id = auth.uid()
    )
    SELECT
        ids.id                                      AS post_id,
        COALESCE(lc.cnt,  0)                        AS like_count,
        COALESCE(rc.cnt,  0) + COALESCE(qc.cnt, 0)  AS repost_count,
        COALESCE(rpc.cnt, 0)                        AS reply_count,
        (ul.post_id  IS NOT NULL)                   AS liked_by_me,
        (ur.post_id  IS NOT NULL)                   AS reposted_by_me,
        (ub.post_id  IS NOT NULL)                   AS bookmarked_by_me,
        (uq.quoted_post_id IS NOT NULL)             AS quoted_by_me
    FROM ids
    LEFT JOIN like_counts    lc  ON lc.post_id        = ids.id
    LEFT JOIN repost_counts  rc  ON rc.post_id        = ids.id
    LEFT JOIN quote_counts   qc  ON qc.quoted_post_id = ids.id
    LEFT JOIN reply_counts   rpc ON rpc.parent_id     = ids.id
    LEFT JOIN user_likes     ul  ON ul.post_id        = ids.id
    LEFT JOIN user_reposts   ur  ON ur.post_id        = ids.id
    LEFT JOIN user_quotes    uq  ON uq.quoted_post_id = ids.id
    LEFT JOIN user_bookmarks ub  ON ub.post_id        = ids.id;
END;
$$;

REVOKE ALL ON FUNCTION get_post_counts(uuid[], uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_post_counts(uuid[], uuid) TO anon, authenticated, service_role;
