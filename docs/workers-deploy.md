# 本番のデプロイ（Cloudflare Workers）

本番は Cloudflare Workers（静的アセット + Worker）で動かす。設定は `cloudflare.config.ts` が正本で、
`@sveltejs/adapter-cloudflare` が `.cloudflare/output` に Build Output Specification（Worker と静的ファイル）を書き出し、
`cf deploy --prebuilt` がそれをアップロードする。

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
| `CLOUDFLARE_API_TOKEN` | `cf deploy` の認証。Cloudflare の API トークンで、権限は Account の `Workers Scripts: Edit` と `Account Settings: Read` |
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
値を入れ替えたら `Deploy` を手動で実行し直す。

`PUBLIC_SUPABASE_URL` はビルド時の検証を通すためだけにデプロイのワークフローでダミー値を渡している。
実際に読むのは実行時で、値は `cloudflare.config.ts` の `worker.env` が正本（バンドルには入らない）。
`static: true` にする変数を増やすときは、ダミーではなく本物の値をビルド環境へ渡すこと。

### マージ前に本番の migration を当てる

マージした瞬間に本番へ出るので、**DB マイグレーションはマージ前に本番へ適用しておく**。
新しい列・関数を参照するコードが先に動くと、その画面だけ 500 になる。
Pull Request に「本番適用手順」を書く運用（`.github/pull_request_template.md`）はこのため。

手順は `pnpm staging:db-push -- --apply` → `pnpm exec supabase db push --remote` → `pnpm supabase:types`。
詳細は `AGENTS.md` の「Supabase & Migrations」。

### 戻す（ロールバック）

`cf` のロールバックではなく、**`master` を revert してマージする**。
revert コミットの Verification が通れば、自動で本番に戻る。
DB のマイグレーションは自動では戻らないので、コードと DB の両立（expand / contract）を崩さないこと。

## 手元からデプロイする（切り分け・緊急時）

| コマンド | 内容 |
|---|---|
| `pnpm build` | ビルドだけ行う（`.cloudflare/output` に出力） |
| `pnpm preview` | ビルド結果を本番と同じ workerd で動かす（要 `pnpm build`） |
| `pnpm deploy:dry-run` | ビルドして `cf deploy --prebuilt --dry-run`。設定の検証とバンドルサイズの確認だけ行い、アップロードしない |
| `pnpm deploy` | ビルドして `cf deploy --prebuilt`。実際にアップロードする |

初回だけ `pnpm exec cf auth login` が必要。`.env` に本番の値が入っていること。

## 環境変数は「ビルド時に埋まるもの」と「実行時に読むもの」に分かれる

Workers では、Pages のときのように「プロジェクトに設定した環境変数がビルドにも実行にも使える」わけではない。
SvelteKit の `$env/static/*` は**ビルド時に埋め込まれる**ので、ビルドする環境に値が要る。

| 種類 | 変数 | 必要な場所 |
|---|---|---|
| ビルド時に埋め込む | `DISCORD_BOT_TOKEN` / `DISCORD_GUILD_ID`（`src/env.ts` で `static: true`、`$app/env/private`） | `pnpm build` を実行する環境（手元の `.env`、または GitHub Actions のシークレット） |
| 実行時に読む公開値 | `PUBLIC_SUPABASE_URL`、`PUBLIC_SUPABASE_PUBLISHABLE_KEY`、`PUBLIC_CLOSED_BETA`、`PUBLIC_PASSKEY_ENABLED`、`PUBLIC_POSTHOG_KEY`、`PUBLIC_POSTHOG_REGION`（`$app/env/public`） | `cloudflare.config.ts` の `worker.env`（`bindings.text`） |
| 実行時に読む秘密の値 | `SUPABASE_SECRET_KEY`、`MULTI_ACCOUNT_COOKIE_SECRET`、`MAL_*`、`ANNICT_ACCESS_TOKEN` など `$app/env/private` で実行時に読んでいるもの | Worker のシークレット（`cf workers secrets update`）。`cloudflare.config.ts` に `bindings.secret()` で宣言する |

`cf deploy` は、`cloudflare.config.ts` に無い平文の変数を消す。2026-11-12 に同じ理由（当時は `wrangler deploy`）で
`PUBLIC_SUPABASE_URL` などが消え、全ページが 500 になった。
公開値は `cloudflare.config.ts` の `worker.env` を正本にし、ダッシュボードで直接いじらない。
ダッシュボードだけにある一時的なスイッチ（`ADMIN_MFA_REQUIRED` など）を使うときは、`worker.env` に足してから使う
（`wrangler.jsonc` の `keep_vars` に相当する設定は cf にはない）。

シークレットは deploy では消えない。`bindings.secret()` で宣言した名前は、`cf deploy` が現在の Worker の値を
継承する（inherit）。値を入れ替えるときは次で更新する。

```sh
pnpm exec cf workers secrets update SUPABASE_SECRET_KEY --worker anipolis
```

値の一覧は `.env.example` にある。シークレットはリポジトリにもビルドログにも出さないこと。

## 静的アセットのバインディング

静的ファイルは `env.ASSETS` で読んでいる。`ASSETS` という名前のバインディングは `@sveltejs/adapter-cloudflare` が
自動で足すため、`cloudflare.config.ts` には書かない（名前を変えると `_worker.js` 側の参照が外れる）。

## 確認済みのこと（2027-01-02）

- `pnpm deploy:dry-run` が成功し、Worker のバンドルは gzip で約 1.2 MiB（無料プランの上限 3 MiB に対して余裕がある）
- 静的アセットは 682 ファイル・約 4.3 MiB（展開後）。`/`、`/api/anime/count`、静的ファイルが 200 を返すことを
  `pnpm preview`（workerd）で確認した
- `cf deploy --prebuilt --dry-run` の出力で、`ASSETS` と公開値 6 つ、シークレット 2 つ（`DISCORD_BOT_TOKEN` /
  `SUPABASE_SECRET_KEY`）が本番と同じ構成になることを確認した
