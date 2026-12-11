# 招待コード

クローズドβ（`PUBLIC_CLOSED_BETA=true`）では、Discord サーバーの参加者か、招待コードを使った人だけがログインできる。参加資格は `app_metadata.beta_member` に入れる（サーバーが service role で書く。利用者は書き換えられない）。

## 流れ

1. **確認**: 招待リンク（`/auth?invite=CODE`）を開いたとき、コードを入れて「次へ」（`applyInvite`）を押したとき、メールで登録する前（`register`）に、`validateInviteCode` で有効かどうかだけを見る。コードは使わない。
2. **償還**: ログイン（メール・Google・X・Discord）が通ったあとに、`redeemInviteCode` でコードを使う。続けて `grantBetaAccess` で参加資格を付ける。
3. 償還は 1 人 1 回だけ記録する。記録がある人は、どのコードを入れても成功として扱う（参加資格の付与だけが失敗した人が、ログインし直してやり直せるように）。

## どこで守っているか

| 守るもの | 実装 |
|---|---|
| Supabase の API を直接呼んでの総当たり | 確認（`check_invite_code`）と償還（`redeem_invite_for_user`）は、サーバーが service role で呼ぶ。`redeem_invite_for_user` は service role だけが呼べる（migration 219）。`check_invite_code` と、前の償還の関数 `redeem_invite` は migration 220 で anon・authenticated から外す（220 を流すまでは、どちらもクライアントから呼べる） |
| アプリを通した総当たり | IP 単位の回数制限。表示（`load`）は 5 分に 30 回、「次へ」は 5 分に 10 回、メールでの登録は 10 分に 5 回、メールでのログインは 5 分に 10 回 |
| コードを当てられること | 発行するコードは 32 桁（UUID の乱数部分の 122 bit、migration 219） |
| 二段階認証のコード待ちのログインでの償還 | `redeemInviteCode` が `needsMfaChallenge` を確かめる。service role は DB の入口の判定を通らないため（docs/mfa.md） |
| 参加資格の無い人が発行して、自分で使う | 発行できるのは管理者と参加者だけ（migration 116）。制限中のアカウントは発行できない（migration 130） |

## 残っている弱さ

- アプリの回数制限は、サーバーのインスタンスごとにメモリで数える（`rate-limit.ts`）。IP を変えながら試されると止めきれない。総当たりを防いでいるのは、主にコードの長さ。
- migration 219 より前に発行したコードは 10 桁（40 bit）。参加者のコードは発行から 30 日で失効する。期限の無い管理者のコードは、必要なら失効させて発行し直す。
- 確認の結果は、有効かどうか（true / false）を返す。招待リンクを開いた人にログインの方法を出し分けるのに使うので、これより減らせない。

## RPC や権限を変えるとき

- 招待の RPC を anon・authenticated に開けない。authenticated には、Auth API で登録すれば誰でもなれる（#240）。開けると、アプリの回数制限を通らずにコードを試せる。
- Supabase は、関数を作ると anon・authenticated にも直接 EXECUTE を付ける。外すときは `REVOKE ... FROM PUBLIC, anon, authenticated` と書く（migration 117）。
- 確かめ方: publishable key だけで `rpc/check_invite_code` を呼ぶと、権限のエラー（`42501`）が返る（migration 220 を流したあと）。
