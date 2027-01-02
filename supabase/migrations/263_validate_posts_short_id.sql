-- 263_validate_posts_short_id: 262 の CHECK を検査済みにし、フルスキャンなしで NOT NULL 化する（#6）
-- ロック: VALIDATE は SHARE UPDATE EXCLUSIVE（読み書き継続）。SET NOT NULL は検証済み CHECK を使い一瞬で完了する。

SET lock_timeout = '5s';

ALTER TABLE public.posts VALIDATE CONSTRAINT posts_short_id_format;
ALTER TABLE public.posts VALIDATE CONSTRAINT posts_short_id_not_null;

ALTER TABLE public.posts ALTER COLUMN short_id SET NOT NULL;
ALTER TABLE public.posts DROP CONSTRAINT posts_short_id_not_null;
