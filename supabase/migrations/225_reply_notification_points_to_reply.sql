-- 225: 返信の通知は、返信そのものを指す
--
-- これまで返信の通知の post_id は「返信された自分の投稿」だった（005 からの作り）。
-- そのため通知には自分の投稿の本文が出て、何と返信されたかが分からず、押しても自分の投稿に飛んでいた。
-- いいね・リポストは「どの投稿に対してか」が知りたいので自分の投稿でよいが、
-- 返信は相手が書いた本文が知りたいことなので、メンションと同じく相手の投稿を指す。
--
-- 1. notify_on_reply: post_id に返信の投稿（NEW.id）を入れる
-- 2. notify_on_mention: 返信先の投稿の持ち主は飛ばす（返信の通知が届くので、同じ投稿で2通にしない）
-- 3. 過去の返信の通知を、返信の投稿へ付け替える
-- 4. 同じ投稿について返信とメンションの2通がある分は、メンションの方を消す
--
-- 返信が消されると、通知も一緒に消えるようになる（notifications.post_id は ON DELETE CASCADE）。
-- 表の定義・制約・索引は変えない。本番の対象は、返信の通知 1 行（付け替え）・重複 0 行。

-- 1. 143 の定義 + post_id を返信の投稿に
CREATE OR REPLACE FUNCTION public.notify_on_reply()
RETURNS TRIGGER AS $$
DECLARE
    post_author_id UUID;
BEGIN
    -- parent_id がある投稿のみ (リプライ)
    IF NEW.parent_id IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT user_id INTO post_author_id FROM public.posts WHERE id = NEW.parent_id;
    IF post_author_id IS NOT NULL
       AND post_author_id != NEW.user_id
       AND NOT public.is_blocked_between(NEW.user_id, post_author_id) THEN
        INSERT INTO public.notifications (recipient_id, actor_id, type, post_id)
        VALUES (post_author_id, NEW.user_id, 'reply', NEW.id);
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 2. 162 の定義 + 返信先の持ち主を飛ばす
--    返信の通知が出る条件（自分自身でない・ブロック関係が無い）はメンションと同じなので、
--    返信先の持ち主には必ず返信の通知が届いている。
CREATE OR REPLACE FUNCTION public.notify_on_mention()
RETURNS TRIGGER AS $$
DECLARE
    mentioned_username TEXT;
    mentioned_user_id  UUID;
    parent_author_id   UUID;
BEGIN
    IF NEW.parent_id IS NOT NULL THEN
        SELECT user_id INTO parent_author_id FROM public.posts WHERE id = NEW.parent_id;
    END IF;

    FOR mentioned_username IN
        -- ID は小文字で保存している（161）。投稿の表記（@Anipolis_info など）は小文字にそろえて照合する
        SELECT DISTINCT lower((regexp_matches(NEW.content, '@([A-Za-z0-9_]+)', 'g'))[1])
    LOOP
        SELECT id INTO mentioned_user_id
        FROM public.profiles
        WHERE lower(username) = mentioned_username;

        -- 存在するユーザーかつ自分自身でなく、ブロック関係が無ければ通知。
        -- 返信先の持ち主には返信の通知が届くので、メンションの通知は重ねない
        IF mentioned_user_id IS NOT NULL
           AND mentioned_user_id != NEW.user_id
           AND mentioned_user_id IS DISTINCT FROM parent_author_id
           AND NOT public.is_blocked_between(NEW.user_id, mentioned_user_id) THEN
            INSERT INTO public.notifications (recipient_id, actor_id, type, post_id)
            VALUES (mentioned_user_id, NEW.user_id, 'mention', NEW.id);
        END IF;
    END LOOP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 3. 過去の返信の通知を、返信の投稿へ付け替える。
--    通知は返信と同じトランザクションで作られるので created_at が一致する。
--    同じ人が同じ投稿に何度も返信していても、いちばん近い時刻の返信を選べば1対1になる。
UPDATE public.notifications n
   SET post_id = (
           SELECT r.id
             FROM public.posts r
            WHERE r.parent_id = n.post_id
              AND r.user_id = n.actor_id
            ORDER BY abs(extract(epoch FROM (r.created_at - n.created_at))), r.id
            LIMIT 1
       )
 WHERE n.type = 'reply'
   AND EXISTS (
           SELECT 1 FROM public.posts r
            WHERE r.parent_id = n.post_id AND r.user_id = n.actor_id
       );

--    付け替えられなかった分（返信がもう消されている）は消す。今後は返信を消すと通知も消えるので、それにそろえる
DELETE FROM public.notifications n
 WHERE n.type = 'reply'
   AND NOT EXISTS (
           SELECT 1 FROM public.posts r
            WHERE r.id = n.post_id AND r.parent_id IS NOT NULL AND r.user_id = n.actor_id
       );

-- 4. 同じ投稿について返信とメンションの2通がある分は、メンションの方を消す
DELETE FROM public.notifications m
 USING public.notifications r
 WHERE m.type = 'mention'
   AND r.type = 'reply'
   AND r.recipient_id = m.recipient_id
   AND r.actor_id = m.actor_id
   AND r.post_id = m.post_id;
