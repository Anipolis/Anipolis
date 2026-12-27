-- ================================================================
-- 231_anime_exchange_hide_shared_copies.sql
--
-- 管理者がボトルを隠したら、シェア済みの投稿でも、そのメッセージと主観タグを出さない。
--
-- 結果をシェアした投稿は、届いたメッセージと主観タグの写しを posts.exchange_share（JSON）に持つ。
-- 230 の admin_set_anime_exchange_entry_hidden は元の行に印を付けるだけなので、写しはそのまま
-- 出続けていた。
--
-- 隠すとき: そのボトルが届いた人の、そのボトルをシェアした投稿に received_hidden = true を付ける。
-- 戻すとき: 同じ投稿から received_hidden を外す。
-- 写しの本文そのものは書き換えない（戻せるようにするため）。出すかどうかはアプリ側が印を見て決める。
--
-- 投稿の見つけ方: 写しは元の行の ID を持たない（ID を投稿に載せると、流した人をたどる手がかりになる）。
-- 「投稿した人にそのボトルが届いている」「届いた作品が同じ」「メッセージが同じ」の3つで見つける。
--
-- ロック: posts は該当する行だけを UPDATE する（行ロックのみ）。posts の UPDATE トリガーは
-- どれも列を限っていて、exchange_share の更新では動かない。関数の置き換えだけで、表の定義は変えない。
-- ================================================================

CREATE OR REPLACE FUNCTION public.admin_set_anime_exchange_entry_hidden(p_entry_id uuid, p_hidden boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    hidden boolean := COALESCE(p_hidden, false);
    target_anime_id bigint;
    target_comment text;
BEGIN
    IF NOT public.is_current_user_admin() THEN
        RAISE EXCEPTION 'admin required' USING ERRCODE = '42501';
    END IF;

    UPDATE public.anime_exchange_entries
       SET hidden_by_admin = hidden
     WHERE id = p_entry_id
    RETURNING anime_id, comment INTO target_anime_id, target_comment;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'anime exchange entry not found' USING ERRCODE = 'P0002';
    END IF;

    UPDATE public.posts post
       SET exchange_share = CASE
               WHEN hidden THEN post.exchange_share || jsonb_build_object('received_hidden', true)
               ELSE post.exchange_share - 'received_hidden'
           END
     WHERE post.exchange_share IS NOT NULL
       AND jsonb_typeof(post.exchange_share) = 'object'
       AND post.exchange_share->>'type' = 'anime_exchange'
       AND post.exchange_share->'received_anime'->>'id' = target_anime_id::text
       AND (post.exchange_share->>'received_comment') IS NOT DISTINCT FROM target_comment
       AND EXISTS (
           SELECT 1
             FROM public.anime_exchange_entries mine
            WHERE mine.user_id = post.user_id
              AND mine.received_entry_id = p_entry_id
       );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_anime_exchange_entry_hidden(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_anime_exchange_entry_hidden(uuid, boolean) TO authenticated, service_role;
