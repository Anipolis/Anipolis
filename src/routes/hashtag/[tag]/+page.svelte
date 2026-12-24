<script lang="ts">
import { createAppendedList, fetchListPage } from "#lib/appended-list.svelte.ts";
import BackLink from "#lib/components/BackLink.svelte";
import LoadMoreButton from "#lib/components/LoadMoreButton.svelte";
import PostCardSkeleton from "#lib/components/PostCardSkeleton.svelte";
import PostRow from "#lib/components/PostRow.svelte";
import { listenPostDeleted } from "#lib/components/post/post-deleted.ts";
import SeoMeta from "#lib/components/SeoMeta.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import { createLatestResolved } from "#lib/latest-resolved.svelte.ts";
import type { Post } from "#lib/types.ts";
import { page } from "$app/state";
import type { PageProps } from "./$types";

let { data }: PageProps = $props();

// 再取得中も前回の一覧を保持する（スケルトンは初回だけ、#100）。別のタグに移ったら保持しない
const timeline = createLatestResolved(
	() => data.posts,
	() => data.tag,
);

// 「さらに読み込む」は、続きをその場で下に足す（別のページへは移らない）。別のタグに移ったら、足した分を捨てる
// 読み直しに失敗したときは null にして、足した分を持ったまま待つ（空のページを「最後まで届いた」と取り違えない）
const firstPage = $derived(
	timeline.value && !data.postsFailed ? { items: timeline.value, nextCursor: data.nextCursor } : null,
);
const list = createAppendedList<Post>({
	first: () => firstPage,
	key: () => `${data.tag}:${page.url.searchParams.get("before") ?? ""}`,
	position: (post) => ({ createdAt: post.created_at, id: post.id }),
	fetchPage: (cursor) => fetchListPage<Post>(`/api/hashtags/${encodeURIComponent(data.tag)}/posts`, cursor),
});
// 自分で削除した投稿は、足した分からも外す（読み直しで取り直すのは先頭のページだけなので）
$effect(() => listenPostDeleted((id) => list.remove(id)));
</script>

<SeoMeta title="#{data.tag} - Anipolis" description="#{data.tag} の投稿 - Anipolis" />

<div class="page-container">
	<div class="feed-column">
		<div class="hashtag-header">
			<BackLink fallbackHref="/" class="hashtag-back-link" />
			<div>
				<h1>#{data.tag}</h1>
			</div>
		</div>

		{#if timeline.value === null}
			<div class="posts-loading-spinner" role="status" aria-label="投稿を読み込み中">
				<div class="spinner" aria-hidden="true"></div>
				<span>読み込み中…</span>
			</div>
			{#each { length: 5 } as _, i (i)}
				<PostCardSkeleton />
			{/each}
		{:else}
			{@const posts = list.items}
			{#if data.postsFailed}
				<div class="empty-state" role="alert">
					<p>投稿を読み込めませんでした。時間をおいて開き直してください</p>
				</div>
			{:else if posts.length === 0 && !list.nextCursor}
				<div class="empty-state">
					<p>
						{data.isContinuation ? "これより前の投稿はありません" : `#${data.tag} の投稿はまだありません`}
					</p>
				</div>
			{:else}
				{#each posts as post (post.id)}
					<PostRow {post} currentUserId={data.user?.id ?? null} />
				{/each}
			{/if}
			{#if !data.postsFailed && list.nextCursor}
				<LoadMoreButton loading={list.loading} failed={list.failed} onclick={list.loadMore} />
			{/if}
		{/if}
	</div>

	<aside class="sidebar-column">
		<TrendingPanel trending={data.trending} animeTrending={data.animeTrending} />
	</aside>
</div>
