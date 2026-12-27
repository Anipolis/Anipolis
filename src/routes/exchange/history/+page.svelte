<script lang="ts">
import BottleResult from "#lib/components/BottleResult.svelte";
import MyListQuickEdit from "#lib/components/MyListQuickEdit.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import type { AnimeExchangeAnime } from "#lib/types.ts";
import type { PageProps } from "./$types";

let { data }: PageProps = $props();

let quickEdit = $state<MyListQuickEdit>();

const dateFormat = new Intl.DateTimeFormat("ja-JP", {
	timeZone: "Asia/Tokyo",
	year: "numeric",
	month: "long",
	day: "numeric",
});

/** カードのマイリストのボタン。保存すると、この画面のデータを読み直す */
function openListEdit(e: MouseEvent, anime: AnimeExchangeAnime) {
	quickEdit?.open(e, { id: anime.id, title: anime.title, episode_count: anime.episode_count ?? null });
}

function userEntryOf(animeId: string) {
	for (const entry of data.exchanges) {
		if (entry.received_anime?.id === animeId) return entry.received_anime.user_entry;
		if (entry.offered_anime.id === animeId) return entry.offered_anime.user_entry;
	}
	return null;
}
</script>

<svelte:head> <title>ボトルの履歴 - Anipolis</title> </svelte:head>

<div class="page-container">
	<div class="feed-column history-page">
		<header class="history-header">
			<a href="/exchange" class="back-link" aria-label="アニメボトルに戻る">← アニメボトル</a>
			<h1>ボトルの履歴</h1>
		</header>

		{#if data.exchanges.length === 0}
			<p class="empty-history">まだボトルを流していません。</p>
		{:else}
			<div class="history-list">
				{#each data.exchanges as exchange (exchange.id)}
					<BottleResult
						{exchange}
						date={dateFormat.format(new Date(exchange.created_at))}
						onlistedit={openListEdit}
						listEditOpenFor={(animeId) => quickEdit?.isOpenFor(animeId) ?? false}
					/>
				{/each}
			</div>
		{/if}

		<MyListQuickEdit
			bind:this={quickEdit}
			entryOf={(anime) => userEntryOf(anime.id)}
			action="/anime?/upsertWatchlist"
		/>
	</div>

	<!-- アニメボトルのページと同じ並びにする（右の列がないと、見出しの位置と幅が変わる） -->
	<aside class="sidebar-column">
		<TrendingPanel trending={data.trending} animeTrending={data.animeTrending} />
	</aside>
</div>

<style>
.history-page {
	display: flex;
	flex-direction: column;
	gap: 16px;
}

.history-header {
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.history-header h1 {
	margin: 0;
	color: var(--color-text);
	font-size: 1.5rem;
	line-height: 1.2;
}

.back-link {
	color: var(--color-accent);
	font-weight: 700;
	font-size: 0.85rem;
}

.history-list {
	display: flex;
	flex-direction: column;
	gap: 12px;
}

.empty-history {
	margin: 0;
	color: var(--color-text-muted);
	font-size: 0.9rem;
}
</style>
