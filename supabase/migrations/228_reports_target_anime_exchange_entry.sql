-- ================================================================
-- 228_reports_target_anime_exchange_entry.sql
-- 通報の対象に、アニメボトルで届いたメッセージ（anime_exchange_entry）を足す。
--
-- reports は利用者の操作で増える表なので、制約は NOT VALID で足し、検証は次のファイル（229）で行う。
-- このファイルは制約の付け替えだけにする（同じファイルで検証すると、足すときのロックを持ち続けるため）。
--
-- ロック: DROP CONSTRAINT と ADD CONSTRAINT ... NOT VALID はどちらも ACCESS EXCLUSIVE を取るが、
-- 表を読まないので一瞬で済む。走っているトランザクションの後ろで待つあいだ、あとから来た読み書きも待つ。
-- 古いビルドとの順序: 対象の種類を増やすだけなので、どのビルドが動いていても先に流せる。
-- ================================================================

ALTER TABLE public.reports
    DROP CONSTRAINT IF EXISTS reports_target_type_check;

ALTER TABLE public.reports
    ADD CONSTRAINT reports_target_type_check
    CHECK (target_type IN ('post', 'user', 'anime_exchange_entry')) NOT VALID;
