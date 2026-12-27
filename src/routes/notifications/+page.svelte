<script lang="ts">
import { untrack } from "svelte";
import { activityStatusPhrase } from "#lib/activity.ts";
import { createAppendedList, fetchListPage } from "#lib/appended-list.svelte.ts";
import BottleIcon from "#lib/components/BottleIcon.svelte";
import InfoTip from "#lib/components/InfoTip.svelte";
import LoadMoreButton from "#lib/components/LoadMoreButton.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import { notificationPostPreview } from "#lib/notification-post-preview.ts";
import { requestNotificationCountsRefresh } from "#lib/stores/notifications.ts";
import type { Notification } from "#lib/types.ts";
import { formatRelativeTime } from "#lib/utils/format.ts";
import { page } from "$app/state";
import type { PageProps } from "./$types";

let { data }: PageProps = $props();

// 「さらに読み込む」は、続きをその場で下に足す（別のページへは移らない）
const firstPage = $derived({ items: data.notifications as Notification[], nextCursor: data.nextCursor });
const list = createAppendedList<Notification>({
	first: () => firstPage,
	key: () => page.url.searchParams.get("before") ?? "",
	position: (notif) => ({ createdAt: notif.created_at, id: notif.id }),
	fetchPage: (cursor) => fetchListPage<Notification>("/api/notifications", cursor),
});

// アクティビティへのいいねは、サーバーで同じ記録への分を1件にまとめてある（ページをまたいで数える。#664）。
// 足したあとに先頭のページが読み直されて、同じ記録への新しいいいねが先頭に入ったときは、
// 足した分に残っている前のまとまりを出さない（同じ記録の行が2つ並ばないように）
const entries = $derived.by(() => {
	const seenActivities = new Set<string>();
	return list.items.filter((notif) => {
		if (notif.type !== "activity_like" || !notif.activity_id) return true;
		if (seenActivities.has(notif.activity_id)) return false;
		seenActivities.add(notif.activity_id);
		return true;
	});
});

// 既読化はページが実際に描画された後にだけ行う。server load で既読化すると、
// hover プリロードやブラウザの先読みで load が走っただけで未読が消える（#242）。
$effect(() => {
	if (data.unreadCount === 0) return;
	void untrack(async () => {
		try {
			const response = await fetch("/api/notifications/read", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ category: "normal" }),
			});
			if (response.ok) requestNotificationCountsRefresh();
		} catch {
			// 失敗時は未読のまま残す（次にページを開いたときに再試行される）
		}
	});
});

/** 相手が書いた投稿を指す通知か（返信・メンション）。いいね・リポストは自分の投稿を指す */
function isTheirPost(type: string): boolean {
	return type === "reply" || type === "mention";
}

function notificationLabel(type: string): string {
	if (type === "like") return "があなたの投稿にいいねしました";
	if (type === "repost") return "があなたの投稿をリポストしました";
	if (type === "reply") return "があなたの投稿に返信しました";
	if (type === "mention") return "があなたをメンションしました";
	if (type === "follow") return "があなたをフォローしました";
	if (type === "anime_recommendation") return "が作品を推薦しました";
	if (type === "follow_request") return "さんからフォロー申請が届きました";
	return "";
}
</script>

<svelte:head> <title>通知 - Anipolis</title> </svelte:head>

<div class="page-container">
	<div class="feed-column notifications-column">
		<header class="notifications-header">
			<h1 class="with-info-tip">
				通知
				<InfoTip label="通知に届くもの">
					<p>いいね・リポスト・返信・メンション・フォロー・作品のおすすめ</p>
					<p>
						放送前リマインダー（カレンダーで付けた番組が始まる前の知らせ）は通知に入らず、カレンダーに出ます
					</p>
					<p>フォロー中の人のマイリストの動きは、タイムラインの「アクティビティ」で見られます</p>
				</InfoTip>
			</h1>
		</header>

		{#if entries.length === 0}
			<div class="notifications-empty">
				<p>
					{#if list.nextCursor}
						ここまでに出す通知はありません
					{:else}
						{data.isContinuation ? "これより前の通知はありません" : "通知はまだありません"}
					{/if}
				</p>
			</div>
		{:else}
			<ul class="notification-list">
				{#each entries as notif (notif.id)}
					<!-- 開く前に未読だった通知。データは既読にする前に読んだものなので、開いている間は印が残り、次に開くと消える -->
					<li class="notification-item" class:notification-item--unread={!notif.read}>
						{#if notif.type === "exchange_matched"}
							<div class="notification-room-icon" aria-hidden="true">
								<BottleIcon size={20} />
							</div>
							<div class="notification-body">
								{#if !notif.read}
									<span class="sr-only">未読</span>
								{/if}
								<p class="notification-text">アニメボトルで作品が届きました</p>
								<a href="/exchange" class="notification-anime-preview notification-main-link">
									{#if notif.exchange_anime_cover_url}
										<img
											src={coverThumbSrc(notif.exchange_anime_cover_url)}
											{@attach coverThumbFallback(notif.exchange_anime_cover_url)}
											alt={notif.exchange_anime_title ?? "届いた作品"}
										>
									{/if}
									<span>
										<strong>{notif.exchange_anime_title ?? "届いた作品"}</strong>
										<small>が届きました</small>
									</span>
								</a>
								<span class="notification-time">{formatRelativeTime(notif.created_at)}</span>
							</div>
						{:else if notif.type === "activity_like"}
							<a href="/profile/{notif.actor_username}" class="notification-avatar">
								<UserAvatar
									src={notif.actor_avatar_url}
									username={notif.actor_username}
									displayName={notif.actor_display_name}
									size="md"
								/>
							</a>
							<div class="notification-body">
								{#if !notif.read}
									<span class="sr-only">未読</span>
								{/if}
								<p class="notification-text">
									<a href="/profile/{notif.actor_username}" class="notification-actor">
										{notif.actor_display_name ?? notif.actor_username}
									</a>
									{#if notif.activity_like_others}
										ほか{notif.activity_like_others}人
									{/if}
									があなたのアクティビティにいいねしました
								</p>
								{#if notif.activity_anime_id}
									<a
										href="/anime/{notif.activity_anime_id}"
										class="notification-anime-preview notification-main-link"
									>
										{#if notif.activity_anime_cover_url}
											<img
												src={coverThumbSrc(notif.activity_anime_cover_url)}
												{@attach coverThumbFallback(notif.activity_anime_cover_url)}
												alt={notif.activity_anime_title ?? "作品"}
											>
										{/if}
										<span>
											<strong>{notif.activity_anime_title ?? "作品"}</strong>
											{#if notif.activity_status}
												<small>を{activityStatusPhrase(notif.activity_status)}</small>
											{/if}
										</span>
									</a>
								{/if}
								<span class="notification-time">{formatRelativeTime(notif.created_at)}</span>
							</div>
						{:else}
							{@const postPreview = notificationPostPreview(notif)}
							<a href="/profile/{notif.actor_username}" class="notification-avatar">
								<UserAvatar
									src={notif.actor_avatar_url}
									username={notif.actor_username}
									displayName={notif.actor_display_name}
									size="md"
								/>
							</a>
							<div class="notification-body">
								{#if !notif.read}
									<span class="sr-only">未読</span>
								{/if}
								<p class="notification-text">
									<a
										href="/profile/{notif.actor_username}"
										class="notification-actor"
										class:notification-main-link={notif.type === "follow"}
									>
										{notif.actor_display_name ?? notif.actor_username}
									</a>
									{notificationLabel(notif.type)}
								</p>
								{#if postPreview?.kind === "link"}
									<!-- 本文なし（画像・作品引用のみ等）でも post_id があれば投稿へ移動できるようにする -->
									<a
										href={postPreview.href}
										class="notification-post-preview notification-main-link"
										class:notification-post-preview--placeholder={postPreview.placeholder}
										class:notification-post-preview--theirs={isTheirPost(notif.type) &&
											!postPreview.placeholder}
									>
										{postPreview.text}
									</a>
								{:else if postPreview?.kind === "deleted"}
									<span class="notification-post-preview notification-post-preview--deleted">
										{postPreview.text}
									</span>
								{/if}
								{#if notif.type === "anime_recommendation" && notif.recommendation_anime_id}
									<a
										href="/anime/{notif.recommendation_anime_id}"
										class="notification-anime-preview"
										class:notification-main-link={postPreview?.kind !== "link"}
									>
										{#if notif.recommendation_anime_cover_url}
											<img
												src={coverThumbSrc(notif.recommendation_anime_cover_url)}
												{@attach coverThumbFallback(notif.recommendation_anime_cover_url)}
												alt={notif.recommendation_anime_title ?? "推薦作品"}
											>
										{/if}
										<span> <strong>{notif.recommendation_anime_title ?? "推薦作品"}</strong> </span>
									</a>
								{/if}
								{#if notif.type === "follow_request"}
									<a
										href="/settings/follow-requests"
										class="notification-action-link notification-main-link"
									>
										申請を確認
									</a>
								{/if}
								<span class="notification-time">{formatRelativeTime(notif.created_at)}</span>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		{#if list.nextCursor}
			<!-- 50件ずつ（#249）。ほかの一覧と同じ「さらに読み込む」で、より前の通知を下に足す。
				 まとめたいいねを省いて1件も出せなくても、続きがあれば出す（#664） -->
			<LoadMoreButton loading={list.loading} failed={list.failed} onclick={list.loadMore} />
		{/if}
	</div>

	<aside class="sidebar-column">
		<TrendingPanel trending={data.trending} animeTrending={data.animeTrending} />
	</aside>
</div>

<style>
.notifications-column {
	padding: 0;
}

.notifications-header {
	padding: 1rem 0;
	border-bottom: 1px solid var(--border);
}

.notifications-header h1 {
	font-size: 1.25rem;
	font-weight: 700;
	margin: 0;
}

.notifications-empty {
	padding: 48px 16px;
	text-align: center;
	color: var(--color-text-muted, #94a3b8);
	font-size: 0.9rem;
}

.notification-list {
	list-style: none;
	padding: 0;
	margin: 0;
}

.notification-item {
	/* 押せる範囲と重ねたときの地の色を、文字の左右へはみ出させる幅 */
	--row-bleed: 12px;
	position: relative;
	isolation: isolate;
	display: flex;
	gap: 12px;
	padding: 14px 0;
	border-bottom: 1px solid var(--color-border);
}

/* 行の全体を押せるようにする（タイムラインの行と同じ）。行き先のリンク（投稿・作品など）の押せる範囲を
   行いっぱいに広げる。リンクは本物の <a> のままなので、キーボード・新しいタブで開く操作もそのまま使える */
.notification-main-link::after {
	content: "";
	position: absolute;
	inset: 0 calc(-1 * var(--row-bleed));
	z-index: 0;
}

.notification-main-link:focus-visible {
	outline: none;
}

.notification-main-link:focus-visible::after {
	outline: 2px solid var(--color-accent);
	outline-offset: -2px;
}

/* 重ねたときは、文字に下線を引かず、行の地の色を変える */
.notification-item:has(.notification-main-link):hover::before {
	content: "";
	position: absolute;
	inset: 0 calc(-1 * var(--row-bleed));
	z-index: -1;
	background: var(--color-surface-hover);
}

/* 未読の行は、ホバーと同じ灰色で背景を敷く（青は操作の色なので使わない）。中身の位置は変えない */
.notification-item--unread {
	/* すでに左右へ広げているので、押せる範囲はこの行のままでよい */
	--row-bleed: 0px;
	margin: 0 -12px;
	padding-inline: 12px;
	background: var(--hover-bg);
	/* 灰色の背景の上では薄い文字（時刻・投稿の抜粋）が 4.5:1 に届かない（ライトで 4.34:1）ので、一段濃くする */
	--color-text-muted: var(--color-text-secondary);
}

.sr-only {
	position: absolute;
	width: 1px;
	height: 1px;
	padding: 0;
	margin: -1px;
	overflow: hidden;
	clip: rect(0, 0, 0, 0);
	white-space: nowrap;
	border: 0;
}

/* プロフィールへのリンクは、行いっぱいのリンクより手前に出す */
.notification-avatar {
	position: relative;
	z-index: 1;
	flex-shrink: 0;
}

.notification-room-icon {
	display: grid;
	place-items: center;
	width: 40px;
	height: 40px;
	border-radius: 9999px;
	corner-shape: round;
	background: color-mix(in srgb, var(--accent, #6366f1) 16%, transparent);
	color: var(--accent, #6366f1);
	font-size: 20px;
	flex-shrink: 0;
}

.notification-body {
	display: flex;
	flex-direction: column;
	gap: 4px;
	min-width: 0;
}

/* 太さはタイムラインの行（PostRow）と同じ: 太字は名前だけ、ほかの文字は普通の太さ（サイトの基本は 500） */
.notification-text {
	margin: 0;
	font-size: 14px;
	font-weight: 400;
	color: var(--color-text);
	line-height: 1.4;
}

.notification-actor {
	font-weight: 700;
	color: var(--color-text);
	text-decoration: none;
}

.notification-actor:not(.notification-main-link) {
	position: relative;
	z-index: 1;
}

.notification-actor:not(.notification-main-link):hover {
	text-decoration: underline;
}

.notification-post-preview {
	display: block;
	font-size: 13px;
	font-weight: 400;
	color: var(--color-text-muted);
	text-decoration: none;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

/* 返信・メンションは相手が書いた本文が用件なので、タイムラインの本文と同じ大きさ・行間・色・太さで
   2行まで読ませる。いいね・リポストは「どの投稿に対してか」の手がかりなので、薄い色の1行のまま */
.notification-post-preview--theirs {
	display: -webkit-box;
	font-size: 15px;
	line-height: 1.6;
	color: var(--color-text);
	white-space: normal;
	overflow-wrap: anywhere;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	line-clamp: 2;
}

/* 本文なし投稿の文脈ラベル（「画像の投稿」等）は本文抜粋と区別して斜体にする */
.notification-post-preview--placeholder {
	font-style: italic;
}

/* 削除済み投稿はリンクにせず、薄く表示する */
.notification-post-preview--deleted {
	font-style: italic;
	opacity: 0.7;
	cursor: default;
}

.notification-anime-preview {
	display: flex;
	gap: 10px;
	align-items: center;
	width: fit-content;
	max-width: 100%;
	margin-top: 4px;
	padding: 8px 10px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	color: inherit;
	text-decoration: none;
	background: var(--color-surface);
}

.notification-anime-preview:hover {
	border-color: var(--color-accent);
}

.notification-anime-preview img {
	width: 34px;
	display: block;
	image-rendering: auto;
	border-radius: var(--radius-xs);
	flex-shrink: 0;
}

.notification-anime-preview span {
	display: flex;
	flex-direction: column;
	gap: 2px;
	min-width: 0;
}

.notification-anime-preview strong {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.notification-anime-preview strong {
	font-size: 13px;
}

.notification-anime-preview small {
	font-size: 12px;
	color: var(--color-text-muted);
}

.notification-action-link {
	width: fit-content;
	font-size: 13px;
	font-weight: 700;
	color: var(--color-accent, #6366f1);
	text-decoration: none;
}

/* 時刻はタイムラインの行（.post-row-time）と同じ */
.notification-time {
	font-size: 12px;
	color: var(--color-text-muted);
}
</style>
