<script lang="ts">
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";

/**
 * 引用した作品のカード（#608）。タイムラインでは作品ページへのリンク、
 * 投稿欄のプレビューでは href を渡さずリンクにしない
 */
let {
	anime,
	href = null,
}: {
	anime: { title: string; cover_url: string | null; meta?: string | null; avg_score?: number | null };
	href?: string | null;
} = $props();
</script>

{#snippet body()}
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
	<div class="anime-quote-body">
		<span class="anime-quote-title">{anime.title}</span>
		{#if anime.meta || anime.avg_score != null}
			<span class="anime-quote-meta">
				{#if anime.meta}
					<span>{anime.meta}</span>
				{/if}
				{#if anime.avg_score != null}
					<!-- 一覧カードと同じ出し方（星だけ黄色、数字は平均） -->
					<span class="anime-quote-score">
						<span class="anime-quote-star" aria-hidden="true">★</span>
						<span class="sr-only">平均スコア</span>
						{anime.avg_score.toFixed(2)}
					</span>
				{/if}
			</span>
		{/if}
	</div>
{/snippet}

{#if href}
	<a {href} class="anime-quote-card" onclick={(e) => e.stopPropagation()}>{@render body()}</a>
{:else}
	<div class="anime-quote-card anime-quote-card--static">{@render body()}</div>
{/if}
