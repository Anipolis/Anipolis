<script lang="ts">
import type { Attachment } from "svelte/attachments";
import AnimeExchangeResult from "#lib/components/AnimeExchangeResult.svelte";
import AnimeIcon from "#lib/components/AnimeIcon.svelte";
import CollectionShareCard from "#lib/components/CollectionShareCard.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import { contentWarningLabel, hasContentWarning } from "#lib/content-warning.ts";
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import { quotedPostPlaceholder } from "#lib/quoted-post.ts";
import type { PostController } from "./post-controller.svelte";

interface Props {
	controller: PostController;
	/** 引用した作品をカードで出す（ルームの中やルームの投稿では出さない） */
	animeCard?: boolean;
	/** 投稿詳細: 画像を切らず元の比率のまま、2列で行ごとに高さをそろえて並べる */
	naturalImages?: boolean;
}

let { controller, animeCard = false, naturalImages = false }: Props = $props();

const post = $derived(controller.post);

// 縦横比はデータに無いので、読み込んでから測る。測るまでは仮の比率で場所を取る
const PLACEHOLDER_RATIO = 4 / 3;
let imageRatios = $state<Record<string, number>>({});

const imageRows = $derived.by(() => {
	const urls = post.image_urls ?? [];
	const rows: { url: string; index: number }[][] = [];
	for (let i = 0; i < urls.length; i += 2) {
		rows.push(urls.slice(i, i + 2).map((url, j) => ({ url, index: i + j })));
	}
	return rows;
});

function ratioOf(url: string) {
	return imageRatios[url] ?? PLACEHOLDER_RATIO;
}

function measureRatio(url: string): Attachment<HTMLImageElement> {
	return (img) => {
		const read = () => {
			if (img.naturalWidth > 0 && img.naturalHeight > 0) {
				imageRatios[url] = img.naturalWidth / img.naturalHeight;
			}
		};
		if (img.complete) read();
		img.addEventListener("load", read);
		return () => img.removeEventListener("load", read);
	};
}

function openExchangeModal(event: Event) {
	event.preventDefault();
	event.stopPropagation();
	controller.exchangeModalOpen = true;
}

function openLightbox(event: MouseEvent, url: string) {
	event.preventDefault();
	event.stopPropagation();
	controller.lightboxUrl = url;
}
</script>

{#if post.quoted_post}
	{@const quoted = post.quoted_post}
	{@const placeholder = quotedPostPlaceholder(quoted)}
	<!-- 引用枠は全体で元の投稿へのリンク。画像も拡大せず、押すと元の投稿を開く（X の引用と同じ） -->
	<a href="/posts/{quoted.id}" class="quoted-post" onclick={(e) => e.stopPropagation()}>
		<div class="quoted-post-header">
			<UserAvatar src={quoted.avatar_url} username={quoted.username} size="sm" />
			<span class="quoted-post-name">{quoted.display_name || quoted.username}</span>
			<span class="quoted-post-at">@{quoted.username}</span>
		</div>
		{#if hasContentWarning(quoted)}
			<!-- 引用元の CW は引用枠でも守る。本文・画像・作品は元の投稿を開いて展開したときだけ見せる（#319, #290） -->
			<p class="quoted-post-content quoted-post-cw">
				<span class="i-lucide-triangle-alert" aria-hidden="true"></span>
				{contentWarningLabel(quoted)}
			</p>
		{:else}
			{#if placeholder}
				<!-- 本文の無い引用元は、空の枠にせず何の投稿かを出す（#290） -->
				<p class="quoted-post-content quoted-post-placeholder">{placeholder}</p>
			{:else}
				<p class="quoted-post-content">{quoted.content}</p>
			{/if}
			{#if quoted.anime}
				<p class="quoted-post-anime">
					<AnimeIcon size={13} />
					<span class="quoted-post-anime-title">{quoted.anime.title}</span>
				</p>
			{/if}
			{#if quoted.image_urls.length > 0}
				<div class="quoted-post-images">
					{#each quoted.image_urls as url, i}
						<img
							src={url}
							alt="引用元の画像 {i + 1}"
							class="quoted-post-image"
							loading="lazy"
							width="72"
							height="72"
						>
					{/each}
				</div>
			{/if}
		{/if}
	</a>
{/if}

{#if post.exchange_share}
	<!-- カード全体を押せるように、中身の上に透明なボタンを重ねる（ブロック要素を含むので button で包めない） -->
	<div class="exchange-share-inline">
		<button
			type="button"
			class="exchange-share-hitarea"
			aria-label={`トレード結果を見る: ${post.exchange_share.offered_anime.title} から ${post.exchange_share.received_anime.title}`}
			onclick={openExchangeModal}
		></button>
		<AnimeExchangeResult
			offeredAnime={post.exchange_share.offered_anime}
			receivedAnime={post.exchange_share.received_anime}
			offeredComment={post.exchange_share.offered_comment}
			receivedComment={post.exchange_share.received_comment}
			offeredSubjectiveTags={post.exchange_share.offered_subjective_tags}
			receivedSubjectiveTags={post.exchange_share.received_subjective_tags}
			mode="timeline"
			linkCards={false}
		/>
	</div>
{:else if post.anime_quote && animeCard}
	<a href="/anime/{post.anime_quote.id}" class="anime-quote-card" onclick={(e) => e.stopPropagation()}>
		{#if post.anime_quote.cover_url}
			<img
				src={coverThumbSrc(post.anime_quote.cover_url)}
				{@attach coverThumbFallback(post.anime_quote.cover_url)}
				alt=""
				class="anime-quote-cover"
				loading="lazy"
			>
		{:else}
			<div class="anime-quote-cover anime-quote-cover-empty"></div>
		{/if}
		<div class="anime-quote-body">
			<span class="anime-quote-title">{post.anime_quote.title}</span>
			{#if post.anime_quote.meta || post.anime_quote.avg_score != null}
				<span class="anime-quote-meta">
					{#if post.anime_quote.meta}
						<span>{post.anime_quote.meta}</span>
					{/if}
					{#if post.anime_quote.avg_score != null}
						<!-- 一覧カードと同じ出し方（星だけ黄色、数字は平均） -->
						<span class="anime-quote-score">
							<span class="anime-quote-star" aria-hidden="true">★</span>
							<span class="sr-only">平均スコア</span>
							{post.anime_quote.avg_score.toFixed(2)}
						</span>
					{/if}
				</span>
			{/if}
		</div>
	</a>
{/if}

<!-- シェアしたコレクション（193）。持ち主が非公開にした・消した・鍵で見られないときは、カードの代わりに知らせる -->
{#if post.collection_share}
	<CollectionShareCard share={post.collection_share} />
{:else if post.collection_id}
	<p class="collection-share-gone">
		<span class="i-lucide-folder-lock" aria-hidden="true"></span>
		このコレクションは見られません
	</p>
{/if}

{#if naturalImages && imageRows.length > 0}
	<div class="post-images-natural">
		{#each imageRows as row, r (r)}
			{@const rowRatio = row.reduce((sum, image) => sum + ratioOf(image.url), 0)}
			<div class="post-image-row" style:--row-ratio={rowRatio} style:--row-gaps={row.length - 1}>
				{#each row as image (image.index)}
					<button
						type="button"
						class="post-image-natural-link"
						style:flex-grow={ratioOf(image.url) / rowRatio}
						style:aspect-ratio={ratioOf(image.url)}
						aria-label="画像 {image.index + 1} を拡大"
						onclick={(e) => openLightbox(e, image.url)}
					>
						<img
							src={image.url}
							alt="投稿画像 {image.index + 1}"
							class="post-image-natural"
							loading="lazy"
							{@attach measureRatio(image.url)}
						>
					</button>
				{/each}
			</div>
		{/each}
	</div>
{:else if post.image_urls && post.image_urls.length > 0}
	<div class="post-images" class:post-images-single={post.image_urls.length === 1}>
		{#each post.image_urls as url, i}
			<button
				type="button"
				class="post-image-link"
				aria-label="画像 {i + 1} を拡大"
				onclick={(e) => openLightbox(e, url)}
			>
				<img src={url} alt="投稿画像 {i + 1}" class="post-image" loading="lazy" width="480" height="270">
			</button>
		{/each}
	</div>
{/if}

<style>
.post-images-natural {
	display: flex;
	flex-direction: column;
	gap: 4px;
	margin-top: 10px;
}
/* 横に並ぶ画像は幅を縦横比で分けるので、同じ高さになり、切れず余白も出ない。
   行の高さは画面の 7 割までで、止めた分は行の幅が縮む */
.post-image-row {
	display: flex;
	align-items: flex-start;
	gap: 4px;
	max-width: calc(70vh * var(--row-ratio) + 4px * var(--row-gaps));
}
.post-image-natural-link {
	display: block;
	flex-shrink: 1;
	flex-basis: 0;
	min-width: 0;
	padding: 0;
	border: none;
	border-radius: var(--radius-sm);
	overflow: hidden;
	background: var(--color-border);
	cursor: zoom-in;
}
.post-image-natural {
	display: block;
	width: 100%;
	height: 100%;
	object-fit: cover;
	transition: opacity 0.15s;
}
.post-image-natural:hover {
	opacity: 0.9;
}
.collection-share-gone {
	display: flex;
	align-items: center;
	gap: 6px;
	margin: 8px 0 0;
	padding: 10px 12px;
	border: 1px dashed var(--color-border);
	border-radius: var(--radius-sm);
	color: var(--color-text-muted);
	font-size: 13px;
}
</style>
