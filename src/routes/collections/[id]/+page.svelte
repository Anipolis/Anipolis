<script lang="ts">
import { onDestroy, tick, untrack } from "svelte";
import type { AnimePick } from "#lib/anime-picker.ts";
import { collectionKindPrefix, collectionTierColor, MAX_COLLECTION_ITEMS, orderByTier } from "#lib/collections.ts";
import BackLink from "#lib/components/BackLink.svelte";
import CollectionBoard from "#lib/components/CollectionBoard.svelte";
import CollectionFormModal from "#lib/components/CollectionFormModal.svelte";
import CollectionLikeButton from "#lib/components/CollectionLikeButton.svelte";
import CollectionNotes from "#lib/components/CollectionNotes.svelte";
import CollectionPublishConfirm from "#lib/components/CollectionPublishConfirm.svelte";
import CollectionSearch from "#lib/components/CollectionSearch.svelte";
import SeoMeta from "#lib/components/SeoMeta.svelte";
import ShareMenu from "#lib/components/ShareMenu.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import { crawlerSafeImage } from "#lib/seo.ts";
import { beforeNavigate, goto, invalidateAll } from "$app/navigation";
import type { PageProps } from "./$types";

let { data }: PageProps = $props();

const collection = $derived(data.collection);
const ownerName = $derived(collection.owner.display_name || collection.owner.username);
const shareTitle = $derived(`${collection.title}（${ownerName}のコレクション）`);
// 共有のメニュー。自分の公開のコレクションは、アニポリスの投稿でもシェアできる（193）ので、リンクの共有の前に並べる
let shareMenu = $state<ReturnType<typeof ShareMenu>>();
const shareLeadingItems = $derived(
	collection.is_public
		? [
				{
					icon: "i-lucide-repeat-2",
					label: "投稿でシェア",
					onSelect: () => goto(`/?share_collection=${collection.id}#compose`),
				},
			]
		: [],
);
// 非公開のまま共有を押して、公開にするか尋ねているコレクション。
// このページは別のコレクションへ移っても作り直されないので、尋ねた相手を ID で覚えておく
// （確認を出したまま「戻る」で別のコレクションに移り、そちらを公開してしまわないように）
let publishAskingId = $state<string | null>(null);
const publishAsking = $derived(publishAskingId === collection.id);
const updatedLabel = $derived(
	new Date(collection.updated_at).toLocaleDateString("ja-JP", {
		year: "numeric",
		month: "long",
		day: "numeric",
		timeZone: "Asia/Tokyo",
	}),
);

// ---- いいね（255） ----
let likeError = $state("");

// ---- 取り込む（他の人のコレクションを自分のものとして写す。194） ----
let importing = $state(false);
let importError = $state("");
// ページを離れたら、待っている取り込みの返事は捨てる（遅れて返った成功で、移った先から引き戻さないように）
let importRun = 0;
// 同じページの部品のまま別のコレクションへ移ることもあるので、表示も戻す
beforeNavigate(() => {
	importRun += 1;
	importing = false;
	importError = "";
	likeError = "";
});
onDestroy(() => {
	importRun += 1;
});

async function importCollection() {
	// 確認は出さない（取り込んだものは非公開で始まり、いらなければ消せる）
	const run = ++importRun;
	importing = true;
	importError = "";
	try {
		const res = await fetch(`/api/collections/${collection.id}/copy`, { method: "POST" });
		const body = (await res.json().catch(() => null)) as { id?: string; message?: string } | null;
		if (run !== importRun) return;
		if (!res.ok || !body?.id) {
			importError = body?.message ?? "取り込みに失敗しました";
			return;
		}
		await goto(`/collections/${body.id}`);
	} catch {
		if (run === importRun) importError = "取り込みに失敗しました。通信状態を確かめてください";
	} finally {
		if (run === importRun) importing = false;
	}
}

// 持ち主だけの道具: 題名などを直す（歯車）。作品は編集面の検索から足す
let editingInfo = $state(false);

/** 保存先。操作した時点のコレクションに固定する（保存待ちのまま別のコレクションへ移っても、そちらへ送らない） */
type SaveTarget = { id: string; tiered: boolean };

function saveTarget(): SaveTarget {
	return { id: collection.id, tiered: collection.kind === "tier" };
}

async function putJson(collectionId: string, path: string, body: unknown, fallback: string, keepalive = false) {
	const response = await fetch(`/api/collections/${collectionId}/${path}`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
		keepalive,
	});
	const res = (await response.json().catch(() => ({}))) as { message?: string };
	if (!response.ok) throw new Error(res.message ?? fallback);
}

/** 並びとひとことを丸ごと保存する（段を送らないときは、DB が今の段を引き継ぐ。192） */
function putItems(to: SaveTarget, { ids, tiers, notes }: Snapshot, keepalive = false) {
	return putJson(
		to.id,
		"items",
		to.tiered ? { animeIds: ids, tiers, notes } : { animeIds: ids, notes },
		"コレクションの保存に失敗しました",
		keepalive,
	);
}

// ティア表以外は、見出しの検索で選んだ作品を編集面の最後に足す
let board = $state<ReturnType<typeof CollectionBoard>>();

function addFromSearch(anime: AnimePick) {
	board?.addItem(anime);
}

const isTier = $derived(collection.kind === "tier");
const reorderItems = $derived(
	collection.items.map((anime, index) => ({
		id: Number(anime.id),
		title: anime.title,
		cover_url: anime.cover_url,
		tier: collection.item_tiers[index] ?? null,
		note: collection.item_notes[index] ?? null,
	})),
);
/** ほかの人に見せる「ひとこと」の並び。ティア表は段の順 */
const noteItems = $derived(isTier ? orderByTier(reorderItems, collection.tiers.length) : reorderItems);
/** ティア表の表示: 段ごと（上から、最後が未分類）に、段の中は並び順のまま */
const tierRows = $derived.by(() => {
	if (!isTier) return [];
	const entries = orderByTier(
		collection.items.map((anime, index) => ({ anime, tier: collection.item_tiers[index] ?? null })),
		collection.tiers.length,
	);
	return [
		...collection.tiers.map((label, tier) => ({
			key: String(tier),
			label,
			color: collectionTierColor(tier) as string | null,
			animes: entries.filter((entry) => entry.tier === tier).map((entry) => entry.anime),
		})),
		{
			key: "none",
			label: "未分類",
			color: null,
			animes: entries.filter((entry) => entry.tier === null).map((entry) => entry.anime),
		},
	].filter((row) => row.key !== "none" || row.animes.length > 0);
});

// ---- 編集面（持ち主）: 動かすたびに自動で保存する ----

// 作り直すとき（＋で足した・元に戻した・保存に失敗した・種類や段をモーダルで変えた）に増やす
let boardVersion = $state(0);
// 編集面は、開いたときの並び・段から自分で持つ。段をその場で変えても作り直さない（付け替えた段が古い data で戻らないように）
const boardKey = $derived(`${collection.id}:${collection.kind}:${boardVersion}`);
type Snapshot = { ids: number[]; tiers: (number | null)[]; notes: (string | null)[] };
// 最後に知らされた並び（保存待ちを含む）と、元に戻す先
// 見出しの検索の「追加済み」にも使うので、変わったら画面に伝える
let latest = $state.raw<Snapshot | null>(null);
let undoTo = $state<Snapshot | null>(null);
// 続けて動かしている間（少し手を止めるまで）は、ひとまとまりの操作として元に戻す
let undoGroupTimer: ReturnType<typeof setTimeout> | null = null;
let itemsTimer: ReturnType<typeof setTimeout> | null = null;
let queued: (Snapshot & { to: SaveTarget }) | null = null;
let saveChain: Promise<void> = Promise.resolve();
let saving = $state(0);
let saveError = $state("");
// 保存して作り直すまで（元に戻す・＋で足す・設定のモーダルを開く/閉じる）は、編集面を触れなくする。
// その間に動かした分が、古い data での作り直しで消えて、表示と保存が食い違わないように
let boardBusy = $state(false);

async function whileBoardBusy(task: () => Promise<void>) {
	boardBusy = true;
	try {
		await task();
	} finally {
		boardBusy = false;
	}
}

function currentSnapshot(): Snapshot {
	return (
		latest ?? {
			ids: reorderItems.map((item) => item.id),
			tiers: reorderItems.map((item) => item.tier),
			notes: reorderItems.map((item) => item.note),
		}
	);
}

const liveIds = $derived(new Set(currentSnapshot().ids));

async function resetBoard() {
	latest = null;
	// 作り直す前の段番号で戻さないように、元に戻す先も捨てる（モーダルで段を変えたときなど）
	undoTo = null;
	await invalidateAll();
	boardVersion += 1;
}

// 保存に失敗したら増やす。失敗より前に積んだ保存は、失敗した状態を前提にしているので送らない
let saveGeneration = 0;

function enqueue(task: () => Promise<void>) {
	const generation = saveGeneration;
	saving += 1;
	saveChain = saveChain
		.then(() => (generation === saveGeneration ? task() : undefined))
		// 続けて動かしていなければ、件数や更新日を読み直す（編集面は作り直さない）
		.then(() => (queued || itemsTimer ? undefined : invalidateAll()))
		.catch(async (taskError: unknown) => {
			saveGeneration += 1;
			saveError = `${taskError instanceof Error ? taskError.message : "保存に失敗しました"}。保存できている状態に戻しました`;
			undoTo = null;
			queued = null;
			if (itemsTimer) clearTimeout(itemsTimer);
			itemsTimer = null;
			await whileBoardBusy(resetBoard);
		})
		.finally(() => {
			saving -= 1;
		});
	return saveChain;
}

/** 待っている並びの保存をすぐ送る */
function flushItems(keepalive = false) {
	if (itemsTimer) clearTimeout(itemsTimer);
	itemsTimer = null;
	const next = queued;
	queued = null;
	if (!next) return saveChain;
	return enqueue(() => putItems(next.to, next, keepalive));
}

function onBoardChange(ids: number[], tiers: (number | null)[], notes: (string | null)[]) {
	const previous = currentSnapshot();
	latest = { ids, tiers, notes };
	queued = { ...latest, to: saveTarget() };
	saveError = "";
	// 元に戻す先は、一続きの操作の前の並び（矢印キーで続けて動かしたときなど）
	if (!undoGroupTimer) undoTo = previous;
	else clearTimeout(undoGroupTimer);
	undoGroupTimer = setTimeout(() => (undoGroupTimer = null), 1500);
	if (itemsTimer) clearTimeout(itemsTimer);
	itemsTimer = setTimeout(() => void flushItems(), 500);
}

function onTiersChange(
	tiers: string[],
	origins: (number | null)[],
	animeIds: number[],
	animeTiers: (number | null)[],
	animeNotes: (string | null)[],
) {
	saveError = "";
	// 段の番号が変わるので、元に戻すのはやめる（作品の段は DB の関数が一緒に付け替える）
	undoTo = null;
	const to = saveTarget();
	void flushItems();
	void enqueue(() => putJson(to.id, "tiers", { tiers, origins }, "段の保存に失敗しました"));
	// 付け替えたあとの並びを、次の操作の元に戻す先にする（古い data の段番号へ戻さない）
	latest = { ids: animeIds, tiers: animeTiers, notes: animeNotes };
}

async function undo() {
	const target = undoTo;
	if (!target) return;
	const to = saveTarget();
	undoTo = null;
	if (undoGroupTimer) clearTimeout(undoGroupTimer);
	undoGroupTimer = null;
	queued = null;
	if (itemsTimer) clearTimeout(itemsTimer);
	itemsTimer = null;
	await whileBoardBusy(async () => {
		await enqueue(() => putItems(to, target));
		await resetBoard();
	});
}

// ページを離れる前に、待っている保存を送る
beforeNavigate(() => {
	void flushItems(true);
});

/** タブを閉じるときは、先の保存を待たずに最後の並びをすぐ送る（待つと送る前にページが終わる） */
function sendQueuedNow() {
	if (itemsTimer) clearTimeout(itemsTimer);
	itemsTimer = null;
	const next = queued;
	queued = null;
	if (next) void putItems(next.to, next, true).catch(() => {});
}

// 別のコレクションへ移ったら、編集の状態を持ち越さない（待っていた保存は beforeNavigate で元の保存先へ送り済み）
let editingFor = untrack(() => collection.id);
$effect.pre(() => {
	const id = collection.id;
	if (id === editingFor) return;
	editingFor = id;
	// 開いたままの設定・公開の確認も閉じる（前のコレクションの内容で、移った先を書き換えないように）
	editingInfo = false;
	publishAskingId = null;
	latest = null;
	undoTo = null;
	saveError = "";
	if (undoGroupTimer) clearTimeout(undoGroupTimer);
	undoGroupTimer = null;
});

/** 歯車: 段の保存と読み直しが終わってから開く（モーダルは開いたときの段を使うので、古い段で上書きしないように） */
function openEdit() {
	return whileBoardBusy(async () => {
		await flushItems();
		await saveChain;
		await invalidateAll();
		editingInfo = true;
	});
}

$effect(() => {
	const onPageHide = sendQueuedNow;
	window.addEventListener("pagehide", onPageHide);
	return () => {
		window.removeEventListener("pagehide", onPageHide);
		if (undoGroupTimer) clearTimeout(undoGroupTimer);
	};
});
</script>

{#snippet animeCard(anime: (typeof collection.items)[number], eager: boolean)}
	<a href="/anime/{anime.id}" class="collection-card">
		<span class="collection-card-cover" class:collection-card-cover--empty={!anime.cover_url}>
			{#if anime.cover_url}
				<img
					src={coverThumbSrc(anime.cover_url)}
					{@attach coverThumbFallback(anime.cover_url)}
					alt=""
					loading={eager ? "eager" : "lazy"}
				>
			{/if}
			<!-- 題名はカバーに重ね、指すかフォーカスしたときだけ出す（カバーが無い作品は真ん中に常に出す） -->
			<span class="collection-card-caption">{anime.title}</span>
		</span>
	</a>
{/snippet}

<SeoMeta
	title="{collection.title}（{ownerName}のコレクション） - Anipolis"
	description={collection.description ?? `${ownerName}さんのコレクション・${collection.items.length}作品`}
	image={crawlerSafeImage(collection.items[0]?.cover_url)}
	imageAlt={collection.items[0]?.title ?? null}
	noindex={!collection.is_public}
/>

<div class="page-container">
	<div class="feed-column feed-column--wide collection-page">
		<header class="collection-header" class:collection-header--own={data.isOwn}>
			{#if data.isOwn}
				<BackLink fallbackHref="/collections" class="collection-back" />
			{/if}
			<a href={data.isOwn ? "/collections" : `/profile/${collection.owner.username}`} class="collection-owner">
				<UserAvatar src={collection.owner.avatar_url} username={ownerName} size="xs" />
				<span>{ownerName}のコレクション</span>
			</a>
			<div class="collection-title-row">
				<h1 class="collection-title">
					{collection.title}
					{#if !collection.is_public}
						{#if data.isOwn}
							<!-- マイリストの「非公開」と同じく、押すと公開の設定が開く -->
							<button
								type="button"
								class="collection-private-badge collection-private-badge--button"
								aria-label="非公開（設定を開く）"
								title="非公開（設定を開く）"
								onclick={openEdit}
							>
								<span class="i-lucide-lock-keyhole" aria-hidden="true"></span>
								非公開
							</button>
						{:else}
							<span class="collection-private-badge">
								<span class="i-lucide-lock-keyhole" aria-hidden="true"></span>
								非公開
							</span>
						{/if}
					{/if}
				</h1>
				{#if data.isOwn && !isTier}
					<!-- 道具の列の外に置く（スマホでは題名の下で幅いっぱいにし、道具は「戻る」の行へ上げる） -->
					<div class="collection-header-search">
						<CollectionSearch
							addedIds={liveIds}
							full={liveIds.size >= MAX_COLLECTION_ITEMS}
							direction="down"
							label="作品を探して足す"
							onpick={addFromSearch}
						/>
					</div>
				{/if}
				{#if data.isOwn}
					<div class="collection-tools">
						<span class="collection-save-state" aria-live="polite">{saving > 0 ? "保存中..." : ""}</span>
						<!-- 動かしたあとだけ出す。直前の操作（続けて動かした分はまとめて）を取り消す -->
						{#if undoTo}
							<button
								type="button"
								class="collection-tool"
								aria-label="元に戻す"
								title="元に戻す"
								onclick={undo}
							>
								<span class="i-lucide-undo-2" aria-hidden="true"></span>
							</button>
						{/if}
						<!-- 非公開でも共有の入口は出す（隠すと、共有できることに気づけない）。押したら、公開にするか尋ねる -->
						<ShareMenu
							bind:this={shareMenu}
							title={shareTitle}
							leadingItems={shareLeadingItems}
							onlocked={collection.is_public ? undefined : () => (publishAskingId = collection.id)}
						/>
						<button
							type="button"
							class="collection-tool"
							aria-label="コレクションの設定"
							title="設定"
							onclick={openEdit}
						>
							<span class="i-lucide-settings" aria-hidden="true"></span>
						</button>
					</div>
				{:else if data.user || collection.is_public}
					<div class="collection-tools">
						<!-- 付けているか読めなかったとき（null）は出さない。付いていないと見せると、取り消せない -->
						{#if data.user && collection.is_public && data.like.liked !== null}
							{#key collection.id}
								<CollectionLikeButton
									collectionId={collection.id}
									liked={data.like.liked}
									count={data.like.count}
									onerror={(message) => (likeError = message)}
								/>
							{/key}
						{/if}
						<!-- 共有（#271）。メニューは右端そろえで開くので、右上の道具の並びに置く -->
						{#if collection.is_public}
							<ShareMenu title={shareTitle} />
						{/if}
						<!-- 他の人のコレクションは、自分のコレクションとして取り込める（194） -->
						{#if data.user}
							<button
								type="button"
								class="btn btn-secondary collection-import"
								disabled={importing}
								onclick={importCollection}
							>
								<span class="i-lucide-copy-plus" aria-hidden="true"></span>
								{importing ? "取り込み中..." : "取り込む"}
							</button>
						{/if}
					</div>
				{/if}
			</div>
			{#if saveError}
				<p class="field-error-msg" role="alert">{saveError}</p>
			{/if}
			{#if importError}
				<p class="field-error-msg" role="alert">{importError}</p>
			{/if}
			{#if likeError}
				<p class="field-error-msg" role="alert">{likeError}</p>
			{/if}
			{#if collection.description}
				<p class="collection-description">{collection.description}</p>
			{/if}
			<p class="collection-meta">
				{collectionKindPrefix(collection.kind)}{collection.items
					.length}作品・{updatedLabel}更新{#if (data.isOwn || !data.user) && data.like.count}
					・いいね {data.like.count}件
				{/if}
			</p>
		</header>

		{#if data.isOwn}
			<div class="collection-board-wrap" class:collection-board-wrap--busy={boardBusy} inert={boardBusy}>
				{#key boardKey}
					<CollectionBoard
						bind:this={board}
						items={reorderItems}
						tiers={isTier ? collection.tiers : undefined}
						showRank={collection.kind === "ranking"}
						onchange={onBoardChange}
						ontierschange={onTiersChange}
					/>
				{/key}
			</div>
		{:else if collection.items.length === 0}
			<div class="empty-state">
				<p>まだ作品がありません</p>
			</div>
		{:else if isTier}
			<div class="collection-tiers">
				{#each tierRows as row (row.key)}
					<section class="collection-tier" aria-label={row.label}>
						<h2
							class="collection-tier-label"
							class:collection-tier-label--colored={row.color !== null}
							style:background-color={row.color}
						>
							{row.label}
						</h2>
						{#if row.animes.length > 0}
							<ol class="collection-tier-items">
								{#each row.animes as anime (anime.id)}
									<li>{@render animeCard(anime, true)}</li>
								{/each}
							</ol>
						{:else}
							<p class="collection-tier-empty">なし</p>
						{/if}
					</section>
				{/each}
			</div>
		{:else if collection.kind === "ranking"}
			<!-- ランキングは、順位・カバー・題名の横長の行を上から積む -->
			<ol class="collection-ranking">
				{#each collection.items as anime, index (anime.id)}
					<li>
						<a href="/anime/{anime.id}" class="collection-ranking-row">
							<span class="rank-cell rank-cell--{index + 1}" role="img" aria-label="{index + 1}位"
								>{index + 1}</span
							>
							<span class="collection-ranking-cover">
								{#if anime.cover_url}
									<img
										src={coverThumbSrc(anime.cover_url)}
										{@attach coverThumbFallback(anime.cover_url)}
										alt=""
										loading={index < 8 ? "eager" : "lazy"}
									>
								{/if}
							</span>
							<span class="collection-ranking-text">
								<span class="collection-ranking-title">{anime.title}</span>
								{#if collection.item_notes[index]}
									<span class="collection-ranking-note">{collection.item_notes[index]}</span>
								{/if}
							</span>
						</a>
					</li>
				{/each}
			</ol>
		{:else}
			<ol class="collection-grid">
				{#each collection.items as anime, index (anime.id)}
					<li>{@render animeCard(anime, index < 8)}</li>
				{/each}
			</ol>
		{/if}
		{#if !data.isOwn && collection.kind !== "ranking"}
			<CollectionNotes items={noteItems} />
		{/if}
	</div>
</div>

{#if publishAsking}
	<CollectionPublishConfirm
		action="/collections/{collection.id}?/publishCollection"
		onclose={() => (publishAskingId = null)}
		onpublished={async () => {
			publishAskingId = null;
			// 公開になった画面に描き直してから、続けて共有のメニューを開く
			await tick();
			shareMenu?.openMenu();
		}}
	/>
{/if}

{#if editingInfo}
	<CollectionFormModal
		mode="edit"
		action="?/updateCollection"
		deleteAction="?/deleteCollection"
		initial={{
			title: collection.title,
			description: collection.description,
			is_public: collection.is_public,
			kind: collection.kind,
			tiers: collection.tiers,
		}}
		onclose={async () => {
			editingInfo = false;
			// 種類や段をモーダルで変えたかもしれないので、待っている保存を送ってから編集面を作り直す
			await whileBoardBusy(async () => {
				await flushItems();
				await resetBoard();
			});
		}}
	/>
{/if}

<style>
.collection-board-wrap--busy {
	opacity: 0.6;
	transition: opacity 0.15s;
}
.collection-header-search {
	width: 240px;
}
/* スマホでは、共有・歯車などの道具を一番上の「戻る」の行の右へ上げ、検索は題名の下で幅いっぱいにする
   （題名の下の行は、作品を足す操作だけにする） */
@media (max-width: 640px) {
	.collection-header--own {
		position: relative;
		padding-top: 10px;
	}
	.collection-header--own :global(.collection-back) {
		min-height: 40px;
		margin-bottom: 0;
	}
	.collection-header--own .collection-tools {
		position: absolute;
		top: 10px;
		right: 16px;
	}
	.collection-title-row {
		flex-wrap: wrap;
	}
	/* ほかの人のコレクションは、いいね・共有・取り込むの3つが並ぶので、題名の下の段に置く（題名を細く押しつぶさない） */
	.collection-header:not(.collection-header--own) .collection-title {
		flex-basis: 100%;
	}
	.collection-header-search {
		flex: 1 1 100%;
		width: auto;
	}
}
.collection-import {
	gap: 6px;
}
.collection-save-state {
	color: var(--color-text-muted);
	font-size: 12px;
}
.collection-title-row {
	display: flex;
	align-items: flex-start;
	justify-content: space-between;
	gap: 12px;
}
.collection-tools {
	display: flex;
	flex-shrink: 0;
	align-items: center;
	gap: 8px;
}
.collection-tool {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 40px;
	height: 40px;
	border: 1px solid var(--color-border);
	border-radius: 999px;
	corner-shape: round;
	background: transparent;
	color: var(--color-text);
	cursor: pointer;
	font-size: 18px;
}
.collection-tool:hover:not(:disabled) {
	background: var(--color-surface-hover);
}
.collection-tool:disabled {
	cursor: not-allowed;
	opacity: 0.4;
}
.collection-page {
	padding-bottom: 32px;
}
.collection-header {
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding: 20px 16px 16px;
	border-bottom: 1px solid var(--color-border);
}
:global(.collection-back) {
	display: inline-flex;
	align-items: center;
	align-self: flex-start;
	gap: 4px;
	margin-bottom: 4px;
	color: var(--color-text-muted);
	font-size: 13px;
	text-decoration: none;
}
:global(.collection-back:hover) {
	color: var(--color-text);
}
.collection-owner {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	align-self: flex-start;
	color: var(--color-text-muted);
	font-size: 13px;
	text-decoration: none;
}
.collection-owner:hover {
	color: var(--color-text);
}
.collection-title {
	display: flex;
	/* 題名を伸ばして、検索と道具を右へ寄せる */
	flex: 1;
	flex-wrap: wrap;
	min-width: 0;
	align-items: center;
	gap: 8px;
	margin: 0;
	font-size: 22px;
	font-weight: 800;
	line-height: 1.35;
	overflow-wrap: anywhere;
}
.collection-private-badge {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 2px 8px;
	border: 1px solid var(--color-border-hover);
	border-radius: 999px;
	corner-shape: round;
	color: var(--color-text-muted);
	font-size: 12px;
	font-weight: 600;
}
/* 自分のコレクションでは、押すと設定が開く */
.collection-private-badge--button {
	position: relative;
	background: transparent;
	font-family: inherit;
	cursor: pointer;
}
/* 見た目は小さいまま、指で押せる高さ（40px）まで押せる範囲を上下に広げる */
.collection-private-badge--button::after {
	content: "";
	position: absolute;
	inset: -10px 0;
}
.collection-private-badge--button:hover {
	border-color: var(--color-text-muted);
	color: var(--color-text);
}
.collection-description {
	margin: 0;
	font-size: 14px;
	line-height: 1.7;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}
.collection-meta {
	margin: 0;
	color: var(--color-text-muted);
	font-size: 13px;
}
.collection-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
	gap: 12px;
	margin: 0;
	padding: 16px;
	list-style: none;
}
@media (max-width: 960px) {
	.collection-ranking-cover {
		width: 64px;
	}
}
@media (max-width: 480px) {
	.collection-grid {
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
	}
}
.collection-card {
	display: flex;
	flex-direction: column;
	gap: 6px;
	min-width: 0;
	color: var(--color-text);
	text-decoration: none;
}
.collection-card-cover {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: center;
	aspect-ratio: 400 / 566;
	overflow: hidden;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	background: var(--color-bg-card);
	transition: opacity 0.15s;
}
.collection-card-cover img {
	width: 100%;
	height: 100%;
	object-fit: cover;
}
/* カバーに重ねる題名。カバーが無い作品は常に出す */
.collection-card-caption {
	position: absolute;
	right: 0;
	bottom: 0;
	left: 0;
	display: -webkit-box;
	overflow: hidden;
	padding: 20px 6px 6px;
	background: linear-gradient(transparent, rgb(0 0 0 / 0.85) 40%);
	color: #fff;
	font-size: 12px;
	line-height: 1.4;
	opacity: 0;
	transition: opacity 0.15s;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 3;
	line-clamp: 3;
}
.collection-card:hover .collection-card-caption,
.collection-card:focus-visible .collection-card-caption,
.collection-card-cover--empty .collection-card-caption {
	opacity: 1;
}
/* カバーが無い作品は、題名をカードの真ん中に出す（下に寄せると長い題名が見切れる） */
.collection-card-cover--empty .collection-card-caption {
	top: 50%;
	bottom: auto;
	padding: 0 8px;
	transform: translateY(-50%);
	background: none;
	color: var(--color-text);
	font-weight: 600;
	text-align: center;
	-webkit-line-clamp: 6;
	line-clamp: 6;
}
.collection-card:focus-visible {
	outline: none;
}
.collection-card:focus-visible .collection-card-cover {
	outline: 2px solid var(--color-accent);
	outline-offset: 2px;
}
.collection-ranking {
	display: flex;
	flex-direction: column;
	gap: 6px;
	margin: 0;
	padding: 16px;
	list-style: none;
}
.collection-ranking-row {
	display: flex;
	align-items: center;
	overflow: hidden;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-xs);
	background: var(--color-bg-card);
	color: var(--color-text);
	text-decoration: none;
	transition: background 0.15s;
}
.collection-ranking-row:hover {
	background: var(--color-surface-hover);
}
.collection-ranking-cover {
	flex-shrink: 0;
	width: 80px;
	aspect-ratio: 400 / 566;
	background: var(--color-border);
}
.collection-ranking-cover img {
	display: block;
	width: 100%;
	height: 100%;
	object-fit: cover;
}
.collection-ranking-text {
	display: flex;
	flex-direction: column;
	gap: 4px;
	min-width: 0;
	padding: 8px 16px;
}
.collection-ranking-note {
	font-size: 13px;
	font-weight: 400;
	line-height: 1.5;
	overflow-wrap: anywhere;
}
.collection-ranking-title {
	display: -webkit-box;
	overflow: hidden;
	font-size: 15px;
	font-weight: 700;
	line-height: 1.4;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	line-clamp: 2;
}
.collection-tiers {
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding: 16px;
}
/* 段の中は、段の名前と作品を隙間なくくっつける（隙間は段と段の間だけ） */
.collection-tier {
	display: flex;
	overflow: hidden;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-xs);
}
.collection-tier-label {
	display: flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: center;
	width: 64px;
	margin: 0;
	padding: 4px;
	background: var(--color-surface-hover);
	font-size: 16px;
	font-weight: 800;
	overflow-wrap: anywhere;
	text-align: center;
}
.collection-tier-items {
	display: grid;
	flex: 1;
	grid-template-columns: repeat(auto-fill, 80px);
	gap: 0;
	margin: 0;
	padding: 0;
	list-style: none;
}
.collection-tier-items .collection-card-cover {
	border: none;
	border-radius: 0;
	box-shadow: inset 0 0 0 1px var(--color-border);
}
.collection-tier-items .collection-card:focus-visible .collection-card-cover {
	outline-offset: -2px;
}
.collection-tier-label--colored {
	color: #1a1a1a;
}
.collection-tier-empty {
	display: flex;
	align-items: center;
	margin: 0;
	padding: 12px;
	color: var(--color-text-muted);
	font-size: 13px;
}
</style>
