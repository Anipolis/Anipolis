-- ================================================================
-- 229_validate_reports_target_type.sql
-- 228 で NOT VALID のまま足した reports_target_type_check を検証する。
--
-- ロック: VALIDATE CONSTRAINT は SHARE UPDATE EXCLUSIVE で、読み書きは止まらない。
-- いまある行の target_type は 'post' と 'user' だけなので、違反する行は無い。
-- ================================================================

ALTER TABLE public.reports
    VALIDATE CONSTRAINT reports_target_type_check;
