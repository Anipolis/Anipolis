# 招待コード

クローズドβ（`PUBLIC_CLOSED_BETA=true`）では、Discord サーバーの参加者か、招待コードを使った人だけがログインできる。参加資格は `app_metadata.beta_member` に入れる（サーバーが service role で書く。利用者は書き換えられない）。

## 招待の種類

| 種類 | 誰が作るか | 回数・期限 |
|---|---|---|
| 個人の招待リンク（`invites.is_personal`） | 参加者ならだれでも。1人1本で、設定の「招待」を開くと `ensure_personal_invite` が返す（無ければ作る） | 期限なし・1本で 100 人まで（migration 238）。利用者は決めない |
| 招待コード | 管理者が、管理画面の「招待管理」で発行する（`create_invite`） | 発行のときに決める |

- 個人のリンクの 100 人は、リンクが意図しない場所に広まったときに自動で止まるための上限。画面には出さない。届いたら「リンクを作り直す」で続けられる（前のリンクは失効する）。新しく作れるのは 24 時間に 10 本まで。今のリンクがあるかどうかに関わらず、作る前に数える（`revoke_invite` で失効させてから取り直しても同じ上限。migration 239）。
- 招待した側に出すのは人数だけ（自分の招待の `use_count` の合計。作り直す前のリンクの分も含む）。誰が参加したかは見せない。リンクは公開の場にも貼れるので、そこから登録した人のアカウントが、貼った人に黙って伝わらないようにする。238 で足した一覧の関数 `get_my_invitees` は 240 で消した。誰のリンクで参加したかの記録（`invite_redemptions`）は残し、クライアントからは読めないまま。
- 登録画面の「〇〇さんから招待されました」は `get_invite_inviter`（service role だけ）で引く。個人のリンクのときだけ返す。
- 発行者が利用制限中の招待は、確認でも償還でも使えない（制限が明ければまた使える）。発行者が退会すると、その人の招待は失効する（migration 150）。
- `create_invite` を呼べるのは管理者だけ（migration 245）。参加者が回数と期限を決めて発行する前の作りはなくした。

## 流れ

1. **確認**: 招待リンク（`/auth?invite=CODE`。タブを選んでいなければ「アカウント作成」から始まる）を開いたとき、コードを入れて「次へ」（`applyInvite`）を押したとき、メールで登録する前（`register`）に、`validateInviteCode` で有効かどうかだけを見る。コードは使わない。
2. **償還**: ログイン（メール・Google・X・Discord）が通ったあとに、`redeemInviteCode` でコードを使う。続けて `grantBetaAccess` で参加資格を付ける。
3. 償還は 1 人 1 回だけ記録する。記録がある人は、どのコードを入れても成功として扱う（参加資格の付与だけが失敗した人が、ログインし直してやり直せるように）。

## どこで守っているか

| 守るもの | 実装 |
|---|---|
| Supabase の API を直接呼んでの総当たり | 確認（`check_invite_code`）と償還（`redeem_invite_for_user`）は、サーバーが service role で呼ぶ。どちらも service role だけが呼べる（migration 219・220）。前の償還の関数 `redeem_invite` も anon・authenticated から外した（`auth.uid()` を使うので service role からは使えない。migration 220） |
| アプリを通した総当たり | IP 単位の回数制限。表示（`load`）は 5 分に 30 回、「次へ」は 5 分に 10 回、メールでの登録は 10 分に 5 回、メールでのログインは 5 分に 10 回 |
| コードを当てられること | 発行するコードは 32 桁（UUID の乱数部分の 122 bit、migration 219） |
| 二段階認証のコード待ちのログインでの償還 | `redeemInviteCode` が `needsMfaChallenge` を確かめる。service role は DB の入口の判定を通らないため（docs/mfa.md） |
| 参加資格の無い人が発行して、自分で使う | 個人のリンクを作れるのは管理者と参加者だけ（migration 238）、招待コードを発行できるのは管理者だけ（migration 245）。制限中のアカウントは発行できない（migration 130） |
| 制限されたアカウントが、発行済みの招待で人を呼び続ける | 確認（`check_invite_code`）と償還（`redeem_invite_for_user`）が、発行者が利用制限中でないことを確かめる（migration 238） |
| 招待した人の名前を手がかりにコードを当てる | `get_invite_inviter` は service role だけが呼べ、サーバーは有効だと確かめ終えたコードにだけ使う（確認と同じ回数制限の内側） |
| リンクが意図しない場所に広まる | 1本で入れるのは 100 人まで。「リンクを作り直す」で前のリンクを失効できる。誰のリンクで参加したかは `invite_redemptions` に残る |
| 登録した直後の人が、参加の印が JWT に載るまで書き込めない | 印を付けたらすぐログインを取り直す（`grantBetaAccess`）。DB の書き込みの判定 `has_beta_write_access()` も、JWT に無ければ `auth.users` を読む（migration 242） |
| 招待を通らずに登録した人が、API を直接呼んでプロフィールを作る | `profiles` の INSERT のポリシーが `can_create_own_profile()` を確かめる。参加の印（`beta_member`）は JWT ではなく `auth.users` から読むので、招待を使った直後の登録は止まらない。`app_config.closed_beta` が false なら誰でも作れる（migration 241） |

## 残っている弱さ

- アプリの回数制限は、サーバーのインスタンスごとにメモリで数える（`rate-limit.ts`）。IP を変えながら試されると止めきれない。総当たりを防いでいるのは、主にコードの長さ。
- migration 219 より前に発行したコードは 10 桁（40 bit）。期限の無い管理者のコードは、必要なら失効させて発行し直す。
- 個人の招待リンクには期限が無い。広まったときに止めるのは、1本 100 人の上限と、本人の「リンクを作り直す」、管理者の失効（「招待管理」）。
- 確認の結果は、有効かどうか（true / false）を返す。招待リンクを開いた人にログインの方法を出し分けるのに使うので、これより減らせない。

## RPC や権限を変えるとき

- 招待の RPC を anon・authenticated に開けない。authenticated には、Auth API で登録すれば誰でもなれる（#240）。開けると、アプリの回数制限を通らずにコードを試せる。
- Supabase は、関数を作ると anon・authenticated にも直接 EXECUTE を付ける。外すときは `REVOKE ... FROM PUBLIC, anon, authenticated` と書く（migration 117）。
- 確かめ方: publishable key だけで `rpc/check_invite_code` を呼ぶと、権限のエラー（`42501`）が返る。
