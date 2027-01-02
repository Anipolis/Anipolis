-- ================================================================
-- 254_collection_item_notes.sql
-- コレクションの作品に「ひとこと」を付けられるようにする（#526）。
--
-- * user_collection_items.note（100文字まで。空なら NULL）。見える相手はコレクションの作品と同じ（179 の RLS）
-- * 並びの置き換え set_collection_items()（192）に p_notes を足す。p_anime_ids と同じ長さで渡す。
--   渡さないとき（作品ページから1つ足す・外すなど）は、段と同じく、残る作品の今のひとことを引き継ぐ。
--   引数は既定値つきで足すだけなので、2つ・3つの引数で呼ぶ今のアプリもそのまま動く
-- * 取り込み copy_collection()（194）は変えない。ひとことは書いた人の言葉なので、写さない
--
-- ロック: user_collection_items に ACCESS EXCLUSIVE を短く取る。本番の行はまだごく少ない（コレクション1件）ので、
-- CHECK は分けずに付ける。
-- ================================================================

SET lock_timeout = '5s';

ALTER TABLE public.user_collection_items ADD COLUMN note text;

ALTER TABLE public.user_collection_items
    -- squawk-ignore constraint-missing-not-valid -- 行がごく少ない表
    ADD CONSTRAINT user_collection_items_note_length
    CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 100);

-- 引数を足すので、作り直す（同じ名前で引数違いの関数が2つあると、どちらを呼ぶか決まらない）
-- squawk-ignore ban-drop-function -- すぐ下で引数を足して作り直す。今のアプリの呼び方もそのまま動く
DROP FUNCTION public.set_collection_items(uuid, bigint[], smallint[]);

CREATE FUNCTION public.set_collection_items(
    p_collection_id uuid,
    p_anime_ids bigint[],
    p_tiers smallint[] DEFAULT NULL,
    p_notes text[] DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    current_user_id uuid := auth.uid();
    ids bigint[] := COALESCE(p_anime_ids, ARRAY[]::bigint[]);
    tier_count integer;
    readable_count integer;
    previous_ids bigint[];
    previous_tiers smallint[];
    previous_notes text[];
BEGIN
    IF current_user_id IS NULL THEN
        RAISE EXCEPTION 'login required';
    END IF;
    -- 自分のコレクションか（他人のものは、見えていても「無い」と同じに扱う）。同時の保存は順番にする
    SELECT cardinality(c.tiers) INTO tier_count
    FROM public.user_collections c
    WHERE c.id = p_collection_id AND c.user_id = current_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'collection not found' USING ERRCODE = 'P0002';
    END IF;
    IF cardinality(ids) > 100 THEN
        RAISE EXCEPTION 'too many items' USING ERRCODE = '22023';
    END IF;
    IF array_position(ids, NULL) IS NOT NULL
        OR (SELECT count(DISTINCT id) FROM unnest(ids) AS id) <> cardinality(ids) THEN
        RAISE EXCEPTION 'invalid items' USING ERRCODE = '22023';
    END IF;
    IF p_tiers IS NOT NULL AND (
        cardinality(p_tiers) <> cardinality(ids)
        OR EXISTS (SELECT 1 FROM unnest(p_tiers) AS t WHERE t IS NOT NULL AND (t < 0 OR t >= tier_count))
    ) THEN
        RAISE EXCEPTION 'invalid tiers' USING ERRCODE = '22023';
    END IF;
    IF p_notes IS NOT NULL AND (
        cardinality(p_notes) <> cardinality(ids)
        OR EXISTS (SELECT 1 FROM unnest(p_notes) AS n WHERE char_length(btrim(n)) > 100)
    ) THEN
        RAISE EXCEPTION 'invalid notes' USING ERRCODE = '22023';
    END IF;

    -- 呼んだ人が読める作品だけを入れられる（anime の RLS が非公開・情報未整備の作品を隠す）
    SELECT count(*) INTO readable_count FROM public.anime WHERE id = ANY (ids);
    IF readable_count <> cardinality(ids) THEN
        RAISE EXCEPTION 'anime not found' USING ERRCODE = '22023';
    END IF;

    -- 入れ直す前の段とひとことを控える（渡さないときに引き継ぐ）
    SELECT array_agg(anime_id), array_agg(tier), array_agg(note)
    INTO previous_ids, previous_tiers, previous_notes
    FROM public.user_collection_items WHERE collection_id = p_collection_id;

    DELETE FROM public.user_collection_items WHERE collection_id = p_collection_id;
    INSERT INTO public.user_collection_items (collection_id, anime_id, position, tier, note)
    SELECT
        p_collection_id,
        picked.id,
        (picked.ord - 1)::smallint,
        CASE
            WHEN p_tiers IS NULL THEN previous_tiers[array_position(previous_ids, picked.id)]
            ELSE p_tiers[picked.ord]
        END,
        CASE
            WHEN p_notes IS NULL THEN previous_notes[array_position(previous_ids, picked.id)]
            ELSE NULLIF(btrim(p_notes[picked.ord]), '')
        END
    FROM unnest(ids) WITH ORDINALITY AS picked(id, ord);

    UPDATE public.user_collections SET updated_at = now() WHERE id = p_collection_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_collection_items(uuid, bigint[], smallint[], text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_collection_items(uuid, bigint[], smallint[], text[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
