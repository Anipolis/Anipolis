-- ================================================================
-- 250_drop_legacy_room_mutes.sql
-- ルームのミュートの、使わなくなった列と表を落とす（#768）。
--
-- 1. anime_mutes の mute_type・period_days・is_repeat・muted_until（日数を選ぶミュートは 223 でやめた）
--    列を落とすと日数つきの行が「解除するまで」のミュートに変わってしまうので、残っていれば先に消す
--    （本番は 0 行。2027-01-02 に確認）。列に付いた CHECK も一緒に消える。
-- 2. broadcast_room_mutes（anime_mutes より前の表。アプリからは読み書きしていない）
--    本番に残っていた 2 行は、どちらも 2026 年 6 月に期限が切れている。
--
-- 順序: anime_mutes に4列を書かないビルド（この migration と同じ PR）が本番で動いてから流す。
--       先に流すと、古いビルドの「ルームをミュート」が失敗する。
-- ロック: 両方の表に ACCESS EXCLUSIVE を短く取る（どちらも小さい表）。broadcast_room_mutes の外部キーの先
--         （profiles・anime・broadcast_room_sessions）にも短く取る。
-- ================================================================

SET lock_timeout = '5s';

DELETE FROM public.anime_mutes WHERE mute_type = 'period';

ALTER TABLE public.anime_mutes
    -- squawk-ignore ban-drop-column -- 本番のビルドが書かなくなってから流す
    DROP COLUMN mute_type,
    -- squawk-ignore ban-drop-column -- 本番のビルドが書かなくなってから流す
    DROP COLUMN period_days,
    -- squawk-ignore ban-drop-column -- 本番のビルドが書かなくなってから流す
    DROP COLUMN is_repeat,
    -- squawk-ignore ban-drop-column -- 本番のビルドが書かなくなってから流す
    DROP COLUMN muted_until;

-- squawk-ignore ban-drop-table -- アプリからは読み書きしていない
DROP TABLE public.broadcast_room_mutes;
