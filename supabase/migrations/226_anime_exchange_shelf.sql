-- ================================================================
-- 226_anime_exchange_shelf.sql
-- アニメトレードを「置いていって、1つ持っていく」形にする。
--
-- これまでは1対1の組み合わせだった。作品を送ると、待機中のいちばん古い1件と組になり、両方とも
-- プールから消える。在庫（ダミーの待機 50 件）は減る一方で、なくなると2人に1人が次の人を待つ。
-- 在庫が残っている間は、送った作品はダミーが受け取るだけで、誰にも届かなかった。
--
-- これからは、作品を送ると棚にあるいちばん古い他人の作品をその場で受け取り、自分の作品は棚に残る。
-- 棚の件数は変わらないので、最初に何件か入れておけば誰も待たない。置いた作品は、あとから来た人に届く。
--
--   * 棚にあるかどうかは taken_at で持つ（NULL なら棚にある）。status は「自分が受け取ったか」のまま使う。
--     新しい行は作った時点で受け取っているので、最初から matched にする
--     （本番でまだ動いている古い画面も、その場で成立したトレードとして今までどおり表示できる）。
--   * 関数の名前・引数・戻り値は変えない。古い画面からも新しい画面からも同じように呼べる。
--   * 歯止めは「待機は1人1件まで」をやめ、1日10回までにする（日本時間の 0 時で区切る）。
--   * 受け取る作品は、まだ受け取ったことのない作品を先に、その中で古い順に選ぶ。自分の作品は受け取らない。
--   * 棚に受け取れる作品が1つもないときは、作品を置かずに断る（置くだけ置いて何も届かない行を作らない）。
--   * 届いたときの通知（exchange_matched）は出さない。いつ届くか分からず、その場で受け取りは済んでいるため。
--   * 待機がなくなるので、取り消しの cancel_anime_exchange は消す。
--
-- ロック: anime_exchange_entries は数十行の表。ADD COLUMN（既定値なし）は表を書き換えず、
-- ACCESS EXCLUSIVE は一瞬で済む。索引の作成中は書き込みを止めるが、行が少ないのですぐ終わる。
-- ================================================================

ALTER TABLE public.anime_exchange_entries
    ADD COLUMN IF NOT EXISTS taken_at timestamptz;

COMMENT ON COLUMN public.anime_exchange_entries.taken_at IS
    '置いた作品がほかの人に渡った日時。NULL なら、まだ棚にある（次の人が受け取れる）';

-- これまでに成立した行は、組になった相手にもう渡っている。待機のままの行（在庫）は棚に残す
UPDATE public.anime_exchange_entries
   SET taken_at = COALESCE(matched_at, created_at)
 WHERE status = 'matched'
   AND taken_at IS NULL;

-- 棚にある行を古い順に引く。待機の行だけを引いていた古い索引は使わなくなる
CREATE INDEX IF NOT EXISTS idx_anime_exchange_entries_shelf
    ON public.anime_exchange_entries (created_at)
    WHERE taken_at IS NULL AND status <> 'cancelled';

DROP INDEX IF EXISTS public.idx_anime_exchange_entries_waiting;

CREATE OR REPLACE FUNCTION public.create_anime_exchange(
    p_anime_id bigint,
    p_comment text DEFAULT NULL,
    p_subjective_tags text[] DEFAULT ARRAY[]::text[]
)
RETURNS TABLE (
    exchange_id uuid,
    received_entry_id uuid,
    received_anime_id bigint
) AS $$
DECLARE
    current_user_id uuid := auth.uid();
    shelf_entry public.anime_exchange_entries%ROWTYPE;
    new_entry_id uuid;
    normalized_comment text := NULLIF(trim(p_comment), '');
    normalized_subjective_tags text[] := ARRAY[]::text[];
    -- 1日の区切りは日本時間の 0 時
    today_start timestamptz := date_trunc('day', now() AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo';
    daily_limit CONSTANT integer := 10;
BEGIN
    IF current_user_id IS NULL THEN
        RAISE EXCEPTION 'login required';
    END IF;

    -- 画面の action を通らず RPC を直接呼ばれても、β参加とアカウント状態を DB 境界で強制する（#232）。
    -- 通常経路の ensureAccountCanWrite と同じ判定で、未参加・停止・制限中はエントリを作らず通知も発生させない。
    IF NOT public.has_beta_write_access() THEN
        RAISE EXCEPTION 'beta membership required' USING DETAIL = 'ANIME_EXCHANGE_FORBIDDEN';
    END IF;
    IF NOT public.is_profile_active_for_writes(current_user_id) THEN
        RAISE EXCEPTION 'account restricted' USING DETAIL = 'ANIME_EXCHANGE_ACCOUNT_RESTRICTED';
    END IF;

    IF normalized_comment IS NOT NULL AND char_length(normalized_comment) > 120 THEN
        RAISE EXCEPTION 'comment too long';
    END IF;

    WITH normalized AS (
        SELECT trim(input.tag) AS tag, min(input.ordinal) AS ordinal
          FROM unnest(COALESCE(p_subjective_tags, ARRAY[]::text[])) WITH ORDINALITY AS input(tag, ordinal)
         WHERE trim(input.tag) <> ''
         GROUP BY trim(input.tag)
    )
    SELECT COALESCE(array_agg(tag ORDER BY ordinal), ARRAY[]::text[])
      INTO normalized_subjective_tags
      FROM normalized;

    IF cardinality(normalized_subjective_tags) > 3 THEN
        RAISE EXCEPTION 'too many subjective tags';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM unnest(normalized_subjective_tags) AS selected(tag)
         WHERE NOT (selected.tag = ANY (ARRAY[
            '泣ける',
            '心温まる',
            '胸熱',
            '燃える',
            '尊い',
            '癒される',
            '切ない',
            '感動',
            '爽快',
            'ドキドキ',
            '怖い',
            '狂気',
            '脳破壊',
            '考察したくなる',
            '中毒性高い',
            '哲学的',
            '笑える',
            '美しい',
            '学び',
            '懐かしい'
         ]::text[]))
    ) THEN
        RAISE EXCEPTION 'invalid subjective tag';
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM public.anime
         WHERE id = p_anime_id
           AND (NOT hidden_by_admin OR public.is_current_user_admin())
    ) THEN
        RAISE EXCEPTION 'anime exchange rejected'
            USING DETAIL = 'ANIME_EXCHANGE_ANIME_NOT_FOUND';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('public.anime_exchange_entries'));

    -- 1人が続けて置くと、棚がその人の作品で埋まる。1日の回数で止める。
    -- 数えるのは受け取りまで済んだ行だけ（運営が棚に入れた在庫の行は、持ち主の回数に数えない）
    IF (
        SELECT count(*)
          FROM public.anime_exchange_entries entry
         WHERE entry.user_id = current_user_id
           AND entry.created_at >= today_start
           AND entry.received_entry_id IS NOT NULL
    ) >= daily_limit THEN
        RAISE EXCEPTION 'anime exchange rejected'
            USING DETAIL = 'ANIME_EXCHANGE_DAILY_LIMIT';
    END IF;

    -- 棚から1つ選ぶ。いま渡す作品と同じ作品・前に受け取ったことのある作品は後回しにして、その中で古い順。
    -- received_entry_id は OUT パラメータ名と衝突するため、必ずテーブル別名で修飾する
    SELECT entry.*
      INTO shelf_entry
      FROM public.anime_exchange_entries entry
     WHERE entry.taken_at IS NULL
       AND entry.status <> 'cancelled'
       AND entry.user_id <> current_user_id
       AND EXISTS (
           SELECT 1
             FROM public.anime anime
            WHERE anime.id = entry.anime_id
              AND (NOT anime.hidden_by_admin OR public.is_current_user_admin())
       )
     ORDER BY (
                  entry.anime_id = p_anime_id
                  OR EXISTS (
                      SELECT 1
                        FROM public.anime_exchange_entries mine
                        JOIN public.anime_exchange_entries got ON got.id = mine.received_entry_id
                       WHERE mine.user_id = current_user_id
                         AND got.anime_id = entry.anime_id
                  )
              ) ASC,
              entry.created_at ASC,
              entry.id ASC
     LIMIT 1
     FOR UPDATE OF entry SKIP LOCKED;

    IF shelf_entry.id IS NULL THEN
        RAISE EXCEPTION 'anime exchange rejected'
            USING DETAIL = 'ANIME_EXCHANGE_SHELF_EMPTY';
    END IF;

    -- 自分の行は、受け取りが済んだ状態（matched）で棚に置く（taken_at は NULL のまま）
    INSERT INTO public.anime_exchange_entries
        (user_id, anime_id, comment, subjective_tags, status, received_entry_id, matched_at)
    VALUES
        (current_user_id, p_anime_id, normalized_comment, normalized_subjective_tags, 'matched', shelf_entry.id, now())
    RETURNING id INTO new_entry_id;

    -- 受け取った行を棚から下ろす。持ち主が受け取った作品（received_entry_id）は書き換えない
    UPDATE public.anime_exchange_entries AS target
       SET taken_at = now(),
           status = 'matched',
           matched_at = COALESCE(target.matched_at, now())
     WHERE target.id = shelf_entry.id;

    exchange_id := new_entry_id;
    received_entry_id := shelf_entry.id;
    received_anime_id := shelf_entry.anime_id;

    RETURN NEXT;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.create_anime_exchange(bigint, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_anime_exchange(bigint, text, text[]) TO authenticated, service_role;

-- 待機がなくなったので、取り消しは要らない。待機中の行を持つ人は本番にもステージングにもいない
DROP FUNCTION IF EXISTS public.cancel_anime_exchange();
