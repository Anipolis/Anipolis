<script lang="ts">
import { animePickMeta } from "#lib/anime-picker.ts";
import AnimeRow from "#lib/components/AnimeRow.svelte";
import PostRow from "#lib/components/PostRow.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import { page } from "$app/state";
import type { PageProps } from "./$types";

let { data }: PageProps = $props();

// 検索欄の値。URL の検索語から作り直し、入力で書き換える。bind:value にして、ハイドレーション前に
// 打った文字も取り込む（一方向の value= だと読み込み直後の入力を空で上書きする、#417）
let queryInput = $derived(data.query);
</script>

<svelte:head> <title>{data.query ? `「${data.query}」の検索結果` : "検索"} - Anipolis</title> </svelte:head>

<div class="page-container">
	<main class="feed-column">
		<h1 class="section-title">検索</h1>

		<form method="GET" action="/search" class="global-search-form">
			<div class="global-search-input-wrap">
				<svg
					class="global-search-icon"
					width="16"
					height="16"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<circle cx="11" cy="11" r="8" />
					<path d="m21 21-4.35-4.35" />
				</svg>
				<input
					type="search"
					name="q"
					class="global-search-input"
					placeholder="作品・投稿・ユーザーを検索"
					bind:value={queryInput}
					aria-label="検索"
				>
			</div>
			<button type="submit" class="global-search-button">検索</button>
		</form>

		<!-- スマホのトレンドは検索語が無いときだけ。検索したら結果を検索欄のすぐ下に出す（#430）。PC は右の列に出る -->
		{#if !data.query}
			<div class="mobile-search-trending">
				<TrendingPanel trending={data.trending} animeTrending={data.animeTrending} />
			</div>
		{/if}

		{#if !data.query}
			<div class="empty-state">
				<p>キーワードを入力して検索してください</p>
			</div>
		{:else}
			<h2 class="search-result-title">「{data.query}」の検索結果</h2>

			<!-- 一致する作品が無いとき・取れなかったときは欄ごと出さない（投稿・ユーザーの結果を先に見せる） -->
			{#if data.animeMatches.length > 0}
				<div class="search-section">
					<h3>作品</h3>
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
				</div>
			{/if}

			{#if data.usersFailed}
				<div class="search-section">
					<h3>ユーザー</h3>
					<p class="flash-error" role="alert">
						ユーザーを検索できませんでした。時間をおいてもう一度検索してください
					</p>
				</div>
			{:else if data.users.length > 0}
				<div class="search-section">
					<h3>ユーザー</h3>
					{#each data.users as user}
						<a href="/profile/{user.username}" class="user-card">
							<UserAvatar
								src={user.avatar_url}
								username={user.username}
								displayName={user.display_name}
								size="md"
							/>
							<div class="user-card-info">
								<div class="user-card-name">{user.display_name ?? user.username}</div>
								<div class="user-card-username">@{user.username}</div>
							</div>
						</a>
					{/each}
				</div>
			{/if}

			<div class="search-section">
				<h3>投稿</h3>
				{#if !data.user}
					<div class="empty-state">
						<p>
							投稿は<a href="/auth?next={encodeURIComponent(page.url.pathname + page.url.search)}"
								>ログイン</a
							>すると検索できます
						</p>
					</div>
				{:else if data.postsFailed}
					<p class="flash-error" role="alert">
						投稿を検索できませんでした。時間をおいてもう一度検索してください
					</p>
				{:else if data.posts.length === 0}
					<div class="empty-state">
						<p>「{data.query}」の投稿は見つかりませんでした</p>
					</div>
				{:else}
					{#each data.posts as post (post.id)}
						<PostRow {post} currentUserId={data.user?.id ?? null} />
					{/each}
				{/if}
			</div>
		{/if}
	</main>

	<aside class="sidebar-column">
		<TrendingPanel trending={data.trending} animeTrending={data.animeTrending} />
	</aside>
</div>

<style>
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

.mobile-search-trending {
	display: none;
}

@media (max-width: 768px) {
	.mobile-search-trending {
		display: block;
		margin-bottom: 24px;
	}
}
</style>
