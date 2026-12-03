# Anipolis

アニメ実況SNSプラットフォーム

## 開発

### 依存関係インストール

```sh
mise install
pnpm install
```

### 開発サーバー起動

```sh
pnpm dev
```

`.env.staging` を設定すると、本番用から隔離された、確認用のSupabaseインスタンスにつなげられます。
（詳しくは [docs/staging.md](docs/staging.md) を参照してください。）

> [!NOTE]
> 本番を想定した開発には、APIキーや秘密鍵などを含む、本番用の `.env` が必要です。その際は、管理者から受け取ってください。

## ビルド

```sh
pnpm build
```

## 型チェック・フォーマット

```sh
pnpm check
```

## ユニットテスト

```sh
pnpm test
```

## ドキュメント

- ブランチ・PR 運用: [docs/branching.md](docs/branching.md)
- 確認用 Supabase（ステージング）: [docs/staging.md](docs/staging.md)
- 本番デプロイ（Cloudflare Workers）: [docs/workers-deploy.md](docs/workers-deploy.md)
- カタログ定期同期（タスクスケジューラ）: [scripts/scheduled/README.md](scripts/scheduled/README.md)

## ライセンス

このプロジェクトは、[MIT License](LICENSE) の下で開発されています。
