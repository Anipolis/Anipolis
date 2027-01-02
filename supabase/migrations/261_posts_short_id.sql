-- ================================================================
-- 261_posts_short_id.sql
-- 投稿の公開 URL 用に、英数字 62 文字・10 文字の NanoID（short_id）を追加する（#6）。
--
-- * 既存の posts.id（uuid）は内部キー・外部キー・RPC のまま維持する。
-- * short_id は DB 側のトリガーで生成し、利用者（anon / authenticated）からの
--   INSERT での任意値指定や UPDATE での変更を許さない（197 と同じ方針）。
-- * 先に UNIQUE INDEX を作っておくことで、NULL を許したままバックフィル中の
--   重複確認をインデックスで高速に行う。
-- * 形式・NOT NULL 制約の追加（NOT VALID）は 262、検証と SET NOT NULL は 263 に分ける。
-- ================================================================

SET lock_timeout = '5s';

ALTER TABLE public.posts
    ADD COLUMN short_id text;

CREATE UNIQUE INDEX idx_posts_short_id ON public.posts (short_id);

-- UUID v4（CSPRNG）から固定ビットのある 6・8 バイト目を除いた 14 バイトを使い、
-- 62 の倍数未満（0..247）だけを採用してモジュロバイアスなしで 10 文字を生成する。
CREATE OR REPLACE FUNCTION public.generate_post_short_id()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SET search_path = public
AS $$
DECLARE
    alphabet CONSTANT text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    random_positions CONSTANT integer[] := ARRAY[0, 1, 2, 3, 4, 5, 7, 9, 10, 11, 12, 13, 14, 15];
    raw bytea;
    pos integer;
    b integer;
    result text := '';
BEGIN
    WHILE char_length(result) < 10 LOOP
        raw := uuid_send(gen_random_uuid());
        FOREACH pos IN ARRAY random_positions LOOP
            b := get_byte(raw, pos);
            IF b < 248 THEN
                result := result || substr(alphabet, (b % 62) + 1, 1);
                EXIT WHEN char_length(result) = 10;
            END IF;
        END LOOP;
    END LOOP;
    RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_post_short_id() FROM PUBLIC, anon, authenticated;

-- RLS で見えない投稿（鍵アカウント・ブロック・管理者非表示）との衝突も確実に検知するため SECURITY DEFINER にする。
CREATE OR REPLACE FUNCTION public.generate_unique_post_short_id()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    candidate text;
    attempt integer := 0;
BEGIN
    LOOP
        attempt := attempt + 1;
        candidate := public.generate_post_short_id();
        IF NOT EXISTS (SELECT 1 FROM public.posts WHERE short_id = candidate) THEN
            RETURN candidate;
        END IF;
        IF attempt >= 10 THEN
            RAISE EXCEPTION 'failed to generate unique post short_id after % attempts', attempt;
        END IF;
    END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_unique_post_short_id() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assign_post_short_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF COALESCE(auth.role(), '') IN ('anon', 'authenticated') OR NEW.short_id IS NULL THEN
            NEW.short_id := public.generate_unique_post_short_id();
        END IF;
    ELSIF OLD.short_id IS NOT NULL THEN
        -- 一度採番された short_id はリンクの永続性のため変更させない（NULL からのバックフィルのみ通す）
        NEW.short_id := OLD.short_id;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_post_short_id() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS assign_post_short_id ON public.posts;
CREATE TRIGGER assign_post_short_id
    BEFORE INSERT OR UPDATE OF short_id ON public.posts
    FOR EACH ROW EXECUTE FUNCTION public.assign_post_short_id();

-- 既存の投稿に short_id を採番する
UPDATE public.posts
SET short_id = public.generate_unique_post_short_id()
WHERE short_id IS NULL;
