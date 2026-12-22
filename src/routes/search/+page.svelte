<script lang="ts">
import { scrollableTabs } from "#lib/actions/scrollableTabs.ts";
import { animePickMeta } from "#lib/anime-picker.ts";
import AnimeRow from "#lib/components/AnimeRow.svelte";
import PostRow from "#lib/components/PostRow.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import UserRow from "#lib/components/UserRow.svelte";
import { DEFAULT_SEARCH_TAB, SEARCH_TAB_LABELS, SEARCH_TABS, searchTabHref } from "#lib/search-tabs.ts";
import { timelineCursorHref } from "#lib/timeline-cursor.ts";
import { page } from "$app/state";
import type { PageProps } from "./$types";

let { data }: PageProps = $props();

// 検索欄の値。URL の検索語から作り直し、入力で書き換える。bind:value にして、ハイドレーション前に
// 打った文字も取り込む（一方向の value= だと読み込み直後の入力を空で上書きする、#417）
let queryInput = $derived(data.query);
</script>

<!-- 投稿が出せないとき（未ログイン・0件）に、ほかのタブへ送る1行 -->
{#snippet otherTabs()}
	<p class="search-other-tabs">
		<a href={searchTabHref(data.query, "anime")}>アニメ</a>や<a href={searchTabHref(data.query, "accounts")}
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
			<!-- 検索し直しても、開いているタブに留まる -->
			{#if data.tab !== DEFAULT_SEARCH_TAB}
				<input type="hidden" name="tab" value={data.tab}>
			{/if}
		</form>

		<!-- 右の列が出ない幅のトレンドは検索語が無いときだけ。検索したら結果を検索欄のすぐ下に出す（#430）。広い幅は右の列に出る -->
		{#if !data.query}
			<div class="mobile-search-trending">
				<TrendingPanel trending={data.trending} animeTrending={data.animeTrending} />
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
						href={searchTabHref(data.query, tab)}
						class="search-tab"
						class:active={data.tab === tab}
						aria-current={data.tab === tab ? "page" : undefined}
					>
						{SEARCH_TAB_LABELS[tab]}
					</a>
				{/each}
			</nav>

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
			{:else if data.posts.length === 0 && !data.postsNextCursor}
				<div class="empty-state">
					<p>「{data.query}」の{data.tab === "images" ? "画像付きの投稿" : "投稿"}は見つかりませんでした</p>
					{@render otherTabs()}
				</div>
			{:else}
				{#each data.posts as post (post.id)}
					<PostRow {post} currentUserId={data.user?.id ?? null} />
				{/each}
				{#if data.postsNextCursor}
					<a href={timelineCursorHref(page.url, data.postsNextCursor)} class="load-more-btn"
						>さらに読み込む</a
					>
				{:else if data.postsHasMore}
					<!-- 関連度順は上限までで止める。続きは、新しい順に最後まで読める「最新」で -->
					<a href={searchTabHref(data.query, "latest")} class="load-more-btn">新しい順でもっと見る</a>
				{/if}
			{/if}
		{/if}
	</div>

	<aside class="sidebar-column">
		<TrendingPanel trending={data.trending} animeTrending={data.animeTrending} />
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

/* プロフィールの一覧の「さらに読み込む」と同じ見た目 */
.load-more-btn {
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

.load-more-btn:hover {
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
