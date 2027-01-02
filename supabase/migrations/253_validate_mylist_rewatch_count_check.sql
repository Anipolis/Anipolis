-- 253_validate_mylist_rewatch_count_check: 252 の CHECK を、今ある行でも検査済みにする（#356）
-- ロック: user_anime_list に SHARE UPDATE EXCLUSIVE（読み書きは止まらない）。

SET lock_timeout = '5s';

ALTER TABLE public.user_anime_list VALIDATE CONSTRAINT user_anime_list_rewatch_count_range;
