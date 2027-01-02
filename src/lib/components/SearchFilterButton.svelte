<script lang="ts">
import BottomSheet from "#lib/components/BottomSheet.svelte";
import ModalHeader from "#lib/components/ModalHeader.svelte";
import ToggleSwitch from "#lib/components/ToggleSwitch.svelte";
import { SEARCH_PERIOD_LABELS, SEARCH_PERIODS, type SearchFilters, searchFilterParams } from "#lib/search-tabs.ts";

/**
 * 全体検索のフィルター（期間・ネタバレ指定）。検索欄の横のボタンに入れる。PC の幅ではボタンのすぐ下に小さく開き、
 * スマホの幅（960px 以下）では画面の下からシートを出す（アニメの一覧のフィルターと同じ）。
 * 選ぶたびに結果へ反映し、開いたままにする
 */
interface Props {
	filters: SearchFilters;
	/** 効かないタブ（アニメ・アカウント）。検索欄の幅が変わらないように、隠さず押せなくする */
	disabled: boolean;
	onchange: (change: Partial<SearchFilters>) => void;
}

let { filters, disabled, onchange }: Props = $props();

let open = $state<"popover" | "sheet" | null>(null);
let trigger = $state<HTMLButtonElement>();
const active = $derived(!disabled && Object.keys(searchFilterParams(filters)).length > 0);
// 印の色だけに頼らず、何が掛かっているかを名前でも伝える
const label = $derived.by(() => {
	if (disabled) return "フィルター（アニメとアカウントには使えません）";
	const applied = [
		...(filters.period === "all" ? [] : [SEARCH_PERIOD_LABELS[filters.period]]),
		...(filters.spoilers ? ["ネタバレも表示"] : []),
	];
	return applied.length > 0 ? `フィルター（${applied.join("・")}）` : "フィルター";
});

// 効かないタブへ移ったら閉じる（表示を消すだけだと、投稿のタブへ戻ったときに勝手に開く）
$effect(() => {
	if (disabled) open = null;
});

function shapeForWidth() {
	return window.matchMedia("(max-width: 960px)").matches ? "sheet" : "popover";
}

function toggle() {
	open = open ? null : shapeForWidth();
}

// 端末の回転などで幅が変わり、開いている形が合わなくなったら閉じる
function handleResize() {
	if (open && open !== shapeForWidth()) open = null;
}

// シートの Esc は BottomSheet（Modal）が受け持つ
function handleKeydown(event: KeyboardEvent) {
	if (open !== "popover" || event.key !== "Escape") return;
	open = null;
	trigger?.focus();
}
</script>

<svelte:window onkeydown={handleKeydown} onresize={handleResize} />

{#snippet fields()}
	<p id="search-filter-period" class="search-filter-heading">期間</p>
	<fieldset class="search-filter-periods" aria-labelledby="search-filter-period">
		{#each SEARCH_PERIODS as period (period)}
			<button
				type="button"
				class="search-filter-chip"
				aria-pressed={filters.period === period}
				onclick={() => filters.period !== period && onchange({ period })}
			>
				{SEARCH_PERIOD_LABELS[period]}
			</button>
		{/each}
	</fieldset>
	<div class="search-filter-row">
		<span>ネタバレ指定の投稿も出す</span>
		<ToggleSwitch
			name="spoilers"
			checked={filters.spoilers}
			label="ネタバレ指定の投稿も出す"
			onchange={() => onchange({ spoilers: !filters.spoilers })}
		/>
	</div>
{/snippet}

<div class="search-filter">
	<button
		bind:this={trigger}
		type="button"
		class="search-filter-trigger"
		class:search-filter-trigger--active={active}
		aria-label={label}
		title={label}
		aria-expanded={open !== null && !disabled}
		aria-controls="search-filter-panel"
		{disabled}
		onclick={toggle}
	>
		<span class="i-lucide-filter" aria-hidden="true"></span>
		{#if active}
			<span class="search-filter-dot" aria-hidden="true"></span>
		{/if}
	</button>

	{#if open === "popover" && !disabled}
		<button
			type="button"
			class="search-filter-backdrop"
			aria-label="フィルターを閉じる"
			tabindex="-1"
			onclick={() => (open = null)}
		></button>
		<div id="search-filter-panel" class="search-filter-panel">
			{@render fields()}
		</div>
	{:else if open === "sheet" && !disabled}
		<BottomSheet onclose={() => (open = null)} labelledby="search-filter-title">
			<ModalHeader id="search-filter-title" title="フィルター" onclose={() => (open = null)} />
			<div id="search-filter-panel" class="search-filter-sheet-body">{@render fields()}</div>
		</BottomSheet>
	{/if}
</div>

<style>
.search-filter {
	position: relative;
	flex-shrink: 0;
}

.search-filter-trigger {
	position: relative;
	display: grid;
	place-items: center;
	width: 44px;
	height: 44px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-control);
	background: var(--color-surface);
	color: var(--color-text);
	font-size: 17px;
	cursor: pointer;
	transition:
		background 0.15s,
		border-color 0.15s,
		color 0.15s;
}

.search-filter-trigger:hover:not(:disabled) {
	background: var(--color-surface-hover);
}

.search-filter-trigger--active {
	border-color: var(--color-accent);
	color: var(--color-accent);
}

.search-filter-trigger:disabled {
	color: var(--color-text-muted);
	opacity: 0.5;
	cursor: not-allowed;
}

.search-filter-dot {
	position: absolute;
	top: 7px;
	right: 7px;
	width: 7px;
	height: 7px;
	border-radius: 50%;
	corner-shape: round;
	background: var(--color-accent);
}

.search-filter-backdrop {
	position: fixed;
	inset: 0;
	z-index: 100;
	border: none;
	background: transparent;
	cursor: default;
}

.search-filter-panel {
	position: absolute;
	top: calc(100% + 6px);
	right: 0;
	z-index: 101;
	width: min(320px, calc(100vw - 32px));
	padding: 14px 16px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: var(--color-bg-card);
	box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
}

.search-filter-sheet-body {
	padding: 16px 16px 24px;
	overflow-y: auto;
}

.search-filter-heading {
	margin: 0 0 8px;
	font-size: var(--text-sm);
	font-weight: 700;
}

.search-filter-periods {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	/* fieldset がもともと持つ余白と枠を消す */
	min-width: 0;
	margin: 0;
	padding: 0;
	border: 0;
}

.search-filter-chip {
	height: 32px;
	padding: 0 12px;
	border: 1px solid var(--color-border);
	border-radius: 999px;
	corner-shape: round;
	background: transparent;
	color: var(--color-text-secondary);
	font: inherit;
	font-size: 13px;
	font-weight: 600;
	white-space: nowrap;
	cursor: pointer;
}

.search-filter-chip:hover {
	border-color: var(--color-border-hover);
	color: var(--color-text);
}

.search-filter-chip[aria-pressed="true"] {
	border-color: var(--color-accent);
	background: var(--color-accent);
	color: var(--color-on-accent);
}

.search-filter-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	margin-top: 14px;
	padding-top: 12px;
	border-top: 1px solid var(--color-border);
	font-size: 14px;
}

/* 指で押すボタンは 40px 以上 */
@media (pointer: coarse) {
	.search-filter-chip {
		height: 40px;
	}
}
</style>
