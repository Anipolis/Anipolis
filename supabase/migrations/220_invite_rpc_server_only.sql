-- 招待コードの確認・償還を、PostgREST から直接呼べないようにする（#220）。
--
-- migration 219 と、アプリの deploy（validateInviteCode・redeemInviteCode を service role で呼ぶ版）の後に流すこと。
-- 先に流すと、deploy 前のアプリの未ログインの確認（anon）と償還（authenticated）がすべて失敗し、新規登録が止まる。
--
-- これまでは anon / authenticated に EXECUTE があり、/auth のレート制限を通らずに招待コードを総当たりできた。
--   - check_invite_code: 有効かどうか（true / false）を返す
--   - redeem_invite: 使えない理由（INVALID・EXPIRED・EXHAUSTED）を返し、当たればそのまま使う。
--     使った人はその後のログインで、どのコードを入れても償還済みとして参加資格を得られた
-- authenticated には Auth API で登録すれば誰でもなれる（#240）ので、anon と一緒に外す。
-- サーバーは check_invite_code と redeem_invite_for_user（migration 219）を service role で呼ぶ。
-- redeem_invite は auth.uid() を使うので service role からは使えない。どこからも呼ばれなくなる。
--
-- PUBLIC と anon・authenticated の両方から外す（117 と同じ理由。Supabase は既定で anon などに直接付与する）。

REVOKE ALL ON FUNCTION public.check_invite_code(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_invite_code(text) TO service_role;

REVOKE ALL ON FUNCTION public.redeem_invite(text) FROM PUBLIC, anon, authenticated;
