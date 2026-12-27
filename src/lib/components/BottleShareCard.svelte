<script lang="ts">
import ExchangeSubjectiveTags from "#lib/components/ExchangeSubjectiveTags.svelte";
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import type { AnimeExchangeShare, AnimeExchangeShareAnime } from "#lib/types.ts";

/**
 * 投稿に付けたアニメボトルの結果。「流した作品とその文 ↓ 届いた作品とその文」を縦に並べる。
 * 1組は作品引用のカード（AnimeQuoteCard）と同じ大きさで、押すと作品ページへ進む。
 * 投稿欄のプレビューでは linked を false にしてリンクにしない
 */
interface Props {
	share: AnimeExchangeShare;
	linked?: boolean;
}

let { share, linked = true }: Props = $props();
</script>

{#snippet body(label: string, anime: AnimeExchangeShareAnime, comment: string | null, tags: readonly string[])}
	{#if anime.cover_url}
		<img
			src={coverThumbSrc(anime.cover_url)}
			{@attach coverThumbFallback(anime.cover_url)}
			alt=""
			class="anime-quote-cover"
			loading="lazy"
		>
	{:else}
		<div class="anime-quote-cover anime-quote-cover-empty"></div>
	{/if}
	<div class="bottle-share-text">
		<span class="bottle-share-label">{label}</span>
		<span class="anime-quote-title">{anime.title}</span>
		{#if anime.avg_score != null}
			<span class="anime-quote-meta">
				<span class="anime-quote-score">
					<span class="anime-quote-star" aria-hidden="true">★</span>
					<span class="sr-only">平均スコア</span>
					{anime.avg_score.toFixed(2)}
				</span>
			</span>
		{/if}
		{#if comment}
			<span class="bottle-share-message">{comment}</span>
		{/if}
		<ExchangeSubjectiveTags {tags} compact />
	</div>
{/snippet}

{#snippet side(label: string, anime: AnimeExchangeShareAnime, comment: string | null, tags: readonly string[])}
	{#if linked}
		<a href="/anime/{encodeURIComponent(anime.id)}" class="bottle-share-side" onclick={(e) => e.stopPropagation()}>
			{@render body(label, anime, comment, tags)}
		</a>
	{:else}
		<div class="bottle-share-side">{@render body(label, anime, comment, tags)}</div>
	{/if}
{/snippet}

<div class="bottle-share">
	{@render side("流した作品", share.offered_anime, share.offered_comment, share.offered_subjective_tags)}
	<div class="bottle-share-arrow" aria-hidden="true"><span class="i-lucide-arrow-down"></span></div>
	{@render side("届いた作品", share.received_anime, share.received_comment, share.received_subjective_tags)}
</div>

<style>
/* 枠・余白・画像の幅は作品引用のカード（.anime-quote-card）に合わせる */
.bottle-share {
	margin: 8px 0 4px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: var(--color-surface);
	overflow: hidden;
}

.bottle-share-side {
	display: flex;
	align-items: flex-start;
	gap: 12px;
	padding: 8px;
	color: inherit;
	text-decoration: none;
	transition: background 0.15s;
}

a.bottle-share-side:hover {
	background: var(--color-hover);
	text-decoration: none;
}

.bottle-share-text {
	display: flex;
	flex-direction: column;
	gap: 3px;
	min-width: 0;
}

.bottle-share-label {
	color: var(--color-text-muted);
	font-size: 12px;
	line-height: 1.4;
}

.bottle-share-message {
	margin-top: 3px;
	color: var(--color-text);
	font-size: 14px;
	line-height: 1.6;
	overflow-wrap: anywhere;
	white-space: pre-wrap;
}

/* 矢印は画像の列（8px の余白 + 60px）の真ん中に置く */
.bottle-share-arrow {
	display: flex;
	justify-content: center;
	width: 76px;
	padding-left: 8px;
	color: var(--color-text-muted);
	font-size: 16px;
	line-height: 1;
}

.bottle-share-arrow span {
	display: block;
}
</style>
