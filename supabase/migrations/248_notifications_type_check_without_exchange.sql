-- ================================================================
-- 248_notifications_type_check_without_exchange.sql
-- 通知の種類から exchange_matched を外す（#811）。ほかの種類は 181 と同じ。
--
-- ロック: notifications に ACCESS EXCLUSIVE を短く取る。NOT VALID なので、今ある行は検査しない（検査は 249）。
-- ================================================================

SET lock_timeout = '5s';

ALTER TABLE public.notifications
    DROP CONSTRAINT notifications_type_check,
    ADD CONSTRAINT notifications_type_check CHECK (type IN (
        'like',
        'repost',
        'reply',
        'mention',
        'follow',
        'follow_request',
        'anime_recommendation',
        'broadcast',
        'mylist_status',
        'activity_like'
    )) NOT VALID;
