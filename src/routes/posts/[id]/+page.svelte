<script lang="ts">
import { untrack } from "svelte";
import BackLink from "#lib/components/BackLink.svelte";
import PostCardSkeleton from "#lib/components/PostCardSkeleton.svelte";
import PostRow from "#lib/components/PostRow.svelte";
import SeoMeta from "#lib/components/SeoMeta.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import { createLatestResolved } from "#lib/latest-resolved.svelte.ts";
import { page } from "$app/state";
import type { PageProps } from "./$types";

/**
 * 投稿 1 件のページ。共有したリンク・通知・引用のカードの開き先で、専用の見た目は持たない。
 * タイムラインと同じ行を、操作と返信を開いた状態で出す（返信なら、返信先を上に出す）。
 * ルームの投稿はここへ来ず、ルームのその投稿の位置へ送られる（+page.server.ts）
 */
let { data }: PageProps = $props();

// サーバーで決めた題名（投稿者の名前入り）で始め、スレッドが読めたら最新の名前に合わせる
let pageTitle = $state(untrack(() => data.meta.title));

// data.enrichedData は deferred Promise。削除などのあとの再取得で新しい Promise になっても、
// 解決するまでは前回の表示を続ける（スケルトンは初回だけ、#296）。別の投稿に移ったときは保持しない
const thread = createLatestResolved(
	() => data.enrichedData,
	() => page.params["id"] ?? "",
);

$effect(() => {
	const post = thread.value?.post as { display_name?: string | null; username?: string | null } | undefined;
	const name = post?.display_name || post?.username;
	if (name) pageTitle = `${name}の投稿 - Anipolis`;
});
</script>

<SeoMeta
	title={pageTitle}
	description={data.meta.description}
	image={data.meta.image}
	card={data.meta.image ? "summary_large_image" : null}
	type="article"
/>

<div class="page-container">
	<div class="feed-column">
		<BackLink fallbackHref="/" class="post-detail-back">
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
				<path d="m15 18-6-6 6-6" />
			</svg>
		</BackLink>

		{#if thread.value === null && thread.error}
			<div class="empty-state" role="alert">
				<p>投稿を読み込めませんでした</p>
				<button type="button" class="btn" onclick={() => location.reload()}>再読み込み</button>
			</div>
		{:else if thread.value === null || !thread.value.post}
			<div class="posts-loading-spinner" role="status" aria-label="読み込み中">
				<div class="spinner" aria-hidden="true"></div>
				<span>読み込み中…</span>
			</div>
			{#each { length: 3 } as _, i (i)}
				<PostCardSkeleton />
			{/each}
		{:else}
			{@const enriched = thread.value}
			<!-- 返信のときは、返信先を上に出す -->
			{#if enriched.parentPost}
				<PostRow post={enriched.parentPost} currentUserId={data.currentUserId} />
			{/if}
			<!-- リンクで指した投稿。操作と返信を開いた状態で出し、左の線で目立たせる -->
			{#key enriched.post.id}
				<PostRow post={enriched.post} currentUserId={data.currentUserId} defaultOpen highlight />
			{/key}
		{/if}
	</div>

	<aside class="sidebar-column">
		<TrendingPanel trending={data.trending} animeTrending={data.animeTrending} />
	</aside>
</div>
