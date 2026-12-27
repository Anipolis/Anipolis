<script lang="ts">
import type { Snippet } from "svelte";
import AnimeCard from "#lib/components/AnimeCard.svelte";
import ExchangeSubjectiveTags from "#lib/components/ExchangeSubjectiveTags.svelte";
import { ANIME_STATUS_LABELS } from "#lib/mylist/status.ts";
import type { AnimeExchangeAnime, AnimeExchangeItem } from "#lib/types.ts";

/**
 * トレード1回ぶんの結果。渡した作品と届いた作品を左右に並べ（何と何を換えたかが一目で分かる）、
 * どちらもアニメ一覧と同じカード（スコアとマイリストのボタン付き）で出す。
 * メッセージと主観タグは、広いときはカードの横、狭いときは下に全文で出す。
 * actions（「結果をシェアする」など）は、メッセージの長さによらず、いつも枠の右下に置く
 */
type Props = {
	exchange: AnimeExchangeItem;
	/** 上に出す日付（履歴で使う） */
	date?: string | undefined;
	/** カードのマイリストのボタンを押したとき。渡さなければボタンを出さない */
	onlistedit?: ((e: MouseEvent, anime: AnimeExchangeAnime) => void) | undefined;
	/** その作品のマイリストの欄を開いているか（ボタンの aria-expanded） */
	listEditOpenFor?: ((animeId: string) => boolean) | undefined;
	actions?: Snippet;
};

let { exchange, date, onlistedit, listEditOpenFor, actions }: Props = $props();

const received = $derived(exchange.received_anime);
const hasReceivedNote = $derived(
	Boolean(received) && (Boolean(exchange.received_comment) || (exchange.received_subjective_tags?.length ?? 0) > 0),
);
const hasOwnNote = $derived(Boolean(exchange.comment) || (exchange.subjective_tags?.length ?? 0) > 0);
const hasBody = $derived(hasReceivedNote || hasOwnNote || Boolean(actions));
</script>

{#snippet card(anime: AnimeExchangeAnime)}
	{@const status = anime.user_entry?.status}
	<AnimeCard
		{anime}
		href="/anime/{encodeURIComponent(anime.id)}"
		score={{ kind: "average", value: anime.avg_score ?? null, count: anime.score_count }}
		titleOnlyOnPhone
		listButton={onlistedit
			? {
					status,
					label: status ? `マイリスト: ${ANIME_STATUS_LABELS[status]}` : "マイリストに追加",
					expanded: listEditOpenFor?.(anime.id) ?? false,
					onclick: (e) => onlistedit(e, anime),
				}
			: null}
	/>
{/snippet}

<article class="trade-result">
	{#if date}
		<time class="trade-result-date">{date}</time>
	{/if}

	<div class="trade-result-layout">
		<div class="trade-result-pair">
			<div class="trade-result-side">
				<p class="trade-result-label">渡した作品</p>
				{@render card(exchange.offered_anime)}
			</div>
			<span class="trade-result-arrow i-lucide-arrow-right" aria-hidden="true"></span>
			<div class="trade-result-side">
				<p class="trade-result-label trade-result-label--received">届いた作品</p>
				{#if received}
					{@render card(received)}
				{:else}
					<p class="trade-result-empty">届いた作品の記録がありません</p>
				{/if}
			</div>
		</div>

		{#if hasBody}
			<div class="trade-result-body">
				{#if hasReceivedNote}
					<div class="trade-result-note">
						<p class="trade-result-label">届いたメッセージ</p>
						{#if exchange.received_comment}
							<p class="trade-result-message">{exchange.received_comment}</p>
						{/if}
						<ExchangeSubjectiveTags tags={exchange.received_subjective_tags} />
					</div>
				{/if}

				{#if hasOwnNote}
					<div class="trade-result-note">
						<p class="trade-result-label">あなたのメッセージ</p>
						{#if exchange.comment}
							<p class="trade-result-message trade-result-message--own">{exchange.comment}</p>
						{/if}
						<ExchangeSubjectiveTags tags={exchange.subjective_tags} compact />
					</div>
				{/if}

				{#if actions}
					<div class="trade-result-actions">
						{@render actions()}
					</div>
				{/if}
			</div>
		{/if}
	</div>
</article>

<style>
.trade-result {
	--trade-arrow-size: 20px;
	--trade-pair-gap: 8px;
	--trade-label-height: 20px;
	--trade-label-gap: 6px;
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 16px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: var(--color-surface);
	container-type: inline-size;
}

.trade-result-date {
	color: var(--color-text-muted);
	font-size: 0.78rem;
}

.trade-result-layout {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	gap: 16px;
	align-items: start;
}

/* 2枚のカードと、その間の矢印 */
.trade-result-pair {
	display: grid;
	grid-template-columns: minmax(0, 1fr) var(--trade-arrow-size) minmax(0, 1fr);
	gap: var(--trade-pair-gap);
	align-items: start;
	container-type: inline-size;
}

.trade-result-side {
	display: flex;
	flex-direction: column;
	gap: var(--trade-label-gap);
	min-width: 0;
}

.trade-result-label {
	margin: 0;
	height: var(--trade-label-height);
	color: var(--color-text-muted);
	font-size: 0.78rem;
	font-weight: 700;
	line-height: var(--trade-label-height);
	white-space: nowrap;
}

.trade-result-label--received {
	color: var(--color-text);
}

/* 矢印は画像（幅の 1.414 倍の高さ）の真ん中の高さに置く */
.trade-result-arrow {
	width: var(--trade-arrow-size);
	height: var(--trade-arrow-size);
	margin-top: calc(
		var(--trade-label-height) +
		var(--trade-label-gap) +
		(100cqw - var(--trade-arrow-size) - var(--trade-pair-gap) * 2) /
		2 *
		1.414 / 2 -
		var(--trade-arrow-size) /
		2
	);
	color: var(--color-text-muted);
}

.trade-result-empty {
	margin: 0;
	color: var(--color-text-muted);
	font-size: 0.88rem;
	line-height: 1.6;
}

/* 横に並ぶときはカードと同じ高さまで伸ばし、ボタンを下端に寄せる */
.trade-result-body {
	display: flex;
	flex-direction: column;
	gap: 16px;
	align-self: stretch;
	min-width: 0;
}

.trade-result-note {
	display: flex;
	flex-direction: column;
	gap: 6px;
	min-width: 0;
}

/* 届いたメッセージが主役。全文を出す */
.trade-result-message {
	margin: 0;
	color: var(--color-text);
	font-size: 0.95rem;
	line-height: 1.6;
	overflow-wrap: anywhere;
	white-space: pre-wrap;
}

.trade-result-message--own {
	color: var(--color-text-muted);
	font-size: 0.85rem;
	line-height: 1.5;
}

.trade-result-actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: 8px;
	margin-top: auto;
}

/* 幅があるときは、カードを 152px ずつに止めて、メッセージを横に置く */
@container (min-width: 560px) {
	.trade-result-layout {
		grid-template-columns: 340px minmax(0, 1fr);
	}
}

@media (max-width: 640px) {
	.trade-result {
		padding: 12px;
	}
}
</style>
