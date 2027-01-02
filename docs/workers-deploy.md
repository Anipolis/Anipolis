# 本番のデプロイ（Cloudflare Workers）

本番は Cloudflare Workers（静的アセット + `_worker.js`）で動かす。設定は `wrangler.jsonc` が正本で、
`@sveltejs/adapter-cloudflare` が `.svelte-kit/cloudflare` に `_worker.js` と静的ファイルを書き出す。

`master` にマージすると本番へ自動でデプロイされる（`.github/workflows/deploy.yml`）。
手元からの `pnpm deploy` は、切り分け・緊急時だけ使う。

## master へのマージで自動デプロイ

1. `master` への push（Pull Request のマージ）で `.github/workflows/verification.yml` が走る
2. `pnpm check` / `pnpm test` / `pnpm deploy:dry-run` がすべて通ると、その成功を受けて
   `.github/workflows/deploy.yml` が `pnpm deploy` を実行する（`workflow_run`）
3. デプロイ後に `https://anipolis.net/` と静的ファイル（`/anipolis-logo-dark.png`）が 200 を返すことを確認する

- Verification が失敗した `master` のコミットはデプロイしない
- `workflow_run` は既定ブランチの文脈で動くため、checkout は検証済みの `head_sha` を明示している
- デプロイは途中で打ち切らない（`concurrency: deploy-production` / `cancel-in-progress: false`）。
  続けてマージしたときは順番に流し、追い越された古いマージはデプロイを飛ばすことがあるが、
  最後の `master` が出ていればよい
- シークレットを入れ替えたときなど、`master` を出し直したいときは
  Actions の `Deploy` → `Run workflow`（`workflow_dispatch`）を使う

### 必要なシークレット

リポジトリの Settings → Secrets and variables → Actions に登録する。

| 名前 | 用途 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | `wrangler deploy` の認証。Cloudflare の API トークンで、権限は Account の `Workers Scripts: Edit` と `Account Settings: Read` |
| `CLOUDFLARE_ACCOUNT_ID` | `6ea5bad5c1bd374b3d15420a93542549`（Worker `anipolis` のあるアカウント） |
| `DISCORD_BOT_TOKEN` | ビルド時に埋め込む本番の値（`src/env.ts` の `static: true`） |
| `DISCORD_GUILD_ID` | 同上 |

```sh
gh secret set CLOUDFLARE_ACCOUNT_ID --body 6ea5bad5c1bd374b3d15420a93542549
gh secret set CLOUDFLARE_API_TOKEN   # Cloudflare で発行したトークンを貼る
gh secret set DISCORD_BOT_TOKEN      # 本番の .env と同じ値
gh secret set DISCORD_GUILD_ID       # 本番の .env と同じ値
```

`DISCORD_*` は Verification のプレースホルダーではなく**本番の値**を使うこと。
`src/env.ts` で `static: true` なので Worker のバンドルに埋め込まれる。
値を入れ替えたら `Deploy` を手動で実行し直す（`keep_vars` の対象外）。

`PUBLIC_SUPABASE_URL` はビルド時の検証を通すためだけにデプロイのワークフローでダミー値を渡している。
実際に読むのは実行時で、値は `wrangler.jsonc` の `vars` が正本（バンドルには入らない）。
`static: true` にする変数を増やすときは、ダミーではなく本物の値をビルド環境へ渡すこと。

### マージ前に本番の migration を当てる

マージした瞬間に本番へ出るので、**DB マイグレーションはマージ前に本番へ適用しておく**。
新しい列・関数を参照するコードが先に動くと、その画面だけ 500 になる。
Pull Request に「本番適用手順」を書く運用（`.github/pull_request_template.md`）はこのため。

手順は `pnpm staging:db-push -- --apply` → `pnpm exec supabase db push` → `pnpm supabase:types`。
詳細は `AGENTS.md` の「Supabase & Migrations」。

### 戻す（ロールバック）

`wrangler rollback` ではなく、**`master` を revert してマージする**。
revert コミットの Verification が通れば、自動で本番に戻る。
DB のマイグレーションは自動では戻らないので、コードと DB の両立（expand / contract）を崩さないこと。

## 手元からデプロイする（切り分け・緊急時）

| コマンド | 内容 |
|---|---|
| `pnpm build` | ビルドだけ行う（`.svelte-kit/cloudflare` に出力） |
| `pnpm preview:worker` | ビルド結果を `wrangler dev` で本番と同じ形で動かす（既定は http://localhost:8787） |
| `pnpm deploy:dry-run` | ビルドして `wrangler deploy --dry-run`。設定の検証とバンドルサイズの確認だけ行い、アップロードしない |
| `pnpm deploy` | ビルドして `wrangler deploy`。実際にアップロードする |

初回だけ `pnpm exec wrangler login` が必要。`.env` に本番の値が入っていること。

## 環境変数は「ビルド時に埋まるもの」と「実行時に読むもの」に分かれる

Workers では、Pages のときのように「プロジェクトに設定した環境変数がビルドにも実行にも使える」わけではない。
SvelteKit の `$env/static/*` は**ビルド時に埋め込まれる**ので、ビルドする環境に値が要る。

| 種類 | 変数 | 必要な場所 |
|---|---|---|
| ビルド時に埋め込む | `DISCORD_BOT_TOKEN` / `DISCORD_GUILD_ID`（`src/env.ts` で `static: true`、`$app/env/private`） | `pnpm build` を実行する環境（手元の `.env`、または GitHub Actions のシークレット） |
| 実行時に読む公開値 | `PUBLIC_SUPABASE_URL`、`PUBLIC_SUPABASE_PUBLISHABLE_KEY`、`PUBLIC_CLOSED_BETA`、`PUBLIC_PASSKEY_ENABLED`（`$app/env/public`） | `wrangler.jsonc` の `vars` |
| 実行時に読む秘密の値 | `SUPABASE_SECRET_KEY`、`MULTI_ACCOUNT_COOKIE_SECRET`、`MAL_*`、`ANNICT_ACCESS_TOKEN` など `$app/env/private` で実行時に読んでいるもの | Worker のシークレット（`wrangler secret put`） |

`wrangler deploy` は、設定ファイルに無い平文の変数をダッシュボードから消す。2026-11-12 にこれで `PUBLIC_SUPABASE_URL` などが消え、全ページが 500 になった。
公開値は `wrangler.jsonc` の `vars` を正本にし、`keep_vars: true` でダッシュボードだけにある一時的なスイッチ（`ADMIN_MFA_REQUIRED` など）も残す。
シークレット（`wrangler secret put`）は deploy では消えない。

値の一覧は `.env.example` にある。シークレットはリポジトリにもビルドログにも出さないこと。

## Pages から切り替えるときの手順

1. `pnpm deploy` で Worker `anipolis` を作る（この時点ではまだドメインは Pages を向いている）
2. Worker の Variables and Secrets に、実行時に読む変数を入れる
3. ダッシュボードで Worker に Custom Domain を割り当てる。Pages 側の同じドメインは先に外す
4. `pnpm preview:worker` か、割り当てたドメインで `/`・`/api/anime/count`・静的ファイル（`/anipolis-logo-dark.png`）・存在しない URL の 404 を確認する
5. 問題があれば Pages 側のデプロイにドメインを戻す

`wrangler.jsonc` の `assets.binding` は `ASSETS` から変えない。`_worker.js` が `env.ASSETS` で静的ファイルを読んでいる。

## 確認済みのこと（2026-11-11）

- `pnpm deploy:dry-run` が成功し、Worker のバンドルは gzip 699 KiB（無料プランの上限 3 MiB に対して余裕がある）
- `pnpm preview:worker` で `/` が 200（CSP の nonce 付き）、`/api/anime/count` が 200、静的ファイルが 200、未知の URL が 404
- `wrangler` 4.94.0 の workerd は `compatibility_date = "2026-11-01"` を扱えず `wrangler dev` が起動しないため、4.159.0 に上げてある
