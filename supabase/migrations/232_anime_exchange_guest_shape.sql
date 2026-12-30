-- ================================================================
-- 232_anime_exchange_guest_shape.sql
-- アニメボトル: 未ログインの人のボトル（持ち主なしの行）の形を決める CHECK を足す。
--
-- 234 で anime_exchange_entries.user_id を NULL にできるようにし、未ログインの人が流したボトルを
-- 「持ち主が NULL の行」として置く。その行は、メッセージを持てず、運営の在庫でもなく、何も受け取らない。
-- 画面や関数の作りに頼らず、表の決まりとして持つ（未ログインの人の文が誰かに届くことを、DB で防ぐ）。
--
-- ロック: 利用者の操作で増える表なので NOT VALID で足す（全件の確認をしない。ACCESS EXCLUSIVE は一瞬）。
-- このファイルは制約の追加だけ。検証は 233。
-- ================================================================

ALTER TABLE public.anime_exchange_entries
    ADD CONSTRAINT anime_exchange_entries_guest_shape
    CHECK (user_id IS NOT NULL OR (comment IS NULL AND NOT is_stock AND received_entry_id IS NULL)) NOT VALID;
