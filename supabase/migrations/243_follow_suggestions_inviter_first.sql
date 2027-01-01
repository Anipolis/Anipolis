-- 243: フォローのおすすめの先頭に、招待してくれた人を出す
--
-- 招待リンクで登録した人が最初に知っているのは、招待してくれた人だけ。ところがおすすめは
-- 「共通の作品が多い人」「最近よく投稿している人」だけで決めていたので、招待してくれた人は
-- たまたま条件に合ったときにしか出ず、理由も「最近よく投稿しています」になっていた。
--
--   * 招待してくれた人を先頭に出し、is_inviter で知らせる（画面は「招待してくれた人」と出す）
--   * 対象は個人の招待リンク（invites.is_personal）で登録した人。登録の画面で
--     「〇〇さんから招待されました」と名前を出しているのと同じ範囲（管理者が配るコードは対象外）
--   * すでにフォロー中・申請中・ミュート中なら出さない。鍵アカウントは出す（知っている相手なので。
--     押すとフォロー申請になる）。BAN 中の人は出さない
--   * あわせて、ブロックの関係にある人はどの理由でも出さない（押してもフォローできないため）
--
-- 招待した側には何も伝えない。フォローされたときに、ふつうのフォローの通知が届くだけ。
-- 戻り値に列を足すので、関数を作り直す（列を読まない古いビルドはそのまま動く）。

-- 自分を招待した人。invite_redemptions は利用者から読めないので、定義者の権限で自分の分だけを返す
CREATE OR REPLACE FUNCTION public.get_my_inviter_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT i.created_by
    FROM public.invite_redemptions r
    JOIN public.invites i ON i.id = r.invite_id
    WHERE r.user_id = auth.uid()
      AND i.is_personal
    ORDER BY r.redeemed_at
    LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_my_inviter_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_inviter_id() TO authenticated;

DROP FUNCTION IF EXISTS public.get_follow_suggestions(integer);

CREATE FUNCTION public.get_follow_suggestions(p_limit integer DEFAULT 5)
RETURNS TABLE (
    user_id uuid,
    username text,
    display_name text,
    avatar_url text,
    shared_count integer,
    shared_titles text[],
    is_inviter boolean
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    WITH params AS (
        SELECT LEAST(GREATEST(COALESCE(p_limit, 5), 1), 20) AS lim
    ),
    -- 誰に対しても外す相手（自分・フォロー中・申請中・ミュート中）
    excluded_base AS (
        SELECT auth.uid() AS id
        UNION
        SELECT f.following_id FROM public.follows f WHERE f.follower_id = auth.uid()
        UNION
        SELECT r.target_id FROM public.follow_requests r WHERE r.requester_id = auth.uid()
        UNION
        SELECT m.muted_id FROM public.user_mutes m WHERE m.muter_id = auth.uid()
    ),
    inviter AS (
        SELECT pr.id AS user_id
        FROM public.profiles pr
        WHERE pr.id = public.get_my_inviter_id()
          AND pr.id NOT IN (SELECT id FROM excluded_base WHERE id IS NOT NULL)
          AND NOT public.is_profile_banned(pr.id)
    ),
    -- 知らない人として勧める相手からは、鍵アカウントと、先頭に出す招待してくれた人も外す
    excluded AS (
        SELECT id FROM excluded_base
        UNION
        SELECT pr.id FROM public.profiles pr WHERE pr.is_private
        UNION
        SELECT i.user_id FROM inviter i
    ),
    mine AS (
        SELECT l.anime_id, l.updated_at
        FROM public.user_anime_list l
        WHERE l.user_id = auth.uid()
          AND l.status <> 'dropped'
        ORDER BY l.updated_at DESC
        LIMIT 200
    ),
    shared AS (
        SELECT
            l.user_id,
            count(*)::integer AS shared_count,
            max(l.updated_at) AS last_at,
            (array_agg(a.title ORDER BY m.updated_at DESC))[1:2] AS shared_titles
        FROM mine m
        JOIN public.user_anime_list l ON l.anime_id = m.anime_id
        JOIN public.anime a ON a.id = m.anime_id
        WHERE l.status <> 'dropped'
          AND l.user_id NOT IN (SELECT id FROM excluded WHERE id IS NOT NULL)
          AND NOT public.is_profile_banned(l.user_id)
        GROUP BY l.user_id
        ORDER BY count(*) DESC, max(l.updated_at) DESC
        LIMIT (SELECT lim FROM params)
    ),
    active AS (
        SELECT p.user_id, count(*) AS post_count, max(p.created_at) AS last_at
        FROM public.posts p
        WHERE p.created_at > now() - interval '14 days'
          AND NOT p.hidden_by_admin
          AND NOT public.is_profile_banned(p.user_id)
          AND p.user_id NOT IN (SELECT id FROM excluded WHERE id IS NOT NULL)
          AND p.user_id NOT IN (SELECT s.user_id FROM shared s)
        GROUP BY p.user_id
        ORDER BY count(*) DESC, max(p.created_at) DESC
        LIMIT (SELECT lim FROM params)
    ),
    ranked AS (
        SELECT i.user_id, 0 AS shared_count, ARRAY[]::text[] AS shared_titles, -1 AS bucket, 0::bigint AS score, now() AS last_at
        FROM inviter i
        UNION ALL
        SELECT s.user_id, s.shared_count, s.shared_titles, 0, s.shared_count::bigint, s.last_at
        FROM shared s
        UNION ALL
        SELECT a.user_id, 0, ARRAY[]::text[], 1, a.post_count, a.last_at
        FROM active a
    )
    SELECT r.user_id, pr.username, pr.display_name, pr.avatar_url, r.shared_count, r.shared_titles, r.bucket = -1
    FROM ranked r
    JOIN public.profiles pr ON pr.id = r.user_id
    WHERE NOT public.is_blocked_between(auth.uid(), r.user_id)
    ORDER BY r.bucket, r.score DESC, r.last_at DESC
    LIMIT (SELECT lim FROM params);
$$;

REVOKE ALL ON FUNCTION public.get_follow_suggestions(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_follow_suggestions(integer) TO authenticated;
