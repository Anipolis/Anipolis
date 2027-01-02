<script lang="ts">
import ToggleSwitch from "#lib/components/ToggleSwitch.svelte";
import { SEARCH_PERIOD_LABELS, SEARCH_PERIODS, type SearchFilters, searchFilterParams } from "#lib/search-tabs.ts";

/**
 * 全体検索のフィルター（期間・ネタバレ指定）。検索欄の横のボタンに入れ、押すとすぐ下に開く。
 * ボタンの見た目はアニメの一覧（スマホ）のフィルターと同じ。選ぶたびに結果へ反映し、開いたままにする
 */
interface Props {
	filters: SearchFilters;
	/** 効かないタブ（アニメ・アカウント）。検索欄の幅が変わらないように、隠さず押せなくする */
	disabled: boolean;
	onchange: (change: Partial<SearchFilters>) => void;
}

let { filters, disabled, onchange }: Props = $props();

let open = $state(false);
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

function handleKeydown(event: KeyboardEvent) {
	if (!open || event.key !== "Escape") return;
	open = false;
	trigger?.focus();
}
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="search-filter">
	<button
		bind:this={trigger}
		type="button"
		class="search-filter-trigger"
		class:search-filter-trigger--active={active}
		aria-label={label}
		title={label}
		aria-expanded={open && !disabled}
		aria-controls="search-filter-panel"
		{disabled}
		onclick={() => (open = !open)}
	>
		<span class="i-lucide-filter" aria-hidden="true"></span>
		{#if active}
			<span class="search-filter-dot" aria-hidden="true"></span>
		{/if}
	</button>

	{#if open && !disabled}
		<button
			type="button"
			class="search-filter-backdrop"
			aria-label="フィルターを閉じる"
			tabindex="-1"
			onclick={() => (open = false)}
		></button>
		<div id="search-filter-panel" class="search-filter-panel">
			<h2 id="search-filter-period" class="search-filter-heading">期間</h2>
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
		</div>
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
