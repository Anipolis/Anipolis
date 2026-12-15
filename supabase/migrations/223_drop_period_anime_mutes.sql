-- 223: 日数を選ぶルームのミュートをやめる（#764）
--
-- ルームのミュートは「解除するまでミュート」だけにした。日数つき（mute_type = 'period'）は
-- もう新しく作れないので、残っている行を消す。消した作品のルームは、またタイムラインに出るようになる。
--
-- period_days / is_repeat / muted_until / mute_type の列は、まだ動いている前の版の画面が
-- 読み書きするので、ここでは落とさない。本番の画面が新しくなってから別の migration で落とす。
-- それまでのあいだ mute_type を書かなくても入るよう、初期値を 'always' にしておく。

DELETE FROM public.anime_mutes WHERE mute_type = 'period';

ALTER TABLE public.anime_mutes ALTER COLUMN mute_type SET DEFAULT 'always';
