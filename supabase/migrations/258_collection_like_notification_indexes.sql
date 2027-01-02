-- ================================================================
-- 258_collection_like_notification_indexes.sql
-- コレクションへのいいねの通知（256）の索引。
--
-- ロック: notifications に SHARE（作る間は書き込みが待つ。読み取りは止まらない）。条件つきで、当たる行はまだ無い。
-- ステージングには、分ける前の 256 で同じ索引が入っているので IF NOT EXISTS にする。
-- ================================================================

SET lock_timeout = '5s';

-- 同じ人から同じコレクションへの通知は、未読のうちは1件だけ（256 のトリガーの ON CONFLICT が使う）
CREATE UNIQUE INDEX IF NOT EXISTS notifications_unread_collection_like_dedupe_idx
    ON public.notifications (recipient_id, actor_id, collection_id)
    WHERE type = 'collection_like' AND NOT read;

-- いいねを外したとき・コレクションを消したときに、通知を探す
CREATE INDEX IF NOT EXISTS notifications_collection_id_idx
    ON public.notifications (collection_id)
    WHERE collection_id IS NOT NULL;
