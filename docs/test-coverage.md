# テストの coverage と高リスク分岐の一覧

coverage の床（閾値）の決め方と、壊れると利用者に害が出る分岐を、いまどのテストが守っているか・どこが未テストかの一覧（#255）。
数字は 2026-12 時点の実測。テストを足したら、この文書の該当する行も直す。

## coverage の仕組み

- `pnpm test`（`vitest --run --coverage`）で測る。設定は `vitest.config.ts` の `test.coverage`
- 対象は `src/**/*.{ts,svelte}` のすべて（型定義・`database.types.ts`・`src/test/` は除く）。テストから読まれないファイルも 0% として数えるので、テストの無いファイルを足すと全体の率が下がる
- 出力は `coverage/`（`.gitignore` 済み）
  - ターミナル・CI のログ: 全体の要約（`text-summary`）
  - `coverage/index.html`: ファイルごとの一覧と、通っていない行
  - `coverage/coverage-summary.json`: ファイルごとの数字（機械向け）
- CI（`.github/workflows/verification.yml`）では `coverage/` を artifact `coverage` として14日残す。テストや閾値で落ちたときも残る。PR の Checks →「Verification」の実行 → Summary の Artifacts から落として `index.html` を開く

## 床（閾値）

全体を一律に上げさせるためではなく、**今より下がったら落ちる**ための床。CI とローカルで少しぶれても落ちないよう、実測を少し下回る切りのよい値にしている。

### 全体

| | statements | branches | functions | lines |
|---|---|---|---|---|
| 実測 | 38.57 | 38.81 | 39.37 | 42.07 |
| 床 | 37 | 37 | 38 | 41 |

### ファイルごと

認可・所有権・可視性を守るファイルのうち、すでにテストが厚いものに置いている。薄いファイル（`invites.ts` など）と、大きすぎて1ファイルの率が意味を持たない `queries.ts`・`actions.ts` には置いていない。

| ファイル | 守るもの | 実測（stmt / branch / fn / line） | 床 |
|---|---|---|---|
| `src/lib/server/post-image-signing.ts` | 非公開の投稿画像の期限付き URL | 83.7 / 72.7 / 100 / 87.8 | 80 / 70 / 100 / 85 |
| `src/routes/api/media/post-images/[...path]/+server.ts` | 画像の固定リンク（閲覧権限の確認） | 95.8 / 88.9 / 100 / 100 | 90 / 85 / 100 / 95 |
| `src/lib/server/upload.ts` | アップロードの形式・大きさ・パス | 96.9 / 88.8 / 100 / 98.1 | 90 / 85 / 100 / 95 |
| `src/lib/server/account-deletion.ts` | 退会の確認（再ログイン・ユーザー名） | 97.0 / 90.6 / 75 / 96.6 | 90 / 85 / 70 / 90 |
| `src/lib/server/account-storage-cleanup.ts` | 退会時の Storage の消し切り | 88.1 / 78.3 / 87.5 / 89.0 | 85 / 75 / 85 / 85 |
| `src/lib/server/rate-limit.ts` | API のレート制限 | 86.7 / 81.3 / 100 / 88.9 | 85 / 75 / 100 / 85 |
| `src/lib/server/auth.ts` | 直近のログイン時刻の判定 | 95.7 / 85.3 / 100 / 100 | 90 / 80 / 100 / 95 |
| `src/lib/server/mfa.ts` | 二段階認証・管理者の aal2 | 100 / 92.9 / 100 / 100 | 95 / 90 / 100 / 95 |
| `src/lib/server/passkey.ts` | パスキーの登録・ログイン | 79.4 / 73.1 / 76.5 / 86.6 | 75 / 70 / 75 / 80 |
| `src/lib/server/password-change.ts` | パスワード変更の再確認 | 90.0 / 80.0 / 100 / 100 | 85 / 75 / 100 / 95 |
| `src/lib/server/multi-account.ts` | 複数アカウントの Cookie の署名 | 87.9 / 82.4 / 100 / 96.4 | 85 / 80 / 100 / 90 |
| `src/lib/server/cookie-signing.ts` | Cookie の署名 | 100 / 100 / 100 / 100 | 95 / 95 / 95 / 95 |

### 上げ下げの手順

- **上げる**: テストを足して実測が上がったら、同じ PR で床を上げてよい（実測より少し下の切りのよい値に）。新しく厚いテストを持った認可まわりのファイルは、ファイルごとの床に足す
- **下げる**: 床を下げる変更は、PR の本文に理由を書く（例: 未テストの大きなファイルを足した、テストを別のファイルへ移した）。高リスクのファイルの床は、テストを消して下げるのではなく、消した分岐の代わりのテストを先に書く
- **ファイルの名前を変えたとき**: ファイルごとの床は glob で当てているので、名前が変わると何にも当たらず黙って通る。`vitest.config.ts` の glob も一緒に直す
- 床を満たすためだけの中身の無いテストは書かない（`expect.requireAssertions` が有効）
- 全体の数字は Svelte・Vitest の版上げで少し動くことがある。版上げで落ちたら、実測を見て床を下げてよい（PR に書く）

## 高リスク分岐の一覧

`AGENTS.md` の「Code Review Rules」の観点ごとに、守りたい分岐・いま守っているテスト・抜けを並べる。

- テストのパスは `src/` から書いている。「〜-migration」だけのものは `src/lib/server/<名前>.test.ts`
- 「〜-migration.test.ts」は migration の **SQL の文面** を確かめるテストで、実際の DB で動かしてはいない。RLS・トリガーの振る舞いそのものは、ステージングでの確認が要る
- 「未テスト」は、その分岐を通るテストが無いこと（coverage と、テストの中身を読んで確かめた）。サーバーの関数がテストされていても、それを呼ぶ route（`+server.ts`・`+page.server.ts`）の配線が未テストのものは、route の側を未テストと書いている

### 認可と可視性

#### 投稿画像（非公開 bucket・署名・固定リンク）

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| 期限付き URL を1時間で発行し、残りが短いものは使い回さない | `lib/server/post-image-signing.test.ts` | キャッシュが上限（5000件）に達したときの追い出しは未テスト |
| 発行に失敗したら固定リンクに落とす | `lib/server/post-image-signing.test.ts` | |
| 固定リンクは本人の画像か、閲覧者が RLS で読める「持ち主自身の」投稿の画像だけ | `routes/api/media/post-images/[...path]/media-endpoint.test.ts` | |
| 照会に失敗したら 500（閲覧できる扱いにしない）、発行に失敗したら 503（自分自身へ転送しない） | 同上 | |
| 他人の画像を参照する投稿・CW つきの引用元から画像を出さない | `lib/server/enrich-post-images.test.ts` | |
| bucket を非公開にし、読み取りは本人のフォルダだけ／保存時に自分のフォルダの画像だけ受け付ける | `private-post-images-migration`・`post-image-ownership-migration`・`post-image-path-strict-migration`（いずれも SQL の文面） | |

#### アップロードと画像の削除

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| 中身（先頭のバイト）で形式を判定し、SVG・HTML などを拒否する。大きすぎる本文は読み切らずに止める | `lib/server/upload.test.ts`・`routes/onboarding/onboarding-save-limit.test.ts` | `POST /api/upload`（route 側の配線、coverage 37%）と、作品カバー・ヘッダー画像の upload route は未テスト |
| 外した画像の削除は、自分のフォルダで、どの投稿にも使われていないものだけ | `routes/api/upload/upload-delete.test.ts` | |
| アイコンを外したとき、外す前のアイコンだけを消す | `routes/api/upload/avatar/avatar-delete.test.ts` | |
| 投稿は4枚まで・自分のフォルダ・アップロードから7日以内の画像だけ | `lib/server/actions.test.ts`（`insertPostWithHashtags`）・`lib/post-image-lifetime.test.ts` | |
| 投稿の削除で、自分の投稿だけを消し、その投稿の自分の画像を消す | 未テスト（`deletePostAction`・`removePostImages`） | 未テスト |

#### ブロック・ミュート

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| ブロックの記録・解除（自分自身は不可、解除は自分の行だけ） | `lib/server/actions.test.ts`（`blockUserAction`） | |
| 書き込み前のブロック確認（照会の失敗は通し、DB のポリシーに任せる） | `lib/server/actions.test.ts`（`ensureNotBlocked`） | |
| ブロックは双方向・相手に知らせない・既存のフォローと通知を解除する／返信・引用・ブックマークの書き込みにも効かせる | `user-blocks-migration`・`block-check-hardening-migration`（SQL の文面） | |
| ミュートした人の投稿を一覧・ルームから外し、本人のページ・自分のいいね／ブックマークでは外さない | `lib/server/account-mute.test.ts` | ミュート・解除の action（`muteUserAction`・`unmuteUserAction`）は未テスト |
| 通知・トレンドのハッシュタグからミュート・ブロック相手を除く | `lib/server/notifications-block-filter.test.ts`・`trending-hashtags-blocks-migration` | |
| ミュート・ブロックが1000人を超えても全員分を読む | `lib/server/fetch-all-pages.test.ts` | |

#### 鍵アカウント・フォロー・BAN・管理者の非表示

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| BAN・鍵アカウント・ブロックの判定を `can_view_profile_content` で落とさない | `ban-visibility-migration`・`user-blocks-migration`（SQL の文面） | |
| 返信先・引用元・リポスト・ハッシュタグのつながりは、元の投稿を読める人だけ | `post-visibility-followups-migration`（SQL の文面） | |
| 鍵アカウントへのフォローは申請の承認でだけ作る／申請者が停止中なら承認しない | `follows-insert-public-target-migration`・`follow-approval-requester-status-migration`（SQL の文面） | フォロー・承認・拒否の action（`followAction` など）は未テスト |
| 停止中・制限中のアカウントは書き込めない（照会の失敗は 503 で止める） | `lib/server/actions.test.ts`（`requireAccountCanWrite`）・`account-status-write-guards-migration` | |
| 管理者の操作（通報の処理・アカウントの制限・投稿の削除と非表示） | `lib/server/mfa.test.ts`（管理者は aal2 のときだけ） | 管理画面の route（`/admin/**`）と `updateReportStatusAction`・`updateAccountModerationAction`・`adminDeletePostAction`・`adminTogglePostVisibilityAction` は未テスト |

#### 通報

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| 状態・時刻・`target_user_id` はクライアントの値を使わず、見えない投稿は通報できない | `reports-insert-guard-migration`（SQL の文面） | |
| `POST /api/reports`: 未ログインは 401、書き込み制限中は拒否、自分自身は不可、見えない対象は 404、二重の通報は 409 | 未テスト | 未テスト |
| 通報は 1分に5回まで | 未テスト（`lib/server/rate-limit.test.ts` は upload・通知・検索・ルームのルールだけ） | 未テスト |

#### 招待・クローズドβ

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| 招待コードの確認・使用（`validateInviteCode`・`redeemInviteCode`）: service role で呼ぶ、形の合わない入力は DB に問い合わせない、二段階認証のコード待ちでは使わない、使えないときの理由 | `lib/server/invites.test.ts` | |
| 招待コードの確認・償還の RPC（`check_invite_code`・`redeem_invite_for_user`・`redeem_invite`）は service role だけが呼べる（Supabase の API を直接呼ぶ総当たりを防ぐ）、発行するコードは 32 桁（docs/invites.md） | `invite-server-side-redeem-migration`・`invite-rpc-server-only-migration`（SQL の文面） | |
| 個人の招待リンク（`ensurePersonalInvite`・`resetPersonalInviteAction`・`getInviteInviter`・`queries.ts` の `getMyInviteCount`）: 作れない理由の見分け、上限に届いたか、作り直しで前の作りのコードも失効させる（管理者のコードは触らない）、参加した人数だけを読む（取得上限を超えても最後まで足す、読めなかったら 0 人と取り違えない）、招待した人の名前は service role で引く | `lib/server/invites.test.ts`・`fetch-all-pages.test.ts` | 設定の「招待」の画面・action は未テスト（ステージングで確認） |
| 個人の招待リンクの DB 側（1人1本、作れる人の条件、新しく作る本数の上限（今のリンクが無くても数える）、招待した人の一覧の関数は消す、発行者が制限中の招待は使えない、名前を引く関数は service role だけ） | `personal-invite-link-migration`（SQL の文面） | 振る舞いはステージングで確認 |
| 招待リンクで来た人は「アカウント作成」から始める。誰からの招待かは、確かめ終えたコードにだけ引く | `routes/auth/invite-check-limit.test.ts` | |
| `/auth` の表示での招待コードの確認は、IP 単位で 5 分に 30 回まで | `routes/auth/invite-check-limit.test.ts` | 「次へ」・登録・ログインの form action の制限は未テスト |
| 招待の発行の失敗（制限中・β外・上限）を正しい状態コードにする | `lib/server/actions.test.ts`（`createInviteErrorStatus`） | 発行・取り消しの action は未テスト |
| メール確認で、Cookie が無くてもアカウントに残した招待コードで参加資格を付ける | `routes/auth/confirm/confirm.test.ts` | |
| 退会したら未使用の招待を失効させ、発行者のいない招待を本人扱いしない | `account-deletion-followups-migration`（SQL の文面） | |
| β に入っていないログインを止める（`hooks.server.ts`） | 未テスト | 未テスト |

#### 二段階認証・パスキー・複数アカウント

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| aal1 → aal2 のときだけコードを求める／管理者は aal2 でないと管理者として扱わない | `lib/server/mfa.test.ts` | `hooks.server.ts` での振り分け（画面は `/auth/mfa` へ、API は 403、管理画面は設定へ）は未テスト |
| パスキー: チャレンジは1回だけ・5分以内・用途が合うもの、停止中・β外にはセッションを出さない | `lib/server/passkey.test.ts`・`routes/settings/passkeys/passkeys.test.ts` | パスキーの API route（4本）と `startPasskeyLogin` は未テスト |
| 複数アカウントの Cookie は署名し、改ざん・旧形式・鍵なしは信用しない | `lib/server/multi-account.test.ts`・`lib/server/multi-account-no-secret.test.ts` | |
| アカウントの切り替えは DB でつながりを確かめる（Cookie の偽造対策）、期限切れは Cookie から外す | 未テスト（`/api/account-switch`） | 未テスト |
| パスワード変更・パスキー操作の前にパスワードを確かめ直す | `lib/server/password-change.test.ts`・`routes/settings/passkeys/passkeys.test.ts`・`routes/settings/account/password/set-password.test.ts` | |

### 削除とスキーマ

#### 退会（アカウント削除）

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| ユーザー名の一致・直近のログイン（2要素目の確認だけでは数えない）・パスワードの確認 | `lib/server/account-deletion.test.ts`・`lib/server/auth.test.ts` | |
| 消す予定を記録 → auth ユーザー → Storage の順に消し、ファイルが残れば記録を残してやり直す | `lib/server/account-deletion.test.ts` | |
| 1ページ・1回の列挙の上限を超えるファイル、深い入れ子のフォルダも消し切る | `lib/server/account-deletion.test.ts`・`lib/server/account-storage-cleanup.test.ts` | |
| auth の削除の失敗・応答だけの失敗・外部キーで止まった場合を分ける | `lib/server/account-deletion.test.ts` | |
| 退会の画面の action（再ログインを促す 403、パスワード違い、成功後に他アカウントの Cookie を消してログアウト） | 未テスト（`/settings/account/delete`） | 未テスト |
| 退会したユーザー名を30日保留する | `account-deletion-followups-migration`（SQL の文面） | |

#### 回数制限（DB 側）

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| 投稿の回数は利用者ごとのカウンターで原子的に数え、`created_at` の指定や削除でやり直せない | `post-rate-limit-migration`・`post-created-at-server-time-migration`（SQL の文面） | |
| DB の回数制限（PT429）は 429 として返し、ハッシュタグの登録へ進まない | `lib/server/actions.test.ts` | |
| API のレート制限（IP 単位、ルームの新着はログイン中ならユーザー単位） | `lib/server/rate-limit.test.ts` | `hooks.server.ts` での適用（429 を返す）と、ログイン・登録・招待の form action の制限（`/auth`）は未テスト |

### 非同期と取りこぼし

#### cursor・ページング

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| 目印は（作成日時, id）の組。同じ時刻をまたいでも重複・欠落しない | `lib/timeline-cursor.test.ts`・`lib/server/notification-page.test.ts`・`lib/server/list-pagination.test.ts` | |
| 次の目印はミュート・ブロックで除く**前**の行から決める（除いても先へ進める） | `lib/server/timeline-pagination.test.ts`・`lib/server/follow-list-page.test.ts`・`lib/server/list-pagination.test.ts` | |
| 1000件の取得上限を超えても最後まで読む・並べ替えは全件から | `lib/server/fetch-all-pages.test.ts`・`lib/server/mylist-paging.test.ts`・`lib/server/anime-list-paging.test.ts` | |
| 件数の RPC は200件ずつに分けて取る | `lib/server/post-counts-chunking.test.ts` | |
| ルームの新着・前の投稿の読み足し（境界の検査） | `routes/api/rooms/posts/room-posts-api.test.ts`（クエリは差し替え） | `queries.ts` の `getRoomPostsBefore`（`beforeCursorFilter`）は未テスト |
| スレッドを開いたまま読み直しても新しい返信に届く | 未テスト（`getPostReplies`・`getPostRepliesAfter`・`/api/posts/[id]/replies`） | 未テスト |

#### 境界時刻

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| 日本時間の0時・朝4時の区切り、24時以降の表記、週の始まり | `lib/utils/jst.test.ts` | |
| 放送前・放送中・終了の切り替え（開始日・終了日の当日） | `lib/broadcast-status.test.ts` | |
| ルームの開場前・受付中・終了、24時間を切ったら残り時間 | `lib/room-timer.test.ts`・`lib/components/room/live-room-sync.svelte.test.ts` | |
| 画像は7日まで使え、回収は8日を過ぎて使われていないものだけ | `lib/post-image-lifetime.test.ts` | |
| 期限切れの制限は書き込みを止めない | `lib/server/actions.test.ts`（`requireAccountCanWrite`） | |
| 下書きは期限を過ぎたら捨てる | `lib/compose-draft.test.ts` | |

#### 遅れて届いた応答・取り消し

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| 古い Promise が新しいものの後に解決しても上書きしない | `lib/latest-resolved.svelte.test.ts` | |
| マイリストの保存: 行ごとに順に送り、取り消した後の応答は無視する | `lib/mylist/save-queue.test.ts` | |
| 入力の確定は、取り消し後に発火しない | `lib/debounced-commit.test.ts` | |
| いいね等の連打・失敗時は、最後に確定した状態へ戻す | `lib/components/post/post-controller.svelte.test.ts`・`lib/server/reaction-intent.test.ts` | |
| 下書きはアカウントごとに分け、投稿後に消す | `lib/compose-draft.test.ts` | |
| ルームの取得中に投稿したら取り直す・Realtime のトークンを取り直してから購読する | `lib/components/room/live-room-sync.svelte.test.ts` | |

#### エラー処理（失敗を 0・空・成功と取り違えない）

| 守りたい分岐 | テスト | 抜け |
|---|---|---|
| 件数の取得に失敗し続けたら null（0 や「見えない」と取り違えない） | `lib/server/post-counts-chunking.test.ts` | |
| 一覧の取得失敗は空の一覧にせず失敗として返す | `lib/server/notification-page.test.ts`・`lib/server/follow-list-page.test.ts`・`lib/server/hashtag-posts-page.test.ts`・`lib/server/list-pagination.test.ts` | |
| 反応の状態の照会に失敗したら何もせず失敗を返す | `lib/server/reaction-intent.test.ts` | |
| 書き込み制限の照会に失敗したら 503 で止める | `lib/server/actions.test.ts` | |

## 未テストの高リスク分岐（優先して足したいもの）

1. `hooks.server.ts`（coverage 0%）: API のレート制限の適用、β外のログインの遮断、二段階認証の振り分け（API は 403）、管理画面の aal2
2. `POST /api/reports`: 未ログイン・書き込み制限・自分自身・見えない対象（404）・二重の通報（409）
3. `/api/account-switch`: DB でのつながりの確認（Cookie の偽造対策）と、期限切れの Cookie の削除
4. `/settings/account/delete` の action: 再ログインの要求・パスワードの確認・成功後の Cookie の削除とログアウト
5. 管理者の操作（`/admin/**` の route と `actions.ts` の管理者向け action）
6. ログイン・登録・招待コードの「次へ」の form action のレート制限（`/auth`）
7. 投稿の削除と画像の後始末（`deletePostAction`・`removePostImages`）
8. スレッドの返信の読み直し（`getPostReplies`・`getPostRepliesAfter`）
9. ミュート・フォローの action（`muteUserAction`・`followAction`・承認・拒否）
10. パスキーの API route と `startPasskeyLogin`
