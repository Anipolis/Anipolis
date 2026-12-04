-- ================================================================
-- 211_trending_hashtags_exclude_blocked.sql
-- トレンドのハッシュタグ集計から、見ている人とブロック関係にある相手の投稿を除く（#367）。
--
-- 141 でブロックを can_view_profile_content() に入れたが、get_trending_hashtags は
-- 公開プロフィール・BAN の判定を関数の中に直接持っていて、ブロックが反映されていなかった。
-- 120 の関数をそのまま置き換え、visible_posts に is_blocked_between() の検査だけを足す。
--
-- - is_blocked_between() は引数が NULL なら false を返すので、未ログインの結果は変わらない
-- - ログイン中は、ブロックした・された相手の投稿の分だけ件数が人ごとに変わる。
--   トレンドを返すページ・API は共有キャッシュ（s-maxage など）を付けていない
-- ================================================================

CREATE OR REPLACE FUNCTION public.get_trending_hashtags(limit_count integer DEFAULT 10)
RETURNS TABLE(name text, post_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    WITH visible_posts AS (
        -- トレンドに乗せてよい投稿: 直近24時間・管理者非表示でない・
        -- 公開プロフィール・BAN されていない作者・見ている人とブロック関係にない作者のもの
        SELECT p.id, p.broadcast_room_session_id, p.event_id
        FROM   public.posts p
        JOIN   public.profiles pr ON pr.id = p.user_id
        WHERE  p.created_at > now() - interval '24 hours'
          AND  NOT p.hidden_by_admin
          AND  pr.is_private = false
          AND  NOT EXISTS (
                   SELECT 1
                   FROM public.account_moderation am
                   WHERE am.user_id = p.user_id
                     AND am.status = 'banned'
               )
          AND  NOT public.is_blocked_between(auth.uid(), p.user_id)
    ),
    tagged_posts AS (
        SELECT lower(h.name) AS name, ph.post_id
        FROM   public.hashtags h
        JOIN   public.post_hashtags ph ON ph.hashtag_id = h.id
        JOIN   visible_posts p         ON p.id = ph.post_id

        UNION

        -- 放送ルームのルームリンク: アニメの公式ハッシュタグ(なければタイトル正規化)で集計
        SELECT room_tag.name, p.id AS post_id
        FROM   visible_posts p
        JOIN   public.broadcast_room_sessions brs ON brs.id = p.broadcast_room_session_id
        JOIN   public.anime a                     ON a.id = brs.anime_id
        LEFT JOIN LATERAL (
            SELECT lower(regexp_replace(btrim(official_tags.tag), '^#+', '')) AS name
            FROM   unnest(coalesce(a.official_hashtag, ARRAY[]::text[])) AS official_tags(tag)
            WHERE  length(regexp_replace(btrim(official_tags.tag), '^#+', '')) > 0
            LIMIT  1
        ) official ON true
        CROSS JOIN LATERAL (
            SELECT lower(
                regexp_replace(
                    regexp_replace(a.title, '[[:space:]]+', '', 'g'),
                    '[^[:alnum:]_]',
                    '',
                    'g'
                )
            ) AS name
        ) fallback
        CROSS JOIN LATERAL (
            SELECT coalesce(nullif(official.name, ''), nullif(fallback.name, '')) AS name
        ) room_tag
        WHERE  p.broadcast_room_session_id IS NOT NULL
          AND  room_tag.name IS NOT NULL
          AND  (NOT a.hidden_by_admin OR public.is_current_user_admin())

        UNION

        -- イベントルームのルームリンク: イベントに設定されたタグで集計(中止イベントは除外)
        SELECT lower(regexp_replace(btrim(e.hashtag), '^#+', '')) AS name, p.id AS post_id
        FROM   visible_posts p
        JOIN   public.events e ON e.id = p.event_id
        WHERE  p.event_id IS NOT NULL
          AND  NOT e.is_cancelled
          AND  length(regexp_replace(btrim(e.hashtag), '^#+', '')) > 0
    )
    SELECT tagged_posts.name, COUNT(DISTINCT tagged_posts.post_id) AS post_count
    FROM   tagged_posts
    GROUP  BY tagged_posts.name
    ORDER  BY post_count DESC, tagged_posts.name ASC
    LIMIT  limit_count;
$$;
