<script lang="ts">
import { onDestroy } from "svelte";

/**
 * コレクションのいいね（255）。ほかの人の公開のコレクションに、ログインした人だけが付けられる。
 * 見た目は隣の「共有」「取り込む」と同じ枠で、数は1件から出す。押した瞬間に変え、失敗したら戻す
 */
interface Props {
	collectionId: string;
	liked: boolean;
	/** いいねの数。読めなかったときは null（数を出さない） */
	count: number | null;
	onerror: (message: string) => void;
}

let { collectionId, liked, count, onerror }: Props = $props();

// 押したあとの値。ページを読み直したら、その値に置き換わる
let shown = $derived({ liked, count });
let saving = $state(false);
let popping = $state(false);

// 別のコレクションへ移ったあとに届いた応答は捨てる（呼び出し側がコレクションごとに作り直す）
let destroyed = false;
onDestroy(() => {
	destroyed = true;
});

async function toggle() {
	if (saving) return;
	const before = shown;
	const next = !before.liked;
	shown = { liked: next, count: before.count === null ? null : Math.max(0, before.count + (next ? 1 : -1)) };
	popping = next;
	onerror("");
	saving = true;
	const fallback = next ? "いいねできませんでした" : "いいねを外せませんでした";
	try {
		const response = await fetch(`/api/collections/${collectionId}/like`, { method: next ? "POST" : "DELETE" });
		const body = (await response.json().catch(() => null)) as {
			liked?: boolean;
			likeCount?: number | null;
			message?: string;
		} | null;
		if (destroyed) return;
		if (!response.ok) {
			shown = before;
			onerror(body?.message ?? fallback);
			return;
		}
		shown = { liked: body?.liked ?? next, count: body?.likeCount ?? shown.count };
	} catch {
		if (destroyed) return;
		shown = before;
		onerror(`${fallback}。通信状態を確かめてください`);
	} finally {
		saving = false;
	}
}
</script>

<button
	type="button"
	class="btn btn-secondary collection-like post-like-btn"
	class:active={shown.liked}
	class:popping
	aria-pressed={shown.liked}
	aria-label={`${shown.liked ? "いいねを取り消す" : "いいね"}${shown.count ? `（${shown.count}件）` : ""}`}
	title={shown.liked ? "いいねを取り消す" : "いいね"}
	onclick={() => void toggle()}
	onanimationend={() => (popping = false)}
>
	<svg
		width="18"
		height="18"
		viewBox="0 0 24 24"
		fill={shown.liked ? "currentColor" : "none"}
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path
			d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"
		/>
	</svg>
	{#if shown.count}
		<span class="collection-like-count">{shown.count}</span>
	{/if}
</button>

<style>
.collection-like {
	position: relative;
	gap: 6px;
	min-width: 44px;
	padding-inline: 12px;
}
/* 付けたあとは、投稿のいいねと同じ色 */
.collection-like.active {
	color: #f43f5e;
}
.collection-like-count {
	font-variant-numeric: tabular-nums;
}
</style>
