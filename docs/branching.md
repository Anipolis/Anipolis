# ブランチ運用

一般的なWebプロジェクトにおける標準的な運用方針として、GitHub Flowに一本化する。

## ブランチ構成

- `master`: 本番直結のメインライン兼デフォルトブランチ。すべてのPull Requestのマージ先（base）は`master`とする。
- 常設の`develop`は持たない。ステージング確認はPull Requestのプレビュー環境・タグ・リリースで代替し、長期滞留ブランチによるコードの乖離を防ぐ。
- 作業ブランチは`feat/<内容>`、`fix/<内容>`、`chore/<内容>`など、目的が明確に分かる名前とする。

## 作業手順

作業ブランチは最新の`origin/master`から分岐して作成する。最新の`origin/master`への追従は、未プッシュなら`git rebase origin/master`、プッシュ・レビュー開始後は履歴を書き換えない`git merge origin/master`（またはGitHubの「Update branch」）を使用する。

```sh
git fetch origin
git checkout -b feat/xxx origin/master
# 作業・コミット
git fetch origin
git rebase origin/master
git push -u origin feat/xxx

# プッシュ・レビュー開始後に最新の origin/master を取り込む場合
git fetch origin
git merge origin/master
git push
```

## Pull Request 規則

- マージ先（base）は`master`のみとする。`develop`や他のブランチをbaseとするPull Requestは却下する。
- `master`への直接pushは禁止とする。変更は必ずPull Request経由で取り込む。
- Pull Requestを作成する前に、手元で`pnpm check`および`pnpm test`を実行してパスさせる。
- 作成されたPull RequestはCodeRabbitによって自動レビューされる（設定は`.coderabbit.yaml`）。
- デフォルトのコードオーナーは`.github/CODEOWNERS`で管理し、PR作成時に自動割り当て・承認必須とする。

## マージ規則

- マージ方式はMerge commit（マージコミット）に統一し、ブランチの分岐・合流履歴をGit上に残す。SquashマージやRebaseマージは使用しない。
  - PR単位で直線的な履歴を見たい場合や原因調査には`git log --first-parent` / `git bisect start --first-parent`を使用する。
- マージ条件として、`.github/workflows/verification.yml`のパス（`pnpm check` / `pnpm test` / `pnpm deploy:dry-run`）、最新`master`への追従、レビュー承認（1名以上）、未解決レビュースレッドの全解決を必須とする。
- マージすると、Verification の成功を受けて本番（Cloudflare Workers）へ自動でデプロイされる（`.github/workflows/deploy.yml`、手順は[docs/workers-deploy.md](workers-deploy.md)）。本番 DB の migration はマージ前に適用しておくこと。

## リリース

- リリースが必要な場合は、`master`に`vX.Y.Z`形式のGitタグを付与して区切りとする。タグは記録用で、デプロイの引き金は`master`へのマージ。
- バージョン保守用の長期ブランチは作成しない。

## 禁止事項

- 常設`develop`ブランチの復活
- `develop`経由でのみ`master`へ反映する二段運用
- 旧`develop`からの作業ブランチ作成
- CI未通過・レビュー未承認でのマージ
