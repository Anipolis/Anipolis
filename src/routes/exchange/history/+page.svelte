<script lang="ts">
import { SvelteSet } from "svelte/reactivity";
import { createAppendedList, fetchListPage } from "#lib/appended-list.svelte.ts";
import BottleReportModal from "#lib/components/BottleReportModal.svelte";
import BottleResult from "#lib/components/BottleResult.svelte";
import LoadMoreButton from "#lib/components/LoadMoreButton.svelte";
import MyListQuickEdit from "#lib/components/MyListQuickEdit.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import { withReportedMessage } from "#lib/exchange-report.ts";
import type { AnimeExchangeAnime, AnimeExchangeItem } from "#lib/types.ts";
import type { PageProps } from "./$types";

let { data }: PageProps = $props();

let quickEdit = $state<MyListQuickEdit>();

// 「さらに読み込む」は、続きをその場で下に足す。先頭のページは load が返し、足した分は画面側で持つ
const history = createAppendedList<AnimeExchangeItem>({
	first: () => data.history,
	key: () => "exchange-history",
	position: (item) => ({ createdAt: item.created_at, id: item.id }),
	fetchPage: (cursor) => fetchListPage<AnimeExchangeItem>("/api/exchange/history", cursor),
});

// 通報したメッセージは、その場で隠す（足した分は読み直さないので、画面側で覚えておく）
let reportingId = $state<string | null>(null);
const reportedIds = new SvelteSet<string>();
const exchanges = $derived(history.items.map((item) => (reportedIds.has(item.id) ? withReportedMessage(item) : item)));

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
	for (const entry of exchanges) {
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

		{#if !data.history}
			<p class="empty-history" role="alert">
				履歴を読み込めませんでした。<a href="/exchange/history">再読み込み</a>
			</p>
		{:else if exchanges.length === 0}
			<p class="empty-history">まだボトルを流していません。</p>
		{:else}
			<div class="history-list">
				{#each exchanges as exchange (exchange.id)}
					<BottleResult
						{exchange}
						date={dateFormat.format(new Date(exchange.created_at))}
						onlistedit={openListEdit}
						listEditOpenFor={(animeId) => quickEdit?.isOpenFor(animeId) ?? false}
						onreport={(target) => (reportingId = target.id)}
					/>
				{/each}
			</div>
			{#if history.nextCursor}
				<LoadMoreButton loading={history.loading} failed={history.failed} onclick={history.loadMore} />
			{/if}
		{/if}

		{#if reportingId}
			<BottleReportModal
				exchangeId={reportingId}
				onclose={() => (reportingId = null)}
				onreported={(id) => {
					reportedIds.add(id);
					reportingId = null;
				}}
			/>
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
