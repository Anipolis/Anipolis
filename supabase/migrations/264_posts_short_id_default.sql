-- ================================================================
-- 264_posts_short_id_default.sql
-- posts.short_id に DEFAULT '' を設定し、INSERT 時に列を省略できるようにする（#6）。
--
-- * DEFAULT に関数を置くと、BEFORE INSERT トリガーより前に呼び出しロール権限で評価されるため、
--   関数実行を REVOKE している anon / authenticated で権限エラーになる。
-- * 代わりに定数 DEFAULT '' を使い、BEFORE INSERT トリガー（SECURITY DEFINER）が
--   空文字や利用者指定値を常に新規採番へ置き換える。
-- * ロック: ALTER COLUMN ... SET DEFAULT はメタデータ更新のみでテーブル書き換えなし（ACCESS EXCLUSIVE 極短）。
-- ================================================================

SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.assign_post_short_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF COALESCE(auth.role(), '') IN ('anon', 'authenticated')
           OR NEW.short_id IS NULL
           OR NEW.short_id = '' THEN
            NEW.short_id := public.generate_unique_post_short_id();
        END IF;
    ELSIF OLD.short_id IS NOT NULL THEN
        NEW.short_id := OLD.short_id;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_post_short_id() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.posts
    ALTER COLUMN short_id SET DEFAULT '';
