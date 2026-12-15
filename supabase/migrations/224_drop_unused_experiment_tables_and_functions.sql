-- 224: 使わなくなった表・関数・cron を消す
--
-- 1. ルームの計測・アンケートの表
--    計測・アンケート・A/B は PostHog に移した（#686）。アプリからはもう読み書きしていない。
--    中身（実験 7 行・来訪 78 行・アンケート 2 行）ごと消す。
-- 2. 二重に登録されていた cron
--    059 の 'dispatch-broadcast-room-notifications' と 070 の 'dispatch-broadcast-notifications' が、
--    同じ dispatch_due_broadcast_notifications() を毎分呼んでいた。070 の方だけ残す。
-- 3. どこからも呼ばれていない関数
--    generate_due_broadcast_notifications(): 059 でアプリから呼ぶ予備として作ったが、cron に一本化した。
--    redeem_invite(text): 219 で redeem_invite_for_user(uuid, text) に置き換えた。
--
-- CASCADE は付けない。ほかから参照されていれば、ここで失敗して気づけるようにする。

DROP TABLE IF EXISTS public.room_exit_survey_responses;
DROP TABLE IF EXISTS public.room_experiment_visits;
DROP TABLE IF EXISTS public.room_experiment_runs;

DROP FUNCTION IF EXISTS public.validate_room_exit_survey_response();
DROP FUNCTION IF EXISTS public.validate_room_experiment_visit();
DROP FUNCTION IF EXISTS public.touch_room_experiment_updated_at();

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        PERFORM cron.unschedule(jobid)
        FROM cron.job
        WHERE jobname = 'dispatch-broadcast-room-notifications';
    END IF;
END;
$$;

DROP FUNCTION IF EXISTS public.generate_due_broadcast_notifications();
DROP FUNCTION IF EXISTS public.redeem_invite(text);
