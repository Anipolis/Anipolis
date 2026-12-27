<script lang="ts">
import type { Snippet } from "svelte";
import AnimeCard from "#lib/components/AnimeCard.svelte";
import ExchangeSubjectiveTags from "#lib/components/ExchangeSubjectiveTags.svelte";
import { ANIME_STATUS_LABELS } from "#lib/mylist/status.ts";
import type { AnimeExchangeAnime, AnimeExchangeItem } from "#lib/types.ts";

/**
 * トレード1回ぶんの結果。届いた作品はアニメ一覧と同じカード（スコアとマイリストのボタン付き）で出し、
 * 届いたメッセージと主観タグ、自分が渡した作品をその横に並べる
 */
type Props = {
	exchange: AnimeExchangeItem;
	/** 見出しの横に出す日付（履歴で使う） */
	date?: string | undefined;
	/** カードのマイリストのボタンを押したとき。渡さなければボタンを出さない */
	onlistedit?: ((e: MouseEvent, anime: AnimeExchangeAnime) => void) | undefined;
	/** その作品のマイリストの欄を開いているか（ボタンの aria-expanded） */
	listEditOpenFor?: ((animeId: string) => boolean) | undefined;
	actions?: Snippet;
};

let { exchange, date, onlistedit, listEditOpenFor, actions }: Props = $props();

const received = $derived(exchange.received_anime);
const receivedStatus = $derived(received?.user_entry?.status);
</script>

<article class="trade-result" class:trade-result--no-card={!received}>
	{#if received}
		<div class="trade-result-card">
			<AnimeCard
				anime={received}
				href="/anime/{encodeURIComponent(received.id)}"
				score={{ kind: "average", value: received.avg_score ?? null, count: received.score_count }}
				titleOnlyOnPhone
				listButton={onlistedit
					? {
							status: receivedStatus,
							label: receivedStatus
								? `マイリスト: ${ANIME_STATUS_LABELS[receivedStatus]}`
								: "マイリストに追加",
							expanded: listEditOpenFor?.(received.id) ?? false,
							onclick: (e) => onlistedit(e, received),
						}
					: null}
			/>
		</div>
	{/if}

	<div class="trade-result-body">
		<p class="trade-result-label">
			<span>届いた作品</span>
			{#if date}
				<time class="trade-result-date">{date}</time>
			{/if}
		</p>
		{#if received}
			{#if exchange.received_comment}
				<p class="trade-result-message">{exchange.received_comment}</p>
			{/if}
			<ExchangeSubjectiveTags tags={exchange.received_subjective_tags} />
		{:else}
			<p class="trade-result-empty">届いた作品の記録がありません</p>
		{/if}

		<div class="trade-result-offered">
			<p class="trade-result-label">渡した作品</p>
			<a class="trade-result-offered-title" href="/anime/{encodeURIComponent(exchange.offered_anime.id)}">
				{exchange.offered_anime.title}
			</a>
			{#if exchange.comment}
				<p class="trade-result-offered-message">{exchange.comment}</p>
			{/if}
			<ExchangeSubjectiveTags tags={exchange.subjective_tags} compact />
		</div>

		{#if actions}
			<div class="trade-result-actions">
				{@render actions()}
			</div>
		{/if}
	</div>
</article>

<style>
.trade-result {
	display: grid;
	grid-template-columns: 152px minmax(0, 1fr);
	gap: 16px;
	align-items: start;
	padding: 16px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: var(--color-surface);
}

.trade-result--no-card {
	grid-template-columns: minmax(0, 1fr);
}

.trade-result-body {
	display: flex;
	flex-direction: column;
	gap: 8px;
	min-width: 0;
}

.trade-result-label {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 8px;
	margin: 0;
	color: var(--color-text-muted);
	font-size: 0.78rem;
	font-weight: 700;
}

.trade-result-date {
	font-weight: 500;
}

/* メッセージが主役。全文を出す */
.trade-result-message {
	margin: 0;
	color: var(--color-text);
	font-size: 0.95rem;
	line-height: 1.6;
	overflow-wrap: anywhere;
	white-space: pre-wrap;
}

.trade-result-empty {
	margin: 0;
	color: var(--color-text-muted);
	font-size: 0.88rem;
}

.trade-result-offered {
	display: flex;
	flex-direction: column;
	gap: 4px;
	margin-top: 4px;
	padding-top: 12px;
	border-top: 1px solid var(--color-border);
}

.trade-result-offered-title {
	color: var(--color-text);
	font-size: 0.9rem;
	font-weight: 700;
	text-decoration: none;
	overflow-wrap: anywhere;
}

.trade-result-offered-title:hover {
	text-decoration: underline;
}

.trade-result-offered-message {
	margin: 0;
	color: var(--color-text-muted);
	font-size: 0.85rem;
	line-height: 1.5;
	overflow-wrap: anywhere;
	white-space: pre-wrap;
}

.trade-result-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	margin-top: 8px;
}

@media (max-width: 640px) {
	.trade-result {
		grid-template-columns: 112px minmax(0, 1fr);
		gap: 12px;
		padding: 12px;
	}

	.trade-result--no-card {
		grid-template-columns: minmax(0, 1fr);
	}
}
</style>
