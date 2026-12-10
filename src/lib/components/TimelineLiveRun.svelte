<script lang="ts">
import { comparePostsAsc } from "#lib/room-live-sync.ts";
import type { Post } from "#lib/types.ts";
import { getPostRoomContext } from "#lib/utils/post-presentation.ts";
import PostRow from "./PostRow.svelte";

/**
 * タイムラインで、同じ人の同じルームへの実況が続いたまとまり（groupLiveRuns）。
 * 最初の 1 件（いちばん古い投稿）を普通の行で出し、続きはその場に開かずルームで読む
 * （「続きの実況 5 件」は、ルームを最初の投稿の位置で開くリンク。X の「このスレッドを表示」と同じ考え方）
 */
interface Props {
	posts: Post[];
	currentUserId?: string | null;
}
let { posts, currentUserId = null }: Props = $props();
// タイムラインの並び（新しい順）に関係なく、投稿時刻の古い順に並べる
const chronological = $derived([...posts].sort(comparePostsAsc));
const first = $derived(chronological[0] as Post);
const restCount = $derived(chronological.length - 1);
const room = $derived(getPostRoomContext(first));
</script>

<div class="live-run">
	<PostRow post={first} {currentUserId} joinNext />
	<div class="live-run-bar">
		{#if room}
			<a href={room.href} class="live-run-more" title={room.title}>
				<span>続きの実況 {restCount} 件</span>
				<span class="i-lucide-chevron-right" aria-hidden="true"></span>
			</a>
		{:else}
			<span class="live-run-more">続きの実況 {restCount} 件</span>
		{/if}
	</div>
</div>

<style>
.live-run-bar {
	display: flex;
	align-items: center;
	/* PostRow の本文の左端（余白 12px + アイコン 28px + 間隔 10px）にそろえる */
	padding: 2px 12px 8px 50px;
	border-bottom: 1px solid var(--color-border);
}
.live-run-more {
	display: inline-flex;
	align-items: center;
	gap: 2px;
	min-height: 28px;
	padding: 2px 8px;
	margin-left: -8px;
	border-radius: var(--radius-xs);
	color: var(--color-text-muted);
	font-size: 12px;
	font-weight: 700;
	text-decoration: none;
}
a.live-run-more:hover {
	background: var(--color-surface-hover);
	color: var(--color-accent);
}
.live-run-more [class^="i-lucide"] {
	width: 14px;
	height: 14px;
}
@media (max-width: 640px) {
	.live-run-bar {
		padding-left: 46px;
		padding-right: 10px;
	}
}
@media (max-width: 960px) {
	.live-run-more {
		min-height: 40px;
	}
}
</style>
