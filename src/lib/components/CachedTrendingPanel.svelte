<script lang="ts">
import {
	loadTrending,
	peekTrending,
	type TrendingSnapshot,
	trendingCacheGeneration,
} from "#lib/trending-cache.svelte.ts";
import { page } from "$app/state";
import TrendingPanel from "./TrendingPanel.svelte";

/**
 * 右の列のトレンド。ページの load では取らず、trending-cache.svelte.ts に覚えた結果を使い回す
 * （ページを移動するたびにサーバーで集計し直さない）。
 */
const userId = $derived<string | null>(page.data.user?.id ?? null);

// 覚えている結果があれば最初の描画から出す（移動のたびにパネルが一瞬消えないように）。
// 期限切れでも同じユーザーのものなら、取り直すまでの間は前の並びを出しておく
let loaded = $state<TrendingSnapshot | null>(peekTrending(page.data.user?.id ?? null, { allowStale: true }));

// 別のユーザーの結果は出さない（アカウント切替の前に始めた取得が遅れて届いても使わない）
const snapshot = $derived(loaded?.userId === userId ? loaded : null);

$effect(() => {
	const id = userId;
	// キャッシュが捨てられたら（ブロックした等）取り直す
	trendingCacheGeneration();
	let active = true;
	loaded = peekTrending(id, { allowStale: true });
	void loadTrending(id).then((result) => {
		if (active && result) loaded = result;
	});
	return () => {
		active = false;
	};
});
</script>

<TrendingPanel trending={snapshot?.trending ?? []} animeTrending={snapshot?.animeTrending ?? []} />
