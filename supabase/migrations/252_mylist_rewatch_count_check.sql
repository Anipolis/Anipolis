-- 252_mylist_rewatch_count_check: 見返した回数を 0〜999 に限る（#356）
-- ロック: user_anime_list に ACCESS EXCLUSIVE を短く取る。NOT VALID なので今ある行は検査しない（検査は 253）。

SET lock_timeout = '5s';

ALTER TABLE public.user_anime_list
    ADD CONSTRAINT user_anime_list_rewatch_count_range CHECK (rewatch_count BETWEEN 0 AND 999) NOT VALID;
