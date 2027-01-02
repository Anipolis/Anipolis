<script lang="ts">
import { scrollableTabs } from "#lib/actions/scrollableTabs.ts";
import { animePickMeta } from "#lib/anime-picker.ts";
import { createAppendedList, fetchListPage } from "#lib/appended-list.svelte.ts";
import AnimeRow from "#lib/components/AnimeRow.svelte";
import CachedTrendingPanel from "#lib/components/CachedTrendingPanel.svelte";
import LoadMoreButton from "#lib/components/LoadMoreButton.svelte";
import PostRow from "#lib/components/PostRow.svelte";
import { listenPostDeleted } from "#lib/components/post/post-deleted.ts";
import SelectControl from "#lib/components/SelectControl.svelte";
import UserRow from "#lib/components/UserRow.svelte";
import {
	DEFAULT_SEARCH_TAB,
	SEARCH_PERIOD_LABELS,
	SEARCH_PERIODS,
	SEARCH_TAB_LABELS,
	SEARCH_TABS,
	type SearchFilters,
	type SearchPeriod,
	searchFilterParams,
	searchTabHref,
} from "#lib/search-tabs.ts";
import type { Post } from "#lib/types.ts";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import type { PageProps } from "./$types";

let { data }: PageProps = $props();

// 検索欄の値。URL の検索語から作り直し、入力で書き換える。bind:value にして、ハイドレーション前に
// 打った文字も取り込む（一方向の value= だと読み込み直後の入力を空で上書きする、#417）
let queryInput = $derived(data.query);

// 「最新」「画像」の「さらに読み込む」は、続きをその場で下に足す（別のページへは移らない）。
// 検索語・タブ・絞り込みが変わったら、足した分を捨てる。「関連度順」は上限までで止めるので続きは無い
// 読み直しに失敗したときは null にして、足した分を持ったまま待つ（空のページを「最後まで届いた」と取り違えない）
const postsFirstPage = $derived(data.postsFailed ? null : { items: data.posts, nextCursor: data.postsNextCursor });
const postList = createAppendedList<Post>({
	first: () => postsFirstPage,
	key: () =>
		`${data.query}:${data.tab}:${data.filters.period}:${data.filters.spoilers}:${page.url.searchParams.get("before") ?? ""}`,
	position: (post) => ({ createdAt: post.created_at, id: post.id }),
	fetchPage: (cursor) =>
		fetchListPage<Post>("/api/search/posts", cursor, {
			q: data.query,
			tab: data.tab === "images" ? "images" : "latest",
			...searchFilterParams(data.filters),
		}),
});
// 自分で削除した投稿は、足した分からも外す（読み直しで取り直すのは先頭のページだけなので）
$effect(() => listenPostDeleted((id) => postList.remove(id)));

// 絞り込みは投稿のタブだけに出す（投稿の一覧は登録した人だけに見せるので、未ログインにも出さない）
const showFilters = $derived(data.user !== null && data.tab !== "anime" && data.tab !== "accounts");

/** 絞り込みを変えたら、その URL へ移る（「戻る」で前の絞り込みに戻れる） */
function changeFilters(change: Partial<SearchFilters>) {
	return goto(searchTabHref(data.query, data.tab, { ...data.filters, ...change }), { reset: false });
}
</script>

<!-- 投稿が出せないとき（未ログイン・0件）に、ほかのタブへ送る1行 -->
{#snippet otherTabs()}
	<p class="search-other-tabs">
		<a href={searchTabHref(data.query, "anime", data.filters)}>アニメ</a>や<a
			href={searchTabHref(data.query, "accounts", data.filters)}
			>アカウント</a
		>を探す
	</p>
{/snippet}

<svelte:head> <title>{data.query ? `「${data.query}」の検索結果` : "検索"} - Anipolis</title> </svelte:head>

<div class="page-container">
	<div class="feed-column">
		<h1 class="section-title">検索</h1>

		<form method="GET" action="/search" class="global-search-form">
			<div class="global-search-input-wrap">
				<!-- PC は Enter で送るので、送るボタンの代わりに左へ灰色の虫めがねを置く（アニメの一覧の PC と同じ見た目） -->
				<span class="i-lucide-search global-search-icon" aria-hidden="true"></span>
				<input
					type="search"
					name="q"
					class="global-search-input"
					placeholder="投稿・アニメ・アカウントを検索"
					enterkeyhint="search"
					bind:value={queryInput}
					aria-label="検索"
				>
				<button type="submit" class="global-search-button" aria-label="検索" title="検索">
					<span class="i-lucide-search" aria-hidden="true"></span>
				</button>
			</div>
			<!-- 検索し直しても、開いているタブに留まり、絞り込みも外さない -->
			{#if data.tab !== DEFAULT_SEARCH_TAB}
				<input type="hidden" name="tab" value={data.tab}>
			{/if}
			{#each Object.entries(searchFilterParams(data.filters)) as [name, value] (name)}
				<input type="hidden" {name} {value}>
			{/each}
		</form>

		<!-- 右の列が出ない幅のトレンドは検索語が無いときだけ。検索したら結果を検索欄のすぐ下に出す（#430）。広い幅は右の列に出る -->
		{#if !data.query}
			<div class="mobile-search-trending">
				<CachedTrendingPanel />
			</div>
		{/if}

		{#if !data.query}
			<!-- スマホはすぐ上にトレンドが出るので、この案内は出さない（検索欄の中の文字と同じ内容） -->
			<div class="empty-state search-empty-hint">
				<p>キーワードを入力して検索してください</p>
			</div>
		{:else}
			<h2 class="sr-only">「{data.query}」の検索結果</h2>

			<nav
				class="search-tabs"
				aria-label="検索結果の種類"
				{@attach scrollableTabs(".search-tab.active", data.tab)}
			>
				{#each SEARCH_TABS as tab (tab)}
					<a
						href={searchTabHref(data.query, tab, data.filters)}
						class="search-tab"
						class:active={data.tab === tab}
						aria-current={data.tab === tab ? "page" : undefined}
					>
						{SEARCH_TAB_LABELS[tab]}
					</a>
				{/each}
			</nav>

			{#if showFilters}
				<div class="search-filters">
					<SelectControl
						aria-label="期間"
						value={data.filters.period}
						onchange={(event) => changeFilters({ period: event.currentTarget.value as SearchPeriod })}
					>
						{#each SEARCH_PERIODS as period (period)}
							<option value={period}>{SEARCH_PERIOD_LABELS[period]}</option>
						{/each}
					</SelectControl>
					<!-- 2択なので、開かずに押せるよう並べる -->
					<fieldset class="search-spoiler" aria-label="ネタバレ指定の投稿">
						{#each [false, true] as spoilers (spoilers)}
							<button
								type="button"
								class="search-spoiler-option"
								aria-pressed={data.filters.spoilers === spoilers}
								onclick={() => changeFilters({ spoilers })}
							>
								{spoilers ? "ネタバレあり" : "ネタバレなし"}
							</button>
						{/each}
					</fieldset>
				</div>
			{/if}

			{#if data.tab === "anime"}
				{#if data.animeFailed}
					<p class="flash-error" role="alert">
						アニメを検索できませんでした。時間をおいてもう一度検索してください
					</p>
				{:else if data.animeMatches.length === 0}
					<div class="empty-state">
						<p>「{data.query}」のアニメは見つかりませんでした</p>
					</div>
				{:else}
					<ul class="search-anime-list">
						{#each data.animeMatches as anime (anime.id)}
							<li>
								<AnimeRow
									coverUrl={anime.cover_url}
									title={anime.title}
									meta={animePickMeta(anime)}
									href="/anime/{anime.id}"
								/>
							</li>
						{/each}
					</ul>
					{#if data.hasMoreAnime}
						<a class="search-anime-more" href="/anime?search={encodeURIComponent(data.query)}">
							ほかの作品をアニメの一覧で見る
						</a>
					{/if}
				{/if}
			{:else if data.tab === "accounts"}
				{#if data.usersFailed}
					<p class="flash-error" role="alert">
						アカウントを検索できませんでした。時間をおいてもう一度検索してください
					</p>
				{:else if data.users.length === 0}
					<div class="empty-state">
						<p>「{data.query}」のアカウントは見つかりませんでした</p>
					</div>
				{:else}
					{#each data.users as user (user.id)}
						<UserRow {user} followState={user.follow_state} />
					{/each}
				{/if}
			{:else if !data.user}
				<!-- 投稿の一覧は登録した人だけに見せる。アニメとアカウントは見られるので、そちらへ送る -->
				<div class="empty-state">
					<p>
						投稿は<a href="/auth?next={encodeURIComponent(page.url.pathname + page.url.search)}">ログイン</a
						>すると検索できます
					</p>
					{@render otherTabs()}
				</div>
			{:else if data.postsFailed}
				<p class="flash-error" role="alert">投稿を検索できませんでした。時間をおいてもう一度検索してください</p>
			{:else if postList.items.length === 0 && !postList.nextCursor}
				<div class="empty-state">
					<p>「{data.query}」の{data.tab === "images" ? "画像付きの投稿" : "投稿"}は見つかりませんでした</p>
					{#if data.filters.period !== "all"}
						<!-- 期間を絞ったまま忘れて、投稿が無いように見えるのを防ぐ -->
						<p class="search-other-tabs">
							<a href={searchTabHref(data.query, data.tab, { ...data.filters, period: "all" })}
								>全期間で探す</a
							>
						</p>
					{/if}
					{@render otherTabs()}
				</div>
			{:else}
				{#each postList.items as post (post.id)}
					<PostRow {post} currentUserId={data.user?.id ?? null} />
				{/each}
				{#if postList.nextCursor}
					<LoadMoreButton loading={postList.loading} failed={postList.failed} onclick={postList.loadMore} />
				{:else if data.postsHasMore}
					<!-- 関連度順は上限までで止める。続きは、新しい順に最後まで読める「最新」で -->
					<a href={searchTabHref(data.query, "latest", data.filters)} class="search-latest-link"
						>新しい順でもっと見る</a
					>
				{/if}
			{/if}
		{/if}
	</div>

	<aside class="sidebar-column">
		<CachedTrendingPanel />
	</aside>
</div>

<style>
/* ---- 検索結果のタブ（マイリストのステータスと同じ形: 選択中は本文の色＋青い下線） ---- */
.search-tabs {
	display: flex;
	margin-bottom: 8px;
	overflow-x: auto;
	border-bottom: 1px solid var(--color-border);
	scrollbar-width: none;
}

.search-tabs::-webkit-scrollbar {
	display: none;
}

.search-tab {
	position: relative;
	display: flex;
	flex: 1 0 auto;
	align-items: center;
	justify-content: center;
	min-height: 44px;
	padding: 0 12px;
	color: var(--color-text-muted);
	font-size: var(--text-base);
	font-weight: 700;
	white-space: nowrap;
	text-decoration: none;
	transition: color 0.15s;
}

.search-tab:hover,
.search-tab.active {
	color: var(--color-text);
	text-decoration: none;
}

.search-tab.active::after {
	position: absolute;
	right: 12px;
	bottom: 0;
	left: 12px;
	height: 2px;
	border-radius: 2px 2px 0 0; /* radius-allow: 太さ2pxの下線の端を丸めるだけ */
	background: var(--color-accent);
	content: "";
}

/* 狭い幅では左右を詰める（360px まで5つが入りきる。それより狭い幅では横に送る） */
@media (max-width: 480px) {
	.search-tab {
		padding: 0 8px;
	}

	.search-tab.active::after {
		right: 8px;
		left: 8px;
	}
}

/* 期間（プルダウン）と、ネタバレの2択。2択の見た目は実況ルームの並び順・カレンダーの表示と同じ */
.search-filters {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	margin-bottom: 8px;
}

.search-filters :global(.select-control) {
	height: 32px;
}

.search-spoiler {
	display: inline-flex;
	/* fieldset がもともと持つ余白と最小幅を消す */
	min-width: 0;
	margin: 0;
	padding: 2px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-xs);
}

.search-spoiler-option {
	height: 26px;
	padding: 0 10px;
	border: 0;
	border-radius: calc(var(--radius-xs) - 2px);
	background: transparent;
	color: var(--color-text-secondary);
	font: inherit;
	font-size: 13px;
	font-weight: 600;
	white-space: nowrap;
	cursor: pointer;
}

.search-spoiler-option:hover {
	color: var(--color-text);
}

.search-spoiler-option[aria-pressed="true"] {
	background: var(--hover-bg);
	color: var(--color-text);
}

/* 指で押すボタンは 40px 以上 */
@media (pointer: coarse) {
	.search-filters :global(.select-control),
	.search-spoiler-option {
		height: 40px;
	}

	/* 360px の幅でも1行に収める */
	.search-spoiler-option {
		padding: 0 7px;
	}
}

.search-other-tabs {
	margin-top: 8px;
	font-size: var(--text-sm);
}

.search-anime-list {
	margin: 0;
	padding: 0;
	list-style: none;
}

.search-anime-more {
	display: inline-flex;
	align-items: center;
	min-height: 44px;
	padding-inline: 6px;
	font-size: 14px;
}

/* 「さらに読み込む」（LoadMoreButton）と同じ見た目。こちらは「最新」のタブへ移るリンク */
.search-latest-link {
	display: block;
	padding: 14px 16px;
	text-align: center;
	font-size: 0.9rem;
	font-weight: 500;
	color: var(--color-accent);
	text-decoration: none;
	border-top: 1px solid var(--color-border);
	transition: background 0.12s;
}

.search-latest-link:hover {
	background: color-mix(in srgb, var(--color-accent) 6%, transparent);
}

.sr-only {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}

.mobile-search-trending {
	display: none;
}

/* 右の列が消える幅で出す。app.css の .sidebar-column を隠す幅（1160px 以下）と合わせる。
   これより狭くすると、その間はトレンドがどこにも出ない */
@media (max-width: 1160px) {
	.mobile-search-trending {
		display: block;
		margin-bottom: 24px;
	}

	.search-empty-hint {
		display: none;
	}
}
</style>
