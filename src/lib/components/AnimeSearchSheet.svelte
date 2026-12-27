<script lang="ts" generics="T extends AnimeSearchItem">
import { onMount } from "svelte";
import { type AnimeSearchItem, animePickMeta } from "#lib/anime-picker.ts";
import AnimeRow from "./AnimeRow.svelte";
import Modal from "./Modal.svelte";
import ModalHeader from "./ModalHeader.svelte";

/**
 * スマホで作品を探して選ぶ、全画面の画面（コレクションに足す・アニメボトルで流す作品を選ぶ）。
 * 入力欄を一番上に固定し、その下からキーボードまでを全部候補にする。
 * 入力欄に小さな枠を重ねる形は、キーボードが出ると候補が2〜3件しか見えない（ux-guidelines「一覧から選ぶ画面」）。
 * 見た目は投稿画面の作品選び（.anime-search-modal）と同じ。全画面にするのは app.css の mobile-full-sheet で、640px より広い画面では中央のモーダルになる。
 * 選んでも閉じない。閉じるかどうかは呼ぶ側が onpick の中で決める（続けて足す画面は開いたまま）
 */
interface Props {
	title: string;
	/** 入力欄の読み上げ用の名前 */
	inputLabel: string;
	placeholder?: string;
	/** 何も打っていないときに出す案内 */
	hint?: string;
	/** 行ごとの添え書きと、選べるかどうか（「追加済み」など）。返さなければ「2018年・TV」を出す */
	rowState?: (anime: T) => { meta?: string; disabled?: boolean } | undefined;
	onpick: (anime: T) => void;
	onclose: () => void;
}

let { title, inputLabel, placeholder = "タイトルで検索", hint = "", rowState, onpick, onclose }: Props = $props();

const titleId = $props.id();
let input = $state<HTMLInputElement>();
let query = $state("");
let results = $state<T[]>([]);
let searching = $state(false);
let searchTimer: ReturnType<typeof setTimeout> | null = null;
let searchController: AbortController | null = null;

function onInput() {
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
			results = res.ok ? ((await res.json()) as T[]) : [];
		} catch {
			// 打ち直して取り消した分は、新しい検索に任せる
			if (controller.signal.aborted) return;
			results = [];
		}
		searching = false;
	}, 250);
}

// 探すための画面なので、開いたらすぐ打てるようにする（押した流れの中でフォーカスしないと、スマホはキーボードを出さない）
onMount(() => {
	input?.focus();
	return () => {
		if (searchTimer) clearTimeout(searchTimer);
		searchController?.abort();
	};
});
</script>

<Modal {onclose} labelledby={titleId}>
	<div class="anime-search-modal mobile-full-sheet">
		<ModalHeader id={titleId} {title} {onclose} />
		<input
			type="search"
			class="anime-search-input"
			enterkeyhint="search"
			{placeholder}
			aria-label={inputLabel}
			bind:this={input}
			bind:value={query}
			oninput={onInput}
		>
		<div class="anime-search-results" aria-live="polite" aria-busy={searching}>
			{#if !query.trim()}
				{#if hint}
					<p class="anime-search-empty">{hint}</p>
				{/if}
			{:else if searching && results.length === 0}
				<p class="anime-search-empty">検索中…</p>
			{:else if results.length === 0}
				<p class="anime-search-empty">見つかりませんでした</p>
			{:else}
				{#each results as anime (anime.id)}
					{@const state = rowState?.(anime)}
					<AnimeRow
						coverUrl={anime.cover_url}
						title={anime.title}
						meta={state?.meta ?? animePickMeta(anime)}
						disabled={state?.disabled ?? false}
						onclick={() => onpick(anime)}
					/>
				{/each}
			{/if}
		</div>
	</div>
</Modal>
