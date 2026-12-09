-- ============================================================
-- 215_anime_search_trgm_indexes: 作品の検索で、読みと原作の列にも部分一致用の索引を使えるようにする
-- ============================================================
-- 作品の検索（buildTitleSearchFilter）は
--   title ILIKE … OR title_en ILIKE … OR title_yomi ILIKE … OR source ILIKE …
-- の形で引く。title と title_en には 072 で pg_trgm の索引があるが、title_yomi と source には無いので、
-- OR 全体で索引が使えず、毎回 anime を全件読んでいた（本番 27,000 行で、当たりなしの検索が約 100ms、
-- キャッシュが冷えていると約 1.5 秒）。4 列とも索引があれば、索引の OR（BitmapOr）で引ける。
--
-- ロック: CREATE INDEX は anime に SHARE ロックを取り、作っている間は書き込み（同期・管理者の編集）を待たせる。
-- 読み取りは止まらない。anime は利用者の操作で増える表ではなく、行数も少ない（title の索引で 10MB）ので、
-- 数秒で終わる。CONCURRENTLY は使わない（migration は 1 ファイル 1 トランザクション）。

CREATE INDEX IF NOT EXISTS anime_title_yomi_trgm_idx
    ON public.anime USING gin (title_yomi gin_trgm_ops);

CREATE INDEX IF NOT EXISTS anime_source_trgm_idx
    ON public.anime USING gin (source gin_trgm_ops);
