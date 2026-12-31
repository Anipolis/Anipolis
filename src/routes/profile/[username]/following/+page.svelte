<script lang="ts">
import { createAppendedList, fetchListPage } from "#lib/appended-list.svelte.ts";
import LoadMoreButton from "#lib/components/LoadMoreButton.svelte";
import UserCardSkeleton from "#lib/components/UserCardSkeleton.svelte";
import UserRow from "#lib/components/UserRow.svelte";
import { createLatestResolved } from "#lib/latest-resolved.svelte.ts";
import { page } from "$app/state";
import type { PageProps } from "./$types";

let { data }: PageProps = $props();
const { profile } = $derived(data);
const displayName = $derived(profile.display_name ?? profile.username);

type ListUser = Awaited<PageProps["data"]["list"]>["users"][number];

// 「さらに読み込む」は、続きをその場で下に足す（別のページへは移らない）。別の人の一覧に移ったら、足した分を捨てる
const listKey = () => `${profile.id}:${page.url.searchParams.get("before") ?? ""}`;
const resolved = createLatestResolved(() => data.list, listKey);
const firstPage = $derived(
	resolved.value && !resolved.value.failed
		? { items: resolved.value.users, nextCursor: resolved.value.nextCursor }
		: null,
);
const list = createAppendedList<ListUser>({
	first: () => firstPage,
	key: listKey,
	// フォローした日時の新しい順に並ぶ
	position: (user) => ({ createdAt: user.followed_at, id: user.id }),
	fetchPage: (cursor) =>
		fetchListPage<ListUser>(`/api/users/${encodeURIComponent(profile.username)}/follows`, cursor, {
			direction: "following",
		}),
});
</script>

<svelte:head> <title>{displayName}のフォロー中 - Anipolis</title> </svelte:head>

<div class="page-container">
	<div class="feed-column">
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

		{#if data.listHidden}
			<div class="empty-state">
				<p>フォロー中の一覧は、このアカウントが承認したフォロワーだけが見られます</p>
			</div>
		{:else if resolved.value === null}
			<div class="posts-loading-spinner" role="status" aria-label="読み込み中">
				<div class="spinner" aria-hidden="true"></div>
				<span>読み込み中…</span>
			</div>
			{#each { length: 5 } as _, i (i)}
				<UserCardSkeleton />
			{/each}
		{:else if resolved.value.failed}
			<div class="empty-state" role="alert">
				<p>一覧を読み込めませんでした。時間をおいて開き直してください</p>
			</div>
		{:else if list.items.length === 0 && !list.nextCursor}
			<div class="empty-state">
				{#if data.isContinuation}
					<p>これより前はいません</p>
				{:else if data.followCounts.following > 0}
					<!-- 人数はいるのに並ばない: 鍵アカウントの行は、承認されたフォロワーにしか出ない（migration 236） -->
					<p>表示できるアカウントがいません</p>
					<p>鍵アカウントは、そのアカウントが承認したフォロワーにだけ表示されます</p>
				{:else}
					<p>まだフォローしているユーザーがいません</p>
				{/if}
			</div>
		{:else}
			<div class="user-list">
				{#each list.items as user (user.id)}
					<UserRow {user} followState={user.follow_state} />
				{/each}
			</div>
			{#if list.nextCursor}
				<LoadMoreButton loading={list.loading} failed={list.failed} onclick={list.loadMore} />
			{/if}
		{/if}
	</div>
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
</style>
