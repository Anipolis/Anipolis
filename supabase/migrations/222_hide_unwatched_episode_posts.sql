-- ================================================================
-- 222_hide_unwatched_episode_posts.sql
-- まだ見ていない話数の実況を、タイムラインに出さない設定（ネタバレ防止）
--
-- これまでのネタバレ防止は、作品ごとのルームのミュート（080 anime_mutes）で「放送後3日間」のように
-- 日数を選ぶ形だった。本当に言いたいのは「自分が見るまで隠して」なので、日数はその代わりでしかなく、
-- 3日で見られなかった週は漏れ、早く見た週は隠れすぎる。
--
-- マイリストの話数の記録（user_anime_list.progress）より先の話数ルームの投稿を隠す。
-- 見て記録すれば出てくるので、解除の操作も期限も要らない。作品ごとの設定も要らず、スイッチ1つで済む。
--
-- 方針:
--   * 設定は本人にしか関係しないので、他人から読める profiles ではなく、本人だけが読める表に置く。
--   * 隠すのはアプリ側（enrichPostsWithCounts）。作品のミュート・アカウントのミュートと同じ場所で外す。
--   * 対象は「見ている」「見たい」「中断」の作品。「見た」は全部見ているので隠すものが無く、
--     「やめた」はネタバレを気にしない。マイリストに無い作品は対象にしない。
--   * 話数ルームの話数は通算（186）。マイリストの記録はシーズンの中の話数なので、188 と同じく
--     episode_room_bounds の season_first で読み替える。
-- ================================================================

CREATE TABLE IF NOT EXISTS public.user_timeline_settings (
    user_id                 uuid        PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    hide_unwatched_episodes boolean     NOT NULL DEFAULT false,
    updated_at              timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_timeline_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_timeline_settings_select_own" ON public.user_timeline_settings;
CREATE POLICY "user_timeline_settings_select_own"
    ON public.user_timeline_settings FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_timeline_settings_insert_own" ON public.user_timeline_settings;
CREATE POLICY "user_timeline_settings_insert_own"
    ON public.user_timeline_settings FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_timeline_settings_update_own" ON public.user_timeline_settings;
CREATE POLICY "user_timeline_settings_update_own"
    ON public.user_timeline_settings FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

REVOKE ALL ON public.user_timeline_settings FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.user_timeline_settings TO authenticated;
GRANT ALL ON public.user_timeline_settings TO service_role;

-- ----------------------------------------------------------------
-- 渡した作品のうち、まだ見ていない話数を隠す対象の作品と、「ここまで見た」通算の話数を返す。
-- 設定がオフなら何も返さない。話数ルームの話数がこれより大きい投稿を、アプリが外す。
-- 一覧に出てきた作品だけを渡す（マイリスト全部の範囲を毎回計算しない）
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_unwatched_episode_limits(p_anime_ids integer[])
RETURNS TABLE (
    anime_id integer,
    watched_through integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
    -- user_anime_list.anime_id は bigint、episode_room_bounds の引数は integer
    SELECT l.anime_id::integer,
           (l.progress + COALESCE(b.season_first, 1) - 1)::integer AS watched_through
      FROM public.user_anime_list l
      LEFT JOIN LATERAL public.episode_room_bounds(l.anime_id::integer) b ON true
     WHERE l.user_id = auth.uid()
       AND l.anime_id = ANY (p_anime_ids)
       AND l.status IN ('watching', 'plan_to_watch', 'on_hold')
       AND EXISTS (
           SELECT 1
             FROM public.user_timeline_settings s
            WHERE s.user_id = auth.uid()
              AND s.hide_unwatched_episodes
       );
$$;

REVOKE ALL ON FUNCTION public.get_unwatched_episode_limits(integer[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unwatched_episode_limits(integer[]) TO authenticated, service_role;
