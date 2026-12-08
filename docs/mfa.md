# 二段階認証

認証アプリの 6 桁のコード（TOTP）。Supabase Auth の MFA を使う。今は管理者だけが `/settings/security` で設定できる。

## どこで止めているか

Supabase は、パスワード（や Discord など）が通った時点で本物のログイン（aal1）を発行する。コードを入れたログインは aal2 になる。「設定した人は、コードを入れるまで何もできない」を、次の 3 か所で守る。

| 場所 | 止めるもの | 実装 |
|---|---|---|
| DB の入口 | Supabase の API を直接呼ぶ読み書き（表・RPC） | `require_mfa_when_enrolled()`（migration 212）。PostgREST がリクエストごとに最初に呼ぶ（`pgrst.db_pre_request`） |
| DB のポリシー | PostgREST を通らない経路。Storage の API と、Realtime の購読（`posts`） | 制限つきポリシー（`AS RESTRICTIVE`、migration 212） |
| アプリの入口 | サーバーが service role で行う処理（画像の URL 発行・アップロード・パスキーの登録） | `hooks.server.ts`。画面は `/auth/mfa` へ回し、`/api` は 403（`code: "mfa_required"`）で断る |

判定はどれも `mfa_satisfied()` と同じ意味にそろえる: **aal2 か、そもそも設定していなければ通す**。未ログインと service role も通す。

Supabase Auth 自体の動きは次のとおり（2026-12-08 にステージングで確認）。

- パスワード・メールアドレスの変更と、二段階認証の解除・追加は、コード待ちのログインでは断られる。
- 設定を確かめた時点で、その人のほかのログイン（別の端末など）は切られ、ログインし直しになる。切られたログインのトークンも期限（最大 1 時間）までは Supabase の API に通るが、DB の入口がコード待ちとして断る。

## 表や経路を足すとき

- 表と RPC は、DB の入口で止まるので何もしなくてよい。
- **Realtime で購読する表を足すときは**、その表にも `posts` と同じ制限つきポリシーを付ける（公開範囲のある表だけ。誰でも読める表には要らない）。
- **サーバーで service role を使う処理を `/auth`・`/terms`・`/privacy-policy`・`/data-sources`・`/contact` の下に足すときは**、hooks が止めない場所なので、自分で `needsMfaChallenge` を確かめる。
- Realtime を購読する前に `supabase.realtime.setAuth()` を呼ぶ（`room-live-feed.svelte.ts`）。呼ばないと、コードを入れた直後に古いトークンで購読してしまい、新着が届かない。

## 認証アプリを失くしたとき

DB で止めているので、失くした本人には何もできない。本番の秘密の鍵（`.env` の `SUPABASE_SECRET_KEY`）を持っている人が解除する。

1. 本人からの依頼であることを、Discord など別の手段で確かめる。
2. `pnpm mfa:reset -- <ユーザー名>` で、解除される登録を確認する。
3. `pnpm mfa:reset -- <ユーザー名> --apply` で解除する。
4. 本人にログインしてもらい、パスワードを変えたうえで `/settings/security` から設定し直してもらう。

解除すると、その人はパスワードだけでログインできる状態に戻る。`ADMIN_MFA_REQUIRED=true` のあいだは、設定し直すまで管理者の権限は使えない。

一般の利用者に開放する前に、本人が自分で戻せる手段（設定時に渡す復旧コード）を用意する。人数が増えてからの手作業の解除は、手間も成りすましの危険も大きい。

## 管理者に必須にする順番

1. migration 212 を本番に流す（設定している人がいなければ、誰にも影響しない）。
2. 管理者全員が `/settings/security` で設定する。
3. `ADMIN_MFA_REQUIRED=true` にして出す。
4. migration 177 を流す（先に流すと、設定が済むまで DB で管理者の権限が使えなくなる）。

## 入口の関数を外すとき

入口の関数が壊れると、API がすべて止まる。そのときは次を流して外す。

```sql
ALTER ROLE authenticator RESET pgrst.db_pre_request;
NOTIFY pgrst, 'reload config';
```
