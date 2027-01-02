-- ================================================================
-- 257_validate_collection_like_notifications.sql
-- 256 で付けた通知の外部キーと種類の CHECK を、今ある行でも検査済みにする。
--
-- ロック: notifications に SHARE UPDATE EXCLUSIVE、user_collections に ROW SHARE（読み書きは止まらない）。
-- ================================================================

SET lock_timeout = '5s';

ALTER TABLE public.notifications VALIDATE CONSTRAINT notifications_collection_id_fkey;
ALTER TABLE public.notifications VALIDATE CONSTRAINT notifications_type_check;
