-- フォロー申請が消えたら、その申請の通知も消す。
--
-- 申請の通知（040）は、申請の行ができたときに相手へ1件入る。申請の行は、取り消し・承認・拒否・
-- ブロック（141）で消えるが、通知は残っていた。そのため、
--   - 取り消したあとも、相手の通知に「フォロー申請が届きました」「申請を確認」が残り、開いても申請はない
--   - 申請と取り消しを繰り返すと、そのたびに通知が1件ずつ増える
-- フォロー解除で follow の通知を消す 084 と同じ形にそろえる。承認したときは、follows の行ができた
-- ときの「フォローされました」の通知が残る。
--
-- ロック: CREATE TRIGGER は follow_requests に SHARE ROW EXCLUSIVE を一瞬だけ取る（小さい表）。
-- 末尾の片づけは notifications の該当行に行ロックを取るだけで、読み書きは止めない。

CREATE OR REPLACE FUNCTION public.handle_follow_request_delete_notification()
RETURNS TRIGGER AS $$
BEGIN
    DELETE FROM public.notifications
    WHERE type = 'follow_request'
      AND recipient_id = OLD.target_id     -- 申請を受けた人（受信者）
      AND actor_id = OLD.requester_id;     -- 申請した人（行為者）
    RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- トリガーからだけ動かす。直接は呼ばせない
REVOKE ALL ON FUNCTION public.handle_follow_request_delete_notification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_follow_request_deleted ON public.follow_requests;

CREATE TRIGGER on_follow_request_deleted
    AFTER DELETE ON public.follow_requests
    FOR EACH ROW EXECUTE FUNCTION public.handle_follow_request_delete_notification();

-- すでに申請のない通知を片づける（これまでに取り消し・承認・拒否された分）
DELETE FROM public.notifications n
WHERE n.type = 'follow_request'
  AND NOT EXISTS (
      SELECT 1
      FROM public.follow_requests fr
      WHERE fr.requester_id = n.actor_id
        AND fr.target_id = n.recipient_id
  );
