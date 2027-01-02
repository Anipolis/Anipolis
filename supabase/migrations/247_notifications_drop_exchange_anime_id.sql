-- ================================================================
-- 247_notifications_drop_exchange_anime_id.sql
-- 通知の表から、アニメボトルの通知の列と索引を外す（#811）。
--
-- アニメボトルが届いたときの通知は 226 から作っておらず、画面と読み出しは #810 で外した。
-- 本番にこの種類の通知は 0 件（2027-01-02 に確認）。種類の値は 248・249 で外す。
--
-- ロック: notifications に ACCESS EXCLUSIVE を短く取る（列と索引の DROP は目録の変更だけで、行は読まない）。
-- 列の外部キー notifications_exchange_anime_id_fkey も一緒に消えるので、anime にも短く取る。
-- 古いビルドとの順序: #810 より新しいビルドは、この列を読み書きしない。
-- ================================================================

SET lock_timeout = '5s';

DROP INDEX public.notifications_unread_exchange_recipient_idx;

-- squawk-ignore ban-drop-column -- #810 より新しいビルドは使わない
ALTER TABLE public.notifications DROP COLUMN exchange_anime_id;
