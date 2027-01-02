-- ================================================================
-- 256_collection_like_notifications.sql
-- コレクションへのいいね（255）を、持ち主に通知する（type = 'collection_like'）。
--
-- * 同じ人から同じコレクションへの通知は、未読のうちは1件だけ（181 の activity_like と同じ）
-- * いいねを外したら通知も消す。コレクションが消えたら外部キーで消える
--
-- ロック: notifications に ACCESS EXCLUSIVE を短く取る（列の追加と、NOT VALID の制約。今ある行は読まない。検査は 257）。
-- 外部キーの相手の user_collections にも短く SHARE ROW EXCLUSIVE を取る。
-- 索引は条件つきで、当たる行はまだ無い（作る間は notifications への書き込みが待つ）。
-- ================================================================

SET lock_timeout = '5s';

ALTER TABLE public.notifications ADD COLUMN collection_id uuid;

ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_collection_id_fkey
    FOREIGN KEY (collection_id) REFERENCES public.user_collections(id) ON DELETE CASCADE NOT VALID;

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
        'activity_like',
        'collection_like'
    )) NOT VALID;

CREATE UNIQUE INDEX notifications_unread_collection_like_dedupe_idx
    ON public.notifications (recipient_id, actor_id, collection_id)
    WHERE type = 'collection_like' AND NOT read;

-- いいねを外したとき・コレクションを消したときに、通知を探す
CREATE INDEX notifications_collection_id_idx
    ON public.notifications (collection_id)
    WHERE collection_id IS NOT NULL;

CREATE FUNCTION public.notify_on_collection_like()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    owner_id uuid;
BEGIN
    SELECT user_id INTO owner_id FROM public.user_collections WHERE id = NEW.collection_id;
    IF owner_id IS NOT NULL
       AND owner_id <> NEW.user_id
       AND NOT public.is_blocked_between(owner_id, NEW.user_id)
    THEN
        INSERT INTO public.notifications (recipient_id, actor_id, type, collection_id)
        VALUES (owner_id, NEW.user_id, 'collection_like', NEW.collection_id)
        ON CONFLICT (recipient_id, actor_id, collection_id)
            WHERE type = 'collection_like' AND NOT read
            DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.handle_collection_unlike_delete_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    DELETE FROM public.notifications
    WHERE type = 'collection_like'
      AND actor_id = OLD.user_id
      AND collection_id = OLD.collection_id;
    RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_on_collection_like() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_collection_unlike_delete_notification() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER on_collection_like_notify
    AFTER INSERT ON public.collection_likes
    FOR EACH ROW EXECUTE FUNCTION public.notify_on_collection_like();

CREATE TRIGGER on_collection_like_deleted
    AFTER DELETE ON public.collection_likes
    FOR EACH ROW EXECUTE FUNCTION public.handle_collection_unlike_delete_notification();

NOTIFY pgrst, 'reload schema';
