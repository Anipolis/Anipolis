-- ============================================================
-- 251_mylist_rewatch_count: マイリストの「見返した回数」（#356）
-- ============================================================
-- MyAnimeList や AniList から移ってきた人の見返した回数が、読み込みで捨てられていた。
--
-- 方針:
--   * 初回は数えない（2周見たら 1）。MyAnimeList の my_times_watched、AniList の repeat と同じ数え方。
--   * 回数は本人が入れる。「完了」にしても自動では増やさない（初回か見返しかを決められない）。
--   * 見える人は視聴ステータス・スコアと同じ（119 のマイリストの公開設定）。
--   * 範囲（0〜999）の CHECK は 252 で NOT VALID で付け、253 で検査する。
--
-- ロック: user_anime_list に ACCESS EXCLUSIVE を短く取る（既定値が定数なので、行は書き換えない）。
-- 順序: 新しいビルドはこの列を読むので、ビルドより先に本番へ流す。古いビルドはこの列を使わないので、先に流しても動く。

SET lock_timeout = '5s';

ALTER TABLE public.user_anime_list ADD COLUMN rewatch_count smallint NOT NULL DEFAULT 0;

-- ---------- 変えた日時（189）: 見返した回数が変わったときも動かす ----------
CREATE OR REPLACE FUNCTION public.touch_mylist_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF (NEW.status, NEW.score, NEW.progress, NEW.started_on, NEW.finished_on, NEW.rewatch_count)
       IS DISTINCT FROM (OLD.status, OLD.score, OLD.progress, OLD.started_on, OLD.finished_on, OLD.rewatch_count) THEN
        NEW.updated_at := now();
    ELSE
        NEW.updated_at := OLD.updated_at;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.touch_mylist_updated_at() FROM PUBLIC, anon, authenticated;

-- ---------- 一括取り込み（202）: 見返した回数も入れる。ほかは 202 と同じ ----------
CREATE OR REPLACE FUNCTION public.import_mylist_entries(p_entries jsonb, p_overwrite boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    uid uuid := auth.uid();
    total integer;
    inserted_count integer := 0;
    updated_count integer := 0;
BEGIN
    IF uid IS NULL THEN
        RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
    END IF;
    IF jsonb_typeof(p_entries) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'entries must be an array' USING ERRCODE = '22023';
    END IF;
    total := jsonb_array_length(p_entries);
    IF total > 500 THEN
        RAISE EXCEPTION 'too many entries (max 500)' USING ERRCODE = '22023';
    END IF;
    IF total = 0 THEN
        RETURN jsonb_build_object('inserted', 0, 'updated', 0, 'skipped', 0);
    END IF;

    PERFORM set_config('anipolis.mylist_import', 'on', true);

    WITH src AS (
        SELECT DISTINCT ON (e.anime_id)
            e.anime_id, e.status, e.score, GREATEST(COALESCE(e.progress, 0), 0) AS progress,
            -- 日付の順番が逆なら見始めた日を捨てる（アプリでも直しているが、制約違反で 500 件まとめて落とさないため）
            CASE WHEN e.started_on > e.finished_on THEN NULL ELSE e.started_on END AS started_on,
            e.finished_on,
            -- GREATEST・LEAST は NULL を無視して 0 にするので、回数が無いとき（NULL）を先に分ける
            CASE WHEN e.rewatch_count IS NOT NULL THEN LEAST(GREATEST(e.rewatch_count, 0), 999) END AS rewatch_count
        FROM jsonb_to_recordset(p_entries)
            AS e(anime_id integer, status text, score smallint, progress integer, started_on date, finished_on date,
                 rewatch_count integer)
        WHERE e.anime_id IS NOT NULL
        ORDER BY e.anime_id
    ),
    written AS (
        INSERT INTO public.user_anime_list AS l (user_id, anime_id, status, score, progress, started_on, finished_on, rewatch_count)
        SELECT uid, s.anime_id, s.status, s.score, s.progress, s.started_on, s.finished_on,
               COALESCE(s.rewatch_count, 0)
        FROM src s
        ON CONFLICT (user_id, anime_id) DO UPDATE
            SET status = EXCLUDED.status,
                score = COALESCE(EXCLUDED.score, l.score),
                progress = EXCLUDED.progress,
                -- 空の日付は今の値を残すが、残した値とファイルの値で順番が逆になるなら、残した方を空にする
                -- （180 の user_anime_list_watch_dates_order に反して同じ回の 500 件が落ちないように）
                started_on = CASE
                    WHEN EXCLUDED.started_on IS NULL AND l.started_on > COALESCE(EXCLUDED.finished_on, l.finished_on) THEN NULL
                    ELSE COALESCE(EXCLUDED.started_on, l.started_on)
                END,
                finished_on = CASE
                    WHEN EXCLUDED.finished_on IS NULL AND l.finished_on < COALESCE(EXCLUDED.started_on, l.started_on) THEN NULL
                    ELSE COALESCE(EXCLUDED.finished_on, l.finished_on)
                END,
                -- 取り込み側に回数が無ければ（EXCLUDED では 0 と見分けられないので src を見る）今の値を残す
                rewatch_count = COALESCE(
                    (SELECT s.rewatch_count FROM src s WHERE s.anime_id = EXCLUDED.anime_id), l.rewatch_count
                )
            WHERE p_overwrite
        RETURNING (xmax = 0) AS is_insert
    )
    SELECT count(*) FILTER (WHERE is_insert), count(*) FILTER (WHERE NOT is_insert)
    INTO inserted_count, updated_count
    FROM written;

    PERFORM set_config('anipolis.mylist_import', 'off', true);

    RETURN jsonb_build_object(
        'inserted', inserted_count,
        'updated', updated_count,
        'skipped', total - inserted_count - updated_count
    );
END;
$$;

REVOKE ALL ON FUNCTION public.import_mylist_entries(jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_mylist_entries(jsonb, boolean) TO authenticated;
