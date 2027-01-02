<script lang="ts">
import { tick } from "svelte";
import { collectionKindPrefix } from "#lib/collections.ts";
import CollectionFormModal from "#lib/components/CollectionFormModal.svelte";
import CollectionPublishConfirm from "#lib/components/CollectionPublishConfirm.svelte";
import ShareMenu, { type ShareMenuExtraItem } from "#lib/components/ShareMenu.svelte";
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import type { CollectionSummary } from "#lib/server/queries.ts";
import { goto } from "$app/navigation";
import type { PageProps } from "./$types";

let { data }: PageProps = $props();

let creating = $state(false);
// 設定を開いているコレクション（題名・説明・公開はここで直す）
let editingId = $state<string | null>(null);
const editing = $derived(data.collections?.find((collection) => collection.id === editingId) ?? null);
// 非公開のまま共有を押して、公開にするか尋ねているコレクション
let publishingId = $state<string | null>(null);
// 行ごとの「…」のメニュー（公開にした直後に、続けて共有のメニューを開く）
const menus = $state<Record<string, ReturnType<typeof ShareMenu> | undefined>>({});
const ownerName = $derived(data.profile?.display_name || data.profile?.username || "");

/** 「…」の中身は詳細の画面とそろえる: 設定 → 投稿でシェア（公開のときだけ、193）→ リンクの共有 */
function menuItems(collection: { id: string; is_public: boolean }): ShareMenuExtraItem[] {
	const items: ShareMenuExtraItem[] = [
		{
			icon: "i-lucide-settings",
			label: "設定",
			onSelect: () => {
				editingId = collection.id;
			},
		},
	];
	if (collection.is_public) {
		items.push({
			icon: "i-lucide-repeat-2",
			label: "投稿でシェア",
			onSelect: () => goto(`/?share_collection=${collection.id}#compose`),
		});
	}
	return items;
}
</script>

<svelte:head><title>コレクション - Anipolis</title></svelte:head>

{#snippet collectionLink(collection: CollectionSummary, ownerName?: string)}
	<a href="/collections/{collection.id}" class="collection-item">
		<!-- 先頭の4作品のカバー（足りない分は空の枠） -->
		<span class="collection-item-covers" aria-hidden="true">
			{#each [0, 1, 2, 3] as slot (slot)}
				<span class="collection-item-cover">
					{#if collection.covers[slot]}
						<img
							src={coverThumbSrc(collection.covers[slot])}
							{@attach coverThumbFallback(collection.covers[slot])}
							alt=""
							loading="lazy"
						>
					{/if}
				</span>
			{/each}
		</span>
		<span class="collection-item-body">
			<span class="collection-item-title">
				{collection.title}
				{#if !collection.is_public}
					<span class="collection-item-private">
						<span class="i-lucide-lock-keyhole" aria-hidden="true"></span>
						非公開
					</span>
				{/if}
			</span>
			{#if collection.description}
				<span class="collection-item-description">{collection.description}</span>
			{/if}
			<span class="collection-item-meta"
				>{#if ownerName}
					{ownerName}・
				{/if}{collectionKindPrefix(collection.kind)}{collection.item_count}作品</span
			>
		</span>
	</a>
{/snippet}

<div class="page-container">
	<div class="feed-column feed-column--wide collections-page">
		<header class="collections-header">
			<h1>コレクション</h1>
			{#if data.collections && data.collections.length > 0}
				<button type="button" class="btn btn-secondary collections-new" onclick={() => (creating = true)}>
					<span class="i-lucide-plus" aria-hidden="true"></span>
					新しいコレクション
				</button>
			{/if}
		</header>

		{#if data.collections === null}
			<div class="empty-state">
				<p>コレクションを読み込めませんでした。ページを再読み込みしてください</p>
			</div>
		{:else if data.collections.length === 0}
			<!-- 初めて開いた人は、コレクションが何かをまだ知らない。作る前に、何ができるかを1行で伝える -->
			<p class="collections-empty-lead">好きな作品をまとめて、リスト・ランキング・ティア表にできます。</p>
			<button type="button" class="collections-empty-add" onclick={() => (creating = true)}>
				<span class="i-lucide-plus" aria-hidden="true"></span>
				コレクションを作る
			</button>
		{:else}
			<ul class="collections-list">
				{#each data.collections as collection (collection.id)}
					<li class="collection-row">
						{@render collectionLink(collection)}
						<div class="collection-menu">
							<!-- 非公開でも「共有」は出す（押したら、公開にするか尋ねる） -->
							<ShareMenu
								bind:this={menus[collection.id]}
								variant="more"
								bare
								menuLabel="「{collection.title}」のメニュー"
								url="/collections/{collection.id}"
								title="{collection.title}（{ownerName}のコレクション）"
								leadingItems={menuItems(collection)}
								onlocked={collection.is_public ? undefined : () => (publishingId = collection.id)}
							/>
						</div>
					</li>
				{/each}
			</ul>
		{/if}

		<!-- ほかの人のコレクションで、いいねしたもの（255）。1件も無い間は出さない -->
		{#if data.liked === null}
			<p class="collections-liked-error" role="alert">
				いいねしたコレクションを読み込めませんでした。ページを再読み込みしてください
			</p>
		{:else if data.liked.length > 0}
			<section aria-labelledby="liked-collections-title">
				<h2 id="liked-collections-title" class="collections-liked-title">いいねしたコレクション</h2>
				<ul class="collections-list">
					{#each data.liked as collection (collection.id)}
						<li class="collection-row">
							{@render collectionLink(
								collection,
								collection.owner.display_name || collection.owner.username,
							)}
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	</div>
</div>

{#if publishingId}
	{@const id = publishingId}
	<CollectionPublishConfirm
		action="/collections/{id}?/publishCollection"
		onclose={() => (publishingId = null)}
		onpublished={async () => {
			publishingId = null;
			// 公開になった一覧に描き直してから、続けてその行のメニューを開く
			await tick();
			menus[id]?.openMenu();
		}}
	/>
{/if}

{#if editing}
	<!-- 送り先はそのコレクションのページのアクション。削除するとこの一覧へ戻る -->
	<CollectionFormModal
		mode="edit"
		action="/collections/{editing.id}?/updateCollection"
		deleteAction="/collections/{editing.id}?/deleteCollection"
		initial={{
			title: editing.title,
			description: editing.description,
			is_public: editing.is_public,
			kind: editing.kind,
			tiers: editing.tiers,
		}}
		onclose={() => {
			editingId = null;
		}}
	/>
{/if}

{#if creating}
	<CollectionFormModal
		mode="create"
		action="?/create"
		onclose={() => {
			creating = false;
		}}
	/>
{/if}

<style>
.collections-page {
	padding: 0;
}
.collections-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	padding: 16px 16px 4px;
}
.collections-header h1 {
	margin: 0;
	font-size: 1.25rem;
	font-weight: 700;
}
.collections-new {
	font-size: 13px;
}
.collections-empty-lead {
	margin: 0 0 12px;
	color: var(--color-text-muted);
	font-size: 13px;
}
.collections-empty-add {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 6px;
	width: calc(100% - 32px);
	margin: 16px;
	padding: 20px;
	border: 1px dashed var(--color-border-hover);
	border-radius: var(--radius-sm);
	background: transparent;
	color: var(--color-text-muted);
	cursor: pointer;
	font: inherit;
	font-size: 14px;
}
.collections-empty-add:hover {
	background: var(--color-surface-hover);
	color: var(--color-text);
}
.collections-liked-title {
	margin: 0;
	padding: 20px 16px 0;
	font-size: 1rem;
	font-weight: 700;
}
.collections-liked-error {
	margin: 0;
	padding: 20px 16px;
	color: var(--color-text-muted);
	font-size: 14px;
}
.collections-list {
	display: flex;
	flex-direction: column;
	margin: 0;
	padding: 8px 0;
	list-style: none;
}
.collection-row {
	position: relative;
	display: flex;
	align-items: center;
}
.collection-row:hover {
	background: var(--color-surface-hover);
}
.collection-item {
	display: flex;
	flex: 1;
	align-items: center;
	gap: 14px;
	min-width: 0;
	padding: 12px 4px 12px 16px;
	color: var(--color-text);
	text-decoration: none;
}
.collection-menu {
	position: relative;
	flex-shrink: 0;
	margin-right: 8px;
}
.collection-item-covers {
	display: grid;
	flex-shrink: 0;
	grid-template-columns: repeat(2, 1fr);
	gap: 2px;
	width: 72px;
	overflow: hidden;
	border-radius: var(--radius-xs);
	background: var(--color-border);
}
.collection-item-cover {
	display: block;
	aspect-ratio: 400 / 566;
	background: var(--color-bg-card);
}
.collection-item-cover img {
	display: block;
	width: 100%;
	height: 100%;
	object-fit: cover;
}
.collection-item-body {
	display: flex;
	flex-direction: column;
	gap: 4px;
	min-width: 0;
}
.collection-item-title {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
	font-size: 15px;
	font-weight: 700;
	overflow-wrap: anywhere;
}
.collection-item-private {
	display: inline-flex;
	align-items: center;
	gap: 3px;
	color: var(--color-text-muted);
	font-size: 12px;
	font-weight: 600;
}
.collection-item-description {
	display: -webkit-box;
	overflow: hidden;
	color: var(--color-text-muted);
	font-size: 13px;
	line-height: 1.5;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	line-clamp: 2;
}
.collection-item-meta {
	color: var(--color-text-muted);
	font-size: 12px;
}
</style>
