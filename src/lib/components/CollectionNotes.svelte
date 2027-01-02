<script lang="ts">
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";

/**
 * コレクションの作品に付けた「ひとこと」の一覧（254）。リストとティア表はカバーだけを並べるので、並びは変えずに下へまとめる
 * （ランキングは順位の行の中に出すので使わない）。ひとことのある作品だけを、コレクションの並び順で出す。
 * 持ち主の画面では onedit を渡し、押すと書き直せる。ほかの人の画面では作品ページへのリンクになる
 */
interface Props {
	items: { id: number; title: string; cover_url: string | null; note: string | null }[];
	onedit?: ((id: number) => void) | undefined;
}

let { items, onedit }: Props = $props();

const noted = $derived(items.filter((item) => item.note));
</script>

{#snippet body(item: Props["items"][number])}
	<span class="collection-note-cover">
		{#if item.cover_url}
			<img src={coverThumbSrc(item.cover_url)} {@attach coverThumbFallback(item.cover_url)} alt="" loading="lazy">
		{/if}
	</span>
	<span class="collection-note-text">
		<span class="collection-note-title">{item.title}</span>
		<span class="collection-note-body">{item.note}</span>
	</span>
{/snippet}

{#if noted.length > 0}
	<section
		class="collection-notes"
		class:collection-notes--own={onedit !== undefined}
		aria-labelledby="collection-notes-title"
	>
		<h2 id="collection-notes-title">ひとこと</h2>
		<ul>
			{#each noted as item (item.id)}
				<li>
					{#if onedit}
						<button
							type="button"
							class="collection-note"
							aria-label="「{item.title}」のひとことを編集: {item.note}"
							onclick={() => onedit(item.id)}
						>
							{@render body(item)}
						</button>
					{:else}
						<a href="/anime/{item.id}" class="collection-note">{@render body(item)}</a>
					{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
.collection-notes {
	padding: 8px 16px 16px;
}
.collection-notes h2 {
	margin: 0 0 4px;
	font-size: 15px;
	font-weight: 700;
}
.collection-notes ul {
	/* 行の内側の余白の分だけ外へ広げ、カバーの左端を見出しとそろえる */
	margin: 0 -8px;
	padding: 0;
	list-style: none;
}
.collection-note {
	display: flex;
	align-items: center;
	gap: 12px;
	width: 100%;
	padding: 8px;
	border: 0;
	border-radius: var(--radius-sm);
	background: transparent;
	color: var(--color-text);
	font: inherit;
	text-align: left;
	text-decoration: none;
	cursor: pointer;
}
.collection-note:hover {
	background: var(--color-surface-hover);
}
.collection-note-cover {
	flex-shrink: 0;
	width: 44px;
	aspect-ratio: 400 / 566;
	overflow: hidden;
	border-radius: var(--radius-xs);
	background: var(--color-border);
}
.collection-note-cover img {
	display: block;
	width: 100%;
	height: 100%;
	object-fit: cover;
}
.collection-note-text {
	display: flex;
	flex-direction: column;
	gap: 2px;
	min-width: 0;
}
.collection-note-title {
	overflow: hidden;
	color: var(--color-text-muted);
	font-size: 12px;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.collection-note-body {
	font-size: 14px;
	font-weight: 400;
	line-height: 1.6;
	overflow-wrap: anywhere;
}
/* 持ち主の編集面は、この幅では左右の余白を持たない（CollectionBoard の .board と同じ） */
@media (max-width: 960px) {
	.collection-notes--own {
		padding-inline: 0;
	}
}
</style>
