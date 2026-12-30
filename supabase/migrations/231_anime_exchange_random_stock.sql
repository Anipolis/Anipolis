-- ================================================================
-- 231_anime_exchange_random_stock.sql
-- アニメボトル: 運営の在庫から届けるときは、無作為に選ぶ。
--
-- 230 は、在庫も棚と同じ「古い順」で選んでいた。棚の行は1人に届けば棚から下りるので古い順でよいが、
-- 在庫は何人にでも届くので、古い順だと誰にでも同じ作品から同じ順に届く。
-- 「いま渡す作品と同じ作品・前に受け取ったことのある作品は後回し」はそのままにして、
-- その中での順番だけを無作為にする。棚から選ぶところと、ほかの部分は 230 と同じ。
--
-- ロック: 関数の置き換えだけ。名前・引数・戻り値は変えないので、どのビルドが動いていても先に流せる。
-- ================================================================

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
    from_stock boolean := false;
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
       -- BAN されたアカウントの作品は届けない（投稿などと同じ扱い。BAN が解ければまた届く）
       AND NOT public.is_profile_banned(entry.user_id)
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

    -- 棚に届けられる作品が無いとき（棚が自分の作品ばかりになったときなど）は、運営の在庫から届ける。
    -- 在庫は何人にでも届けられる（棚から下りていても選ぶ）。同じ在庫を同じ人に2度は届けない。
    -- いま渡す作品と同じ作品・前に受け取ったことのある作品は後回しにして、その中では無作為に選ぶ
    -- （古い順だと、誰にでも同じ作品から同じ順に届く）
    IF shelf_entry.id IS NULL THEN
        SELECT entry.*
          INTO shelf_entry
          FROM public.anime_exchange_entries entry
         WHERE entry.is_stock
           AND entry.status <> 'cancelled'
           AND entry.user_id <> current_user_id
           AND NOT public.is_profile_banned(entry.user_id)
           AND NOT EXISTS (
               SELECT 1
                 FROM public.anime_exchange_entries mine
                WHERE mine.user_id = current_user_id
                  AND mine.received_entry_id = entry.id
           )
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
                  random()
         LIMIT 1;
        from_stock := shelf_entry.id IS NOT NULL;
    END IF;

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

    -- 受け取った行を棚から下ろす。持ち主が受け取った作品（received_entry_id）は書き換えない。
    -- 在庫から届けたときは、棚の行ではないので何も書き換えない
    IF NOT from_stock THEN
        UPDATE public.anime_exchange_entries AS target
           SET taken_at = now(),
               status = 'matched',
               matched_at = COALESCE(target.matched_at, now())
         WHERE target.id = shelf_entry.id;
    END IF;

    exchange_id := new_entry_id;
    received_entry_id := shelf_entry.id;
    received_anime_id := shelf_entry.anime_id;

    RETURN NEXT;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.create_anime_exchange(bigint, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_anime_exchange(bigint, text, text[]) TO authenticated, service_role;
