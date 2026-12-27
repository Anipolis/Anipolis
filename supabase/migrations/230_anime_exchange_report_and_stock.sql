-- ================================================================
-- 230_anime_exchange_report_and_stock.sql
-- アニメボトル: 届いたメッセージを通報できるようにし、届けられる作品が無いときは運営の在庫から届ける。
--
-- 1. anime_exchange_entries に列を2つ足す
--    * is_stock: 運営が棚に入れた在庫の行。棚に届けられる作品が無いときに、何人にでも届けられる。
--      いまある在庫（本番の pool_dummy_NN のアカウントの行）に印を付ける。
--      ステージングの在庫は seed（scripts/staging/seed.ts）が印を付けて入れる。
--    * hidden_by_admin: 管理者が隠したボトル。もう届けず、届いた人にもメッセージと主観タグを見せない。
--    この表に利用者の INSERT / UPDATE のポリシーは無いので、どちらの列も利用者は書き換えられない。
--
-- 2. create_anime_exchange
--    棚に届けられる作品が無いとき（棚が自分の作品ばかりになったときなど）は、在庫から届ける。
--    在庫は棚から下りていても選び、届けても書き換えない。同じ在庫を同じ人に2度は届けない。
--    棚から選ぶ条件には「管理者が隠していない」を足す。ほかは 227 と同じ。
--
-- 3. get_received_anime_exchange_entries
--    戻り値に reported（呼んだ人がこの行を通報済みか）を足す。通報済みの行と、管理者が隠した行は、
--    メッセージと主観タグを返さない。戻り値の形が変わるので、関数を作り直す。
--
-- 4. 通報（reports）
--    対象の種類 anime_exchange_entry（228）のとき、自分に届いた行だけを通報できるようにする。
--    流した人の ID は通報の行に入れない（通報した人は自分の通報を読めるので、入れると差出人が分かる）。
--    管理者は、対象の行から流した人をたどる。
--
-- 5. 管理者
--    * 管理者は anime_exchange_entries を読める（通報されたメッセージと流した人を確かめるため）。
--    * admin_set_anime_exchange_entry_hidden: 管理者がボトルを隠す・戻す。
--
-- ロック: anime_exchange_entries は数十行の表。ADD COLUMN（定数の既定値）は表を書き換えず、
-- ACCESS EXCLUSIVE は一瞬で済む。ほかは関数とポリシーの作成・置き換えだけ。
-- 古いビルドとの順序: create_anime_exchange の名前・引数・戻り値は変えない。
-- get_received_anime_exchange_entries は列を足すだけで、いまのビルドは足した列を読まない。
-- どのビルドが動いていても先に流せる。
-- ================================================================

ALTER TABLE public.anime_exchange_entries
    ADD COLUMN IF NOT EXISTS is_stock boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS hidden_by_admin boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.anime_exchange_entries.is_stock IS
    '運営が棚に入れた在庫の行。棚に届けられる作品が無いとき、何人にでも届けられる';
COMMENT ON COLUMN public.anime_exchange_entries.hidden_by_admin IS
    '管理者が隠したボトル。もう届けず、届いた人にもメッセージと主観タグを見せない';

-- いまある在庫に印を付ける。本番の在庫は、在庫用のアカウント（pool_dummy_NN）が持つ行。
-- 「何も受け取っていない行」では見分けない（受け取った相手が退会すると、利用者の行も received_entry_id が
-- NULL になる。印を付けると、その人のボトルが何人にも届いてしまう）
UPDATE public.anime_exchange_entries entry
   SET is_stock = true
 WHERE NOT entry.is_stock
   AND EXISTS (
       SELECT 1
         FROM public.profiles profile
        WHERE profile.id = entry.user_id
          AND profile.username LIKE 'pool\_dummy\_%'
   );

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
       -- 管理者が隠したボトルは届けない
       AND NOT entry.hidden_by_admin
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
    -- 並べ方は棚と同じで、いま渡す作品と同じ作品・前に受け取ったことのある作品は後回しにして、その中で古い順
    IF shelf_entry.id IS NULL THEN
        SELECT entry.*
          INTO shelf_entry
          FROM public.anime_exchange_entries entry
         WHERE entry.is_stock
           AND entry.status <> 'cancelled'
           AND entry.user_id <> current_user_id
           AND NOT public.is_profile_banned(entry.user_id)
           AND NOT entry.hidden_by_admin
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
                  entry.created_at ASC,
                  entry.id ASC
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

-- ----------------------------------------------------------------
-- 届いた行を読む関数。reported を足すので作り直す
-- ----------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_received_anime_exchange_entries(uuid[]);

CREATE FUNCTION public.get_received_anime_exchange_entries(p_entry_ids uuid[])
RETURNS TABLE (
    entry_id uuid,
    anime_id bigint,
    comment text,
    subjective_tags text[],
    reported boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT received.id,
           received.anime_id,
           CASE WHEN visible.message THEN received.comment ELSE NULL END,
           CASE WHEN visible.message THEN received.subjective_tags ELSE ARRAY[]::text[] END,
           mine.reported
      FROM public.anime_exchange_entries received
           -- 呼んだ人がこの行を通報済みか（通報の状態は問わない。却下されても、本人にはもう見せない）
           CROSS JOIN LATERAL (
               SELECT EXISTS (
                   SELECT 1
                     FROM public.reports report
                    WHERE report.reporter_id = auth.uid()
                      AND report.target_type = 'anime_exchange_entry'
                      AND report.target_id = received.id
               ) AS reported
           ) mine
           -- メッセージと主観タグを見せるのは、流した人が BAN されておらず、管理者が隠しておらず、
           -- 自分が通報していないときだけ（作品は残す）
           CROSS JOIN LATERAL (
               SELECT NOT public.is_profile_banned(received.user_id)
                      AND NOT received.hidden_by_admin
                      AND NOT mine.reported AS message
           ) visible
     WHERE received.id = ANY (p_entry_ids)
       -- 自分の行が受け取った行だけ（他人に届いた行や、棚にあるだけの行は返さない）
       AND EXISTS (
           SELECT 1
             FROM public.anime_exchange_entries own
            WHERE own.user_id = auth.uid()
              AND own.received_entry_id = received.id
       );
$$;

REVOKE ALL ON FUNCTION public.get_received_anime_exchange_entries(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_received_anime_exchange_entries(uuid[]) TO authenticated, service_role;

-- ----------------------------------------------------------------
-- 通報の作成時の検査（168）に、アニメボトルで届いたメッセージを足す
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_report_insert_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    target_owner uuid;
BEGIN
    IF COALESCE(auth.role(), '') NOT IN ('anon', 'authenticated') THEN
        RETURN NEW;
    END IF;

    NEW.status := 'open';
    NEW.resolved_by := NULL;
    NEW.resolved_at := NULL;
    NEW.created_at := now();
    NEW.updated_at := now();

    IF NEW.target_type = 'anime_exchange_entry' THEN
        -- 通報できるのは、自分に届いた行だけ。自分の行は RLS で読めるので、呼んだ人の権限のまま確かめる。
        -- 流した人の ID は入れない（通報した人は自分の通報を読めるので、入れると差出人が分かる）
        IF NOT EXISTS (
            SELECT 1
              FROM public.anime_exchange_entries own
             WHERE own.user_id = auth.uid()
               AND own.received_entry_id = NEW.target_id
        ) THEN
            RAISE EXCEPTION 'report_target_not_found'
                USING ERRCODE = '23503',
                      HINT = '通報するボトルが見つかりません';
        END IF;
        NEW.target_user_id := NULL;
        RETURN NEW;
    END IF;

    IF NEW.target_type = 'post' THEN
        SELECT p.user_id INTO target_owner FROM public.posts AS p WHERE p.id = NEW.target_id;
    ELSIF NEW.target_type = 'user' THEN
        SELECT pr.id INTO target_owner FROM public.profiles AS pr WHERE pr.id = NEW.target_id;
    END IF;

    IF target_owner IS NULL THEN
        RAISE EXCEPTION 'report_target_not_found'
            USING ERRCODE = '23503',
                  HINT = '通報する投稿・ユーザーが見つかりません';
    END IF;

    NEW.target_user_id := target_owner;
    RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------
-- 管理者: 通報されたボトルを読む・隠す
-- ----------------------------------------------------------------
DROP POLICY IF EXISTS "anime_exchange_entries: admins can select" ON public.anime_exchange_entries;
CREATE POLICY "anime_exchange_entries: admins can select"
    ON public.anime_exchange_entries FOR SELECT
    USING (public.is_current_user_admin());

CREATE OR REPLACE FUNCTION public.admin_set_anime_exchange_entry_hidden(p_entry_id uuid, p_hidden boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_current_user_admin() THEN
        RAISE EXCEPTION 'admin required' USING ERRCODE = '42501';
    END IF;

    UPDATE public.anime_exchange_entries
       SET hidden_by_admin = COALESCE(p_hidden, false)
     WHERE id = p_entry_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'anime exchange entry not found' USING ERRCODE = 'P0002';
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_anime_exchange_entry_hidden(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_anime_exchange_entry_hidden(uuid, boolean) TO authenticated, service_role;
