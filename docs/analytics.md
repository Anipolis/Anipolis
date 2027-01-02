# 利用状況の計測・アンケート・実験（PostHog）

利用状況の計測、アンケート、実験（A/B）は PostHog で行う。画面のコードには計測の仕組みを書かず、`#lib/analytics.ts` の関数を呼ぶだけにする。

以前の実況ルームの実験の仕組み（`room_experiment_*` の表、`/admin/room-experiments`、退室アンケートのモーダル）は、2026-12 に PostHog へ移すときに外した。表とデータ（2026-07 の実験 7 回分、訪問 78 件、アンケート回答 2 件）も、migration 224 で消した。

## 仕組み

| 部分 | 場所 | 役割 |
| --- | --- | --- |
| 計測の入口 | `src/lib/analytics.ts` | `track()`、`identifyUser()`、`featureVariant()`。送るイベントの名前と中身は `AnalyticsEvents` の型で決める |
| 起動 | `src/routes/+layout.svelte` | `initAnalytics()` を一度呼ぶ。ログイン中の人をユーザー ID で結び付ける |
| 中継 | `src/lib/server/analytics-proxy.ts`、`src/hooks.server.ts` | `/relay` に届いた送信を PostHog へ中継する（広告ブロッカーに止められにくくするため） |
| ルームの滞在 | `src/lib/room-visit-analytics.ts` | 入った・投稿した・出たを送る。ルームの画面は `startRoomVisit()` を呼ぶだけ |

- 鍵（`PUBLIC_POSTHOG_KEY`）が無い環境では何も送らない。開発とステージングは空のままにする
- クリックの自動記録と画面の録画は使わない。投稿の本文やユーザー名がイベントに混ざらないようにするため
- 送る前に URL を削る（`sanitizeAnalyticsEvent`）。`?` 以降・`#` 以降（招待コード、認証のコード、検索語）と、`/profile/[username]` のユーザー名、ページのタイトルは送らない。ユーザー名などが URL に入るページを足したら、`sanitizeAnalyticsPath` も直す
- 利用者は Supabase のユーザー ID だけで結び付ける。メールアドレス・ユーザー名・表示名は送らない
- 送る情報を増やすときは、プライバシーポリシーの「2.6 利用状況の計測に関する情報」も直す

## 初めの設定

1. PostHog でプロジェクトを作る。地域（US / EU）はあとから変えられない
2. Project settings で次を設定する
   - Autocapture: オフ（コード側でもオフにしている）
   - Session replay: オフ
   - Discard client IP data: オン（IP アドレスそのものは残さない）
3. 本番の値として `cloudflare.config.ts` の `worker.env` に次を書く（ブラウザにも配る公開の値。`phx_` で始まる個人用の鍵は書かない）
   - `PUBLIC_POSTHOG_KEY`: プロジェクトの鍵（`phc_` で始まる）
   - `PUBLIC_POSTHOG_REGION`: `us` か `eu`
4. デプロイしたら、PostHog の Activity に `$pageview` が届くことを確かめる

## 送っているイベント

| イベント | いつ | 中身 |
| --- | --- | --- |
| `$pageview` / `$pageleave` | ページを開いた・離れた | URL など（PostHog の標準） |
| `room_entered` | ルームに入った | `room_kind`、`room_id`、`anime_id`、`episode_number`、`on_air` |
| `room_posted` | ルームで投稿した | 同上 |
| `room_left` | ルームを出た（別のページへ移った・タブを閉じた） | 同上 ＋ `stayed_seconds`、`post_count` |

新しいイベントを足すときは、`AnalyticsEvents` に型を足してから `track()` を呼ぶ。

## アンケート

アンケートはコードを書かず、PostHog の Surveys で作る。出す条件もそこで決める。

以前の退室アンケートと同じものを作る場合:

- 種類: Popover
- 表示条件（Display conditions）: 「User sends events」で `room_left` を選び、次の 2 つを登録する（どちらかに当てはまれば出る）
  - `room_left` かつ `post_count` が 1 以上
  - `room_left` かつ `stayed_seconds` が 180 以上
- 繰り返し: Just once
- 質問
  1. 今回の実況ルームは楽しかったですか？（評価 1〜5、楽しくなかった〜とても楽しかった）
  2. 他の人と一緒に見ている感覚はありましたか？（評価 1〜5、なかった〜強くあった）
  3. 投稿の流れは見やすかったですか？（評価 1〜5、見づらかった〜とても見やすかった）
  4. 次回も同じ作品の実況ルームがあれば参加したいですか？（1 つ選ぶ: 必ず参加したい / できれば参加したい / わからない / あまり参加したくない / 参加したくない）
  5. X / Twitterで実況する場合と比べてどうでしたか？（1 つ選ぶ: Anipolisの方がよい / どちらかといえばAnipolis / どちらともいえない / どちらかといえばX / Twitter / X / Twitterの方がよい / 普段X / Twitterで実況しないので比較できない）
  6. よかった点があれば教えてください（自由記述、任意）
  7. 使いにくかった点・改善してほしい点があれば教えてください（自由記述、任意）

アンケートは、ルームを出たあとに移った先のページで出る。タブを閉じたときは出ない。

## 実験（A/B）

1. PostHog の Experiments で実験を作る。機能フラグ（例: `room-latest-button`）と、比べる指標（例: `room_posted` の回数）を決める
2. 画面では `featureVariant()` で振り分けを受け取って表示を分ける

   ```ts
   import { featureVariant } from "#lib/analytics.ts";

   let variant = $state<string | boolean | undefined>(undefined);
   onMount(async () => {
   	variant = await featureVariant("room-latest-button");
   });
   // {#if variant === "test"} 新しい表示 {:else} 今の表示 {/if}
   ```

3. 終わったら、勝った方の表示だけを残し、フラグと分岐を消す

鍵が無い環境やフラグが読めないときは `undefined` が返るので、その場合は今の表示を出す。利用者が少ないうちは差がはっきり出ないので、実験の前に必要な人数を PostHog の見積もりで確かめる。
