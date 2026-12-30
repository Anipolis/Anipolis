-- ================================================================
-- 233_validate_anime_exchange_guest_shape.sql
-- 232 で足した CHECK を検証する（SHARE UPDATE EXCLUSIVE。読み書きは止まらない）。
-- いまの行はどれも持ち主がいるので、引っかかる行は無い。
-- ================================================================

ALTER TABLE public.anime_exchange_entries VALIDATE CONSTRAINT anime_exchange_entries_guest_shape;
