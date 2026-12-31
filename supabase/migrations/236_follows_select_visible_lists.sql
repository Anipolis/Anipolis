-- 鍵アカウントのフォロワー・フォロー中の一覧を、DB でも本人と承認されたフォロワーだけに見せる。
--
-- これまで follows の SELECT は USING (true)（009）で、誰が誰をフォローしているかを誰でも読めた。
-- 画面は鍵アカウントの一覧を隠すが、REST を直接呼べば読めるので、読める行そのものを絞る。
--
-- 読める行:
--   * 自分がフォローしている／されている行（フォローの確認・解除・タイムライン・投稿の閲覧判定はこれで足りる）
--   * 両端とも「一覧を見てよい相手」の行。一覧を見てよいのは、公開アカウント、自分自身、
--     自分が承認されてフォローしている鍵アカウント
--
-- 片方が鍵アカウントの行を、公開アカウントの側の一覧としては見せない。見せると
-- following_id = 鍵アカウント で絞るだけで、その人のフォロワー（公開アカウントの分）が読める。
-- そのため、公開アカウントの一覧からも、承認されていない相手には鍵アカウントの行が出ない。
--
-- 人数はこれまでどおり誰にでも出す（プロフィールに表示）。表を直接数えると見える行だけの数に
-- なるので、人数だけを返す関数 get_follow_counts を用意する。
--
-- ロック: ポリシーの入れ替えは follows に ACCESS EXCLUSIVE を一瞬取るだけ（行は走査しない）。

-- その人のフォロワー・フォロー中の一覧を、いまの閲覧者に見せてよいか。
-- follows の SELECT ポリシーから呼ぶ。ポリシーの中で follows を読むと自分自身のポリシーに戻って
-- しまうのと、profiles・follows を閲覧者の権限に左右されず読む必要があるので SECURITY DEFINER にする。
-- 返すのは「公開か」「自分がフォローしているか」で、どちらも閲覧者がすでに知っていること。
CREATE OR REPLACE FUNCTION public.can_view_follow_lists(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = p_profile_id
          AND (
              p.is_private IS NOT TRUE
              OR p.id = auth.uid()
              OR EXISTS (
                  SELECT 1
                  FROM public.follows f
                  WHERE f.follower_id = auth.uid()
                    AND f.following_id = p.id
              )
          )
    );
$$;

REVOKE ALL ON FUNCTION public.can_view_follow_lists(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_follow_lists(uuid) TO anon, authenticated, service_role;

-- フォロワー・フォロー中の人数。一覧を見られない相手にも人数は出すので、ポリシーを通さずに数える
CREATE OR REPLACE FUNCTION public.get_follow_counts(p_profile_id uuid)
RETURNS TABLE (followers bigint, following bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        (SELECT count(*) FROM public.follows f WHERE f.following_id = p_profile_id),
        (SELECT count(*) FROM public.follows f WHERE f.follower_id = p_profile_id);
$$;

REVOKE ALL ON FUNCTION public.get_follow_counts(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_follow_counts(uuid) TO anon, authenticated, service_role;

-- SELECT のポリシーを入れ替える（名前に頼らず、SELECT 用をすべて外してから作る）
DO $$
DECLARE
    policy_name text;
BEGIN
    FOR policy_name IN
        SELECT polname
        FROM pg_policy
        WHERE polrelid = 'public.follows'::regclass
          AND polcmd = 'r'
    LOOP
        EXECUTE format('DROP POLICY %I ON public.follows', policy_name);
    END LOOP;
END;
$$;

-- 自分が端にいる行を先に判定する（タイムラインや閲覧判定で大量に読む行は、関数を呼ばずに済む）
CREATE POLICY "follows_select_visible_lists" ON public.follows
    FOR SELECT USING (
        follower_id = (SELECT auth.uid())
        OR following_id = (SELECT auth.uid())
        OR (
            public.can_view_follow_lists(follower_id)
            AND public.can_view_follow_lists(following_id)
        )
    );
