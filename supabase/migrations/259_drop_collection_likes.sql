-- ================================================================
-- 259_drop_collection_likes.sql
-- コレクションのいいね（255〜258）をやめる（#526）。画面に出す前に見送ったので、使うアプリも行も無い。
-- ひとこと（254）は残す。
--
-- ロック: notifications と、外部キーの相手の user_collections・profiles に ACCESS EXCLUSIVE を短く取る
-- （今ある行は読まない。種類の CHECK の検査は 260）。258 の索引は collection_id の列と一緒に消える。
-- ================================================================

SET lock_timeout = '5s';

-- トリガーとポリシーも一緒に消える
-- squawk-ignore ban-drop-table -- 画面に出す前に見送った表。本番・ステージングとも0件
DROP TABLE public.collection_likes;

-- squawk-ignore ban-drop-function -- 上の表だけが使っていた
DROP FUNCTION public.get_collection_like_count(uuid);
-- squawk-ignore ban-drop-function -- 上の表だけが使っていた
DROP FUNCTION public.notify_on_collection_like();
-- squawk-ignore ban-drop-function -- 上の表だけが使っていた
DROP FUNCTION public.handle_collection_unlike_delete_notification();

-- squawk-ignore ban-drop-column -- 読むアプリは無い。本番・ステージングとも値は0件
ALTER TABLE public.notifications DROP COLUMN collection_id;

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

NOTIFY pgrst, 'reload schema';
