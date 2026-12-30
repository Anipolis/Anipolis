<script lang="ts">
import { type AnimePick, animePickMeta } from "#lib/anime-picker.ts";
import { MAX_COLLECTION_ITEMS } from "#lib/collections.ts";
import AnimeRow from "./AnimeRow.svelte";
import AnimeSearchSheet from "./AnimeSearchSheet.svelte";

/**
 * コレクションに作品を探して足す検索窓。結果は窓に重ねて出し、押すとすぐ足して閉じる。
 * ティア表は未分類の下に置いて上へ、ほかは見出しの歯車の横に置いて下へ開く。
 * 上に空きが足りないとき（未分類が少なくて検索窓が画面の上のほうにある PC など）は、下へ開く。
 * スマホ（640px 以下）では、検索窓の形をしたボタンにして、押すと全画面の作品選びを開く
 * （窓に重ねる形は、キーボードが出ると候補が2〜3件しか見えない）。足しても閉じず、続けて足せる。
 */
let {
	addedIds,
	full,
	direction,
	label,
	onpick,
}: {
	addedIds: Set<number>;
	full: boolean;
	direction: "up" | "down";
	label: string;
	onpick: (anime: AnimePick) => void;
} = $props();

let root = $state<HTMLDivElement>();
let field = $state<HTMLDivElement>();
let input = $state<HTMLInputElement>();
let query = $state("");
// 結果の重なりは、作品を選ぶか、検索窓の外を押すか、Esc で閉じる（打った言葉は残す）
let resultsOpen = $state(false);
// スマホの全画面の作品選び
let sheetOpen = $state(false);
let results = $state<AnimePick[]>([]);
let searching = $state(false);
let searchTimer: ReturnType<typeof setTimeout> | null = null;
let searchController: AbortController | null = null;

/** 結果の重なりの高さの上限（CSS の max-height と同じ）と、検索窓や画面の端とのすき間 */
const RESULTS_MAX_HEIGHT = 480;
const RESULTS_MIN_HEIGHT = 160;
const RESULTS_GAP = 6;
const SCREEN_MARGIN = 8;
// 結果を出す向きと高さ。開くたびに、検索窓の上下の空きを測って決める（画面の外へ出さない）
let placement = $state<{ side: "up" | "down"; maxHeight: number } | null>(null);
const side = $derived(placement?.side ?? direction);

function placeResults() {
	if (!field) return;
	const rect = field.getBoundingClientRect();
	// スマホでは上のヘッダーと下のナビが画面に固定で重なるので、その内側を空きとして数える
	const header = document.querySelector(".mobile-header")?.getBoundingClientRect();
	const bottomNav = document.querySelector(".mobile-bottom-nav")?.getBoundingClientRect();
	const top = header?.height ? header.bottom : 0;
	const bottom = bottomNav?.height ? bottomNav.top : window.innerHeight;
	const above = rect.top - top - RESULTS_GAP - SCREEN_MARGIN;
	const below = bottom - rect.bottom - RESULTS_GAP - SCREEN_MARGIN;
	const wanted = Math.min(RESULTS_MAX_HEIGHT, window.innerHeight * 0.6);
	// 上へ開く指定でも、入りきらず、下のほうが広ければ下へ（下へ開く見出しの検索は、向きを変えない）
	const next = direction === "up" && above < wanted && below > above ? "down" : direction;
	const room = next === "up" ? above : below;
	placement = { side: next, maxHeight: Math.max(RESULTS_MIN_HEIGHT, Math.min(wanted, room)) };
}

function openResults() {
	placeResults();
	resultsOpen = true;
}

function onInput() {
	openResults();
	if (searchTimer) clearTimeout(searchTimer);
	searchController?.abort();
	const q = query.trim();
	if (!q) {
		results = [];
		searching = false;
		return;
	}
	searching = true;
	searchTimer = setTimeout(async () => {
		const controller = new AbortController();
		searchController = controller;
		try {
			const res = await fetch(`/api/anime/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
			results = res.ok ? ((await res.json()) as AnimePick[]) : [];
		} catch {
			if (controller.signal.aborted) return;
			results = [];
		}
		searching = false;
	}, 250);
}

function clear() {
	query = "";
	onInput();
	input?.focus();
}

function pick(anime: AnimePick) {
	if (addedIds.has(anime.id) || full) return;
	onpick(anime);
	resultsOpen = false;
}

$effect(() => () => {
	if (searchTimer) clearTimeout(searchTimer);
	searchController?.abort();
});
</script>

<svelte:window
	onclick={(event) => {
		if (resultsOpen && root && !root.contains(event.target as Node | null)) resultsOpen = false;
	}}
	onkeydown={(event) => {
		if (event.key === "Escape") resultsOpen = false;
	}}
/>

<div bind:this={root} class="collection-search collection-search--{direction}">
	<button
		type="button"
		class="collection-search-trigger"
		aria-label={label}
		aria-haspopup="dialog"
		disabled={full}
		onclick={() => (sheetOpen = true)}
	>
		<span class="i-lucide-search" aria-hidden="true"></span>
		<span>{full ? `${MAX_COLLECTION_ITEMS}作品まで入れられます` : "作品を探して足す"}</span>
	</button>
	<div bind:this={field} class="collection-search-field">
		<span class="collection-search-icon i-lucide-search" aria-hidden="true"></span>
		<input
			type="search"
			class="collection-search-input"
			placeholder={full ? `${MAX_COLLECTION_ITEMS}作品まで入れられます` : "作品を探して足す"}
			aria-label={label}
			disabled={full}
			bind:this={input}
			bind:value={query}
			oninput={onInput}
			onfocus={openResults}
		>
		{#if query}
			<!-- 標準の×は小さくて押しにくいので、入力欄の右端の高さいっぱいを押せるようにする -->
			<button type="button" class="collection-search-clear" aria-label="検索の言葉を消す" onclick={clear}>
				<span class="i-lucide-x" aria-hidden="true"></span>
			</button>
		{/if}
	</div>
	{#if resultsOpen && query.trim()}
		<ul
			class="collection-search-results collection-search-results--{side}"
			style:max-height={placement ? `${placement.maxHeight}px` : null}
			aria-label="検索結果"
		>
			{#if searching && results.length === 0}
				<li class="collection-search-note">探しています...</li>
			{:else if results.length === 0}
				<li class="collection-search-note">見つかりませんでした</li>
			{/if}
			{#each results as anime (anime.id)}
				{@const added = addedIds.has(anime.id)}
				<li>
					<AnimeRow
						coverUrl={anime.cover_url}
						title={anime.title}
						meta={added ? "追加済み" : animePickMeta(anime)}
						disabled={added || full}
						onclick={() => pick(anime)}
					/>
				</li>
			{/each}
		</ul>
	{/if}
</div>

{#if sheetOpen}
	<AnimeSearchSheet
		title="作品を足す"
		inputLabel={label}
		hint="作品名を入れて探します。押すと、すぐ足されます"
		rowState={(anime: AnimePick) =>
			addedIds.has(anime.id) ? { meta: "追加済み", disabled: true } : full ? { disabled: true } : undefined}
		onpick={pick}
		onclose={() => (sheetOpen = false)}
	/>
{/if}

<style>
.collection-search {
	position: relative;
	flex-shrink: 0;
}
.collection-search-field {
	position: relative;
}
.collection-search-icon {
	position: absolute;
	top: 50%;
	left: 10px;
	color: var(--color-text-muted);
	font-size: 14px;
	transform: translateY(-50%);
}
.collection-search-input {
	width: 100%;
	padding: 8px 36px 8px 30px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-control);
	background: var(--color-bg);
	color: var(--color-text);
	font-size: 13px;
}
.collection-search-input::-webkit-search-cancel-button {
	display: none;
	appearance: none;
}
.collection-search-clear {
	position: absolute;
	top: 0;
	right: 0;
	bottom: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	width: 36px;
	padding: 0;
	border: none;
	border-radius: 0 var(--radius-control) var(--radius-control) 0;
	background: transparent;
	color: var(--color-text-muted);
	font-size: 16px;
	cursor: pointer;
}
.collection-search-clear:hover {
	color: var(--color-text);
}
.collection-search-results {
	position: absolute;
	right: 0;
	z-index: 20;
	display: flex;
	flex-direction: column;
	gap: 2px;
	width: min(420px, calc(100vw - 24px));
	max-height: min(480px, 60vh);
	margin: 0;
	padding: 6px;
	overflow-y: auto;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	background: var(--color-bg-card);
	list-style: none;
}
.collection-search-results--up {
	bottom: calc(100% + 6px);
	box-shadow: 0 -8px 24px rgb(0 0 0 / 0.24);
}
.collection-search-results--down {
	top: calc(100% + 6px);
	box-shadow: 0 8px 24px rgb(0 0 0 / 0.24);
}
.collection-search-note {
	padding: 10px 6px;
	color: var(--color-text-muted);
	font-size: 13px;
}
/* 検索窓の形をしたボタン。スマホでだけ出し、検索窓と重ねる結果は出さない */
.collection-search-trigger {
	display: none;
	align-items: center;
	gap: 8px;
	width: 100%;
	min-height: 44px;
	padding: 8px 12px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-control);
	background: var(--color-bg);
	color: var(--color-text-muted);
	font-size: 14px;
	text-align: left;
	cursor: pointer;
}
.collection-search-trigger:disabled {
	cursor: not-allowed;
	opacity: 0.6;
}
@media (max-width: 640px) {
	.collection-search-trigger {
		display: flex;
	}
	.collection-search-field,
	.collection-search-results {
		display: none;
	}
}
</style>
