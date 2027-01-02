-- ================================================================
-- 244_anime_streaming_links.sql
-- 作品ページの「配信」に出す、配信サービスの作品ページへのリンク（#692）。
--
-- 1作品1行で、links に「サービスの key → URL」を持つ（key と URL の形は src/lib/streaming-services.ts）。
-- リンクが1つも無い作品も、確かめた日（checked_at）を残すために空の links で行を持つ。
-- 取り込みは scripts/import-streaming-links.ts（手元の週次の同期）。毎回 links を丸ごと置き換えるので、
-- 参照元から消えたリンクはこちらからも消える。
--
-- 読み書きは service role だけ。Annict の API 利用規約（第6条）が、取得したデータをまとめて
-- 第三者が取り出せる形で提供することを禁じているので、anon・authenticated には何も許可しない。
-- 画面にはサーバーが1作品分ずつ読んで出す。
--
-- ロック: 新しい表を作るだけ。anime への外部キーを付けるとき、anime に SHARE ROW EXCLUSIVE を短く取る
-- （新しい表は空なので検査は一瞬で終わる）。
-- 古いビルドとの順序: 表を足すだけなので、どのビルドが動いていても先に流せる。
-- ================================================================

SET lock_timeout = '5s';

CREATE TABLE public.anime_streaming_links (
    anime_id bigint PRIMARY KEY REFERENCES public.anime (id) ON DELETE CASCADE,
    links jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(links) = 'object'),
    checked_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.anime_streaming_links ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.anime_streaming_links FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.anime_streaming_links TO service_role;

COMMENT ON TABLE public.anime_streaming_links IS
    '配信サービスの作品ページへのリンク（1作品1行）。service role だけが読み書きする（ポリシーは置かない）';
