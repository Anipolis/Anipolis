-- ================================================================
-- 235_anime_recommendations_unique.sql
-- 作品の推薦: 同じ相手に同じ作品を二度送れないようにする。
--
-- これまでの決まり（031・196 のトリガー）は「同じ相手へは1日3件まで」「相手が視聴中・視聴済みの
-- 作品は送れない」だけで、同じ作品を同じ相手へ続けて送れた（1日3回まで、日が変わればまた3回）。
-- 送るたびに相手へ通知が届くので、一度送った組み合わせは二度と入らないようにする。
--
-- 1. すでに入っている重複は、いちばん古い1件だけを残して消す。
--    消した行に結び付く通知は、notifications.anime_recommendation_id の ON DELETE CASCADE で一緒に消える
--    （同じ内容の通知が重なっているぶんが片づく）。
-- 2. (recommender_id, recipient_id, anime_id) に UNIQUE の索引を張る。
--    アプリを通さず直接 INSERT されても止まる。削除のポリシーは無いので、消して送り直すこともできない。
--
-- 小さい表なので、索引は普通の CREATE UNIQUE INDEX で張る（1ファイル＝1トランザクション）。
-- ================================================================

DELETE FROM public.anime_recommendations AS newer
USING public.anime_recommendations AS older
WHERE newer.recommender_id = older.recommender_id
  AND newer.recipient_id = older.recipient_id
  AND newer.anime_id = older.anime_id
  AND (newer.created_at, newer.id) > (older.created_at, older.id);

CREATE UNIQUE INDEX IF NOT EXISTS anime_recommendations_unique_per_recipient
    ON public.anime_recommendations (recommender_id, recipient_id, anime_id);
