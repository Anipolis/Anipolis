-- ============================================================
-- 221_anime_source_records_season_index: 同期が季節ごとの出典レコードを引くときに索引を使えるようにする
-- ============================================================
-- 週次・日次の同期（import:mal / import:wikidata-titles / import:wikidata-studios / import:syobocal /
-- resolve:anime-catalog など）は、どれも最初に
--   WHERE source IN (…) AND normalized_data->>'season' = '2027-winter' ORDER BY mal_id, source
-- の形で anime_source_records を引く。season は JSON の中にあり索引が無いので、毎回この表を全件読んで
-- JSON を開いていた。本番は 80,625 行で、キャッシュに載っていても 6.3 秒かかる（2026-12-14 実測）。
-- 同期が使う service_role は authenticator の statement_timeout（8 秒）を引き継ぐため、行が増えるにつれて
-- 制限に当たるようになり、2026-12-14 の週次で 3 ステップが
--   canceling statement due to statement timeout
-- で落ちた。季節の値に式の索引を張れば、その季節の数百行だけを読めば済む。
-- mal_id, source を後ろに付けて、並べ替えも索引の順でそのまま返せるようにする。
--
-- ロック: CREATE INDEX は anime_source_records に SHARE ロックを取り、作っている間は書き込み（同期）を待たせる。
-- この表を読み書きするのは同期のスクリプトだけで、利用者の操作では触らない。全件の JSON を一度開くので
-- 作成は数秒かかる。CONCURRENTLY は使わない（migration は 1 ファイル 1 トランザクション）。

CREATE INDEX IF NOT EXISTS anime_source_records_season_idx
    ON public.anime_source_records ((normalized_data ->> 'season'), mal_id, source);
