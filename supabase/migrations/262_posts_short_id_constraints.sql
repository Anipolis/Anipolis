-- 262_posts_short_id_constraints: posts.short_id の形式と非 NULL 制約を NOT VALID で追加（#6）
-- ロック: posts に ACCESS EXCLUSIVE を短く取る。NOT VALID なので今ある行は検査しない（検査は 263）。

SET lock_timeout = '5s';

ALTER TABLE public.posts
    ADD CONSTRAINT posts_short_id_format CHECK (short_id ~ '^[0-9A-Za-z]{10}$') NOT VALID;

ALTER TABLE public.posts
    ADD CONSTRAINT posts_short_id_not_null CHECK (short_id IS NOT NULL) NOT VALID;
