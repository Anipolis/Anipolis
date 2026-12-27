<script lang="ts">
import type { Snippet } from "svelte";
import { animeCardMeta } from "#lib/anime-labels.ts";
import AnimeCard from "#lib/components/AnimeCard.svelte";
import ExchangeSubjectiveTags from "#lib/components/ExchangeSubjectiveTags.svelte";
import { ANIME_STATUS_LABELS } from "#lib/mylist/status.ts";
import type { AnimeExchangeAnime, AnimeExchangeItem } from "#lib/types.ts";

/**
 * アニメボトル1回ぶんの結果。「流した作品とその文 → 届いた作品とその文」の順に並べる。
 * 作品は、アニメ一覧のカードの画像と2マス（スコア・マイリスト）を小さく出し、題名・時期・メッセージ・主観タグを
 * その横に並べる（どちらの作品に付いた文かを位置で伝え、画像を大きくしすぎない）。
 * actions（「結果をシェアする」など）は、2組の下の中央に置く。
 * 届いたメッセージ・主観タグがあるときは、その下に小さく「通報」を置く（onreport を渡したとき）
 */
type Props = {
	exchange: AnimeExchangeItem;
	/** 上に出す日付（履歴で使う） */
	date?: string | undefined;
	/** カードのマイリストのボタンを押したとき。渡さなければボタンを出さない */
	onlistedit?: ((e: MouseEvent, anime: AnimeExchangeAnime) => void) | undefined;
	/** その作品のマイリストの欄を開いているか（ボタンの aria-expanded） */
	listEditOpenFor?: ((animeId: string) => boolean) | undefined;
	/** 届いたメッセージの「通報」を押したとき。渡さなければ出さない */
	onreport?: ((exchange: AnimeExchangeItem) => void) | undefined;
	actions?: Snippet;
};

let { exchange, date, onlistedit, listEditOpenFor, onreport, actions }: Props = $props();

const received = $derived(exchange.received_anime);
</script>

{#snippet side(
	label: string,
	anime: AnimeExchangeAnime,
	comment: string | null,
	tags: readonly string[],
	isReceived: boolean,
)}
	{@const status = anime.user_entry?.status}
	{@const meta = animeCardMeta(anime)}
	<div class="bottle-result-side">
		<div class="bottle-result-card">
			<AnimeCard
				{anime}
				href="/anime/{encodeURIComponent(anime.id)}"
				score={{ kind: "average", value: anime.avg_score ?? null, count: anime.score_count }}
				coverOnly
				listButton={onlistedit
					? {
							status,
							label: status ? `マイリスト: ${ANIME_STATUS_LABELS[status]}` : "マイリストに追加",
							expanded: listEditOpenFor?.(anime.id) ?? false,
							onclick: (e) => onlistedit(e, anime),
						}
					: null}
			/>
		</div>
		<div class="bottle-result-text">
			<p class="bottle-result-label" class:bottle-result-label--received={isReceived}>{label}</p>
			<p class="bottle-result-title">
				<a href="/anime/{encodeURIComponent(anime.id)}">{anime.title}</a>
			</p>
			{#if meta}
				<p class="bottle-result-meta">{meta}</p>
			{/if}
			{#if comment}
				<p class="bottle-result-message" class:bottle-result-message--own={!isReceived}>{comment}</p>
			{/if}
			<ExchangeSubjectiveTags {tags} compact />
			{#if isReceived && exchange.received_reported}
				<p class="bottle-result-note">通報したメッセージは表示していません。</p>
			{:else if isReceived && onreport && (comment || tags.length > 0)}
				<button
					type="button"
					class="bottle-result-report"
					aria-label="届いたメッセージを通報"
					onclick={() => onreport(exchange)}
				>
					<span class="i-lucide-flag" aria-hidden="true"></span>
					通報
				</button>
			{/if}
		</div>
	</div>
{/snippet}

<article class="bottle-result">
	{#if date}
		<time class="bottle-result-date">{date}</time>
	{/if}

	<div class="bottle-result-flow">
		{@render side("流した作品", exchange.offered_anime, exchange.comment, exchange.subjective_tags, false)}
		<span class="bottle-result-arrow i-lucide-arrow-right" aria-hidden="true"></span>
		{#if received}
			{@render side("届いた作品", received, exchange.received_comment, exchange.received_subjective_tags, true)}
		{:else}
			<p class="bottle-result-empty">届いた作品の記録がありません</p>
		{/if}
	</div>

	{#if actions}
		<div class="bottle-result-actions">
			{@render actions()}
		</div>
	{/if}
</article>

<style>
.bottle-result {
	--bottle-cover-width: 112px;
	--bottle-arrow-size: 20px;
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 16px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: var(--color-surface);
	container-type: inline-size;
}

.bottle-result-date {
	color: var(--color-text-muted);
	font-size: 0.78rem;
}

/* 狭いときは縦に「作品と文 ↓ 作品と文」 */
.bottle-result-flow {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	gap: 8px;
}

/* 画像（とその下の2マス）の横に、題名・時期・メッセージ */
.bottle-result-side {
	display: grid;
	grid-template-columns: var(--bottle-cover-width) minmax(0, 1fr);
	gap: 12px;
	align-items: start;
	min-width: 0;
}

.bottle-result-text {
	display: flex;
	flex-direction: column;
	gap: 4px;
	min-width: 0;
}

.bottle-result-label {
	margin: 0;
	color: var(--color-text-muted);
	font-size: 0.78rem;
	font-weight: 700;
	line-height: 1.4;
}

.bottle-result-label--received {
	color: var(--color-text);
}

.bottle-result-title {
	margin: 0;
	font-size: 0.95rem;
	font-weight: 700;
	line-height: 1.4;
	overflow-wrap: anywhere;
}

.bottle-result-title a {
	color: var(--color-text);
	text-decoration: none;
}

.bottle-result-title a:hover {
	text-decoration: underline;
}

.bottle-result-meta {
	margin: 0;
	color: var(--color-text-muted);
	font-size: 0.75rem;
	line-height: 1.5;
}

/* 届いたメッセージが主役（自分の文は灰色）。全文を出す */
.bottle-result-message {
	margin: 6px 0 2px;
	color: var(--color-text);
	font-size: 0.95rem;
	line-height: 1.6;
	overflow-wrap: anywhere;
	white-space: pre-wrap;
}

.bottle-result-message--own {
	color: var(--color-text-muted);
}

/* 縦に並ぶときは下向き。画像の列の真ん中に置く */
.bottle-result-arrow {
	width: var(--bottle-arrow-size);
	height: var(--bottle-arrow-size);
	margin-left: calc((var(--bottle-cover-width) - var(--bottle-arrow-size)) / 2);
	color: var(--color-text-muted);
	transform: rotate(90deg);
}

.bottle-result-empty {
	margin: 0;
	color: var(--color-text-muted);
	font-size: 0.88rem;
	line-height: 1.6;
}

.bottle-result-note {
	margin: 6px 0 0;
	color: var(--color-text-muted);
	font-size: 0.75rem;
	line-height: 1.5;
}

/* 目立たせない小さな文字のボタン。押せる範囲は ::before で 40px まで広げる */
.bottle-result-report {
	position: relative;
	display: inline-flex;
	align-items: center;
	align-self: flex-start;
	gap: 4px;
	margin-top: 6px;
	padding: 2px 0;
	border: 0;
	background: none;
	color: var(--color-text-muted);
	font-family: inherit;
	font-size: 0.75rem;
	line-height: 1.5;
	cursor: pointer;
}

.bottle-result-report::before {
	position: absolute;
	inset: -10px -8px;
	content: "";
}

.bottle-result-report:hover {
	color: var(--color-text);
	text-decoration: underline;
}

.bottle-result-report [class^="i-lucide"] {
	width: 12px;
	height: 12px;
}

.bottle-result-actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 8px;
}

/* 幅があるときは横に「作品と文 → 作品と文」。矢印は画像（幅の 1.414 倍の高さ）の真ん中の高さ */
@container (min-width: 600px) {
	.bottle-result-flow {
		grid-template-columns: minmax(0, 1fr) var(--bottle-arrow-size) minmax(0, 1fr);
		gap: 12px;
		align-items: start;
	}

	.bottle-result-arrow {
		margin-left: 0;
		margin-top: calc(var(--bottle-cover-width) * 1.414 / 2 - var(--bottle-arrow-size) / 2);
		transform: none;
	}
}

@media (max-width: 640px) {
	.bottle-result {
		padding: 12px;
	}
}
</style>
