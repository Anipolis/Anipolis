<script lang="ts">
import UserAvatar from "#lib/components/UserAvatar.svelte";
import UserCardSkeleton from "#lib/components/UserCardSkeleton.svelte";
import { timelineCursorHref } from "#lib/timeline-cursor.ts";
import { page } from "$app/state";
import type { PageProps } from "./$types";

let { data }: PageProps = $props();
const { profile } = $derived(data);
const displayName = $derived(profile.display_name ?? profile.username);
</script>

<svelte:head> <title>{displayName}のフォロー中 - Anipolis</title> </svelte:head>

<div class="page-container">
	<main class="feed-column">
		<div class="page-header">
			<a href="/profile/{profile.username}" class="back-link">
				<svg
					width="18"
					height="18"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M19 12H5M12 19l-7-7 7-7" />
				</svg>
				{displayName}
			</a>
			<h1 class="page-title">フォロー中</h1>
			<p class="page-subtitle">{data.followCounts.following}人</p>
		</div>

		{#await data.list}
			<div class="posts-loading-spinner" role="status" aria-label="読み込み中">
				<div class="spinner" aria-hidden="true"></div>
				<span>読み込み中…</span>
			</div>
			{#each { length: 5 } as _, i (i)}
				<UserCardSkeleton />
			{/each}
		{:then list}
			{#if list.failed}
				<div class="empty-state" role="alert">
					<p>一覧を読み込めませんでした。時間をおいて開き直してください</p>
				</div>
			{:else if list.users.length === 0 && !list.nextCursor}
				<div class="empty-state">
					<p>{data.isContinuation ? "これより前はいません" : "まだフォローしているユーザーがいません"}</p>
				</div>
			{:else}
				<div class="user-list">
					{#each list.users as user (user.id)}
						<a href="/profile/{user.username}" class="user-card">
							<UserAvatar
								src={user.avatar_url}
								username={user.username}
								displayName={user.display_name}
								size="md"
							/>
							<div class="user-info">
								<div class="user-display-name">{user.display_name ?? user.username}</div>
								<div class="user-username">@{user.username}</div>
								{#if user.bio}
									<p class="user-bio">{user.bio}</p>
								{/if}
							</div>
						</a>
					{/each}
				</div>
				{#if list.nextCursor}
					<a href={timelineCursorHref(page.url, list.nextCursor)} class="load-more-btn">さらに読み込む</a>
				{/if}
			{/if}
		{/await}
	</main>
</div>

<style>
.page-header {
	padding: 16px 0 12px;
	border-bottom: 1px solid var(--color-border);
	margin-bottom: 4px;
}

.back-link {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	color: var(--color-text-muted);
	text-decoration: none;
	font-size: 0.85rem;
	margin-bottom: 8px;
}

.back-link:hover {
	color: var(--color-text);
}

.page-title {
	font-size: 1.1rem;
	font-weight: 700;
	margin: 0 0 2px;
	color: var(--color-text);
}

.page-subtitle {
	font-size: 0.8rem;
	color: var(--color-text-muted);
	margin: 0;
}

.empty-state {
	text-align: center;
	padding: 48px 0;
	color: var(--color-text-muted);
}

.user-list {
	display: flex;
	flex-direction: column;
}

.user-card {
	display: flex;
	align-items: flex-start;
	gap: 12px;
	padding: 14px 4px;
	border-bottom: 1px solid var(--color-border);
	text-decoration: none;
	color: inherit;
	transition: background 0.12s;
}

.user-card:hover {
	background: color-mix(in srgb, var(--color-text) 4%, transparent);
}

.user-info {
	flex: 1;
	min-width: 0;
}

.user-display-name {
	font-size: 0.95rem;
	font-weight: 700;
	color: var(--color-text);
}

.user-username {
	font-size: 0.82rem;
	color: var(--color-text-muted);
	margin-bottom: 4px;
}

/* プロフィールの一覧の「さらに読み込む」と同じ見た目 */
.load-more-btn {
	display: block;
	padding: 14px 16px;
	text-align: center;
	font-size: 0.9rem;
	font-weight: 500;
	color: var(--color-accent);
	text-decoration: none;
	transition: background 0.12s;
}

.load-more-btn:hover {
	background: color-mix(in srgb, var(--color-accent) 6%, transparent);
}

.user-bio {
	font-size: 0.85rem;
	color: var(--color-text-muted);
	margin: 0;
	display: -webkit-box;
	-webkit-line-clamp: 2;
	line-clamp: 2;
	-webkit-box-orient: vertical;
	overflow: hidden;
}
</style>
