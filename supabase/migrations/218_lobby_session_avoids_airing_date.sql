-- 作品ルーム（room_type = 'global'）が開けず 404 になる作品があった。
--
-- 作品ルームの放送枠（room_kind = 'global'・room_key = 'lobby'）は、初めて開いたときに
-- ensure_global_anime_lobby_session（078）が作る。日付（room_date）には放送開始日を入れていたが、
-- broadcast_room_sessions には (anime_id, room_date) の一意制約があるので、同じ日に話数の放送枠
-- （しょぼいカレンダーから入った初回放送など）がある作品では INSERT が一意制約に当たって失敗していた。
-- ON CONFLICT は (anime_id, room_kind, room_key) だけを見ていたので、この衝突は拾えない。
--
-- 作品ルームの放送枠の日付は画面にも並びにも使っていない（入口は /lobby で、期限は 9999 年）。
-- 空いている日までさかのぼって入れる。すでにある作品ルームの日付は動かさない。
--
-- ロック: 関数の定義を入れ替えるだけで、表のロックは取らない。権限（anon / authenticated の EXECUTE）は
-- CREATE OR REPLACE でそのまま残る。
CREATE OR REPLACE FUNCTION public.ensure_global_anime_lobby_session(p_anime_id integer)
RETURNS SETOF public.broadcast_room_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    target_anime public.anime%ROWTYPE;
    lobby_date date;
    lobby_at timestamptz;
    lobby_closes_at CONSTANT timestamptz := '9999-12-31 23:59:59+00';
BEGIN
    SELECT * INTO target_anime FROM public.anime WHERE id = p_anime_id;
    IF NOT FOUND OR target_anime.room_type <> 'global' THEN
        RETURN;
    END IF;

    IF EXISTS (
        SELECT 1
          FROM public.broadcast_room_sessions session
         WHERE session.anime_id = p_anime_id
           AND session.room_kind = 'global'
           AND session.room_key = 'lobby'
    ) THEN
        -- すでにある作品ルームは、期限だけ直す（078 と同じ）
        UPDATE public.broadcast_room_sessions session
           SET posting_closes_at = lobby_closes_at
         WHERE session.anime_id = p_anime_id
           AND session.room_kind = 'global'
           AND session.room_key = 'lobby'
           AND session.posting_closes_at IS DISTINCT FROM lobby_closes_at;
    ELSE
        lobby_date := COALESCE(target_anime.aired_from::date, target_anime.created_at::date, CURRENT_DATE);
        -- 同じ日にほかの放送枠があると (anime_id, room_date) の一意制約に当たるので、空いている日までさかのぼる
        WHILE EXISTS (
            SELECT 1
              FROM public.broadcast_room_sessions session
             WHERE session.anime_id = p_anime_id
               AND session.room_date = lobby_date
        ) LOOP
            lobby_date := lobby_date - 1;
        END LOOP;
        lobby_at := lobby_date::timestamp AT TIME ZONE 'Asia/Tokyo';

        INSERT INTO public.broadcast_room_sessions (
            anime_id,
            room_date,
            room_kind,
            room_key,
            scheduled_at,
            duration_minutes,
            posting_opens_at,
            posting_closes_at
        )
        VALUES (
            target_anime.id,
            lobby_date,
            'global',
            'lobby',
            lobby_at,
            1,
            lobby_at,
            lobby_closes_at
        )
        -- 同時に開いた人が先に作っていたら何もしない（下の SELECT がその行を返す）
        ON CONFLICT DO NOTHING;
    END IF;

    RETURN QUERY
        SELECT session.*
          FROM public.broadcast_room_sessions session
         WHERE session.anime_id = p_anime_id
           AND session.room_kind = 'global'
           AND session.room_key = 'lobby';
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_global_anime_lobby_session(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_global_anime_lobby_session(integer) TO anon, authenticated;
