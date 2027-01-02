-- ================================================================
-- 246_anime_exchange_entries_select_own_rows.sql
-- アニメボトル: 表から直接読めるのを、自分が流した行だけにする（227 の続き）。
--
-- 届いた作品は 227 の get_received_anime_exchange_entries で読むようになり、本番のアプリもそれを使う
-- ビルドになった。表の SELECT に残していた「自分に届いた行」を外す。
-- 管理者の SELECT のポリシーはそのまま。通報のときの確認（enforce_report_insert_defaults）と
-- /api/reports は自分の行だけを読むので、変わらず動く。
--
-- ロック: ポリシーの付け替えで anime_exchange_entries に ACCESS EXCLUSIVE を一瞬取る（行は読まない）。
-- 古いビルドとの順序: 227 の関数を使うビルド（#801 以降）が本番で動いていること。
-- ================================================================

SET lock_timeout = '5s';

DROP POLICY "anime_exchange_entries: users can select own exchange results" ON public.anime_exchange_entries;

CREATE POLICY "anime_exchange_entries: users can select own entries"
    ON public.anime_exchange_entries
    FOR SELECT
    TO authenticated
    USING (user_id = (SELECT auth.uid()));

-- squawk-ignore ban-drop-function -- 消したポリシーだけが使っていた
DROP FUNCTION public.can_select_anime_exchange_entry(uuid);
