-- ================================================================
-- 249_validate_notifications_type_check.sql
-- 248 で付け直した通知の種類の CHECK を、今ある行でも検査済みにする（#811）。
--
-- ロック: notifications に SHARE UPDATE EXCLUSIVE（読み書きは止まらない）。
-- ================================================================

SET lock_timeout = '5s';

ALTER TABLE public.notifications VALIDATE CONSTRAINT notifications_type_check;
