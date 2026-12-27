<script lang="ts">
import { comparePostsAsc } from "#lib/room-live-sync.ts";
import type { Post } from "#lib/types.ts";
import { getPostRoomContext } from "#lib/utils/post-presentation.ts";
import PostRow from "./PostRow.svelte";

/**
 * タイムラインで、同じ人の同じルームへの実況が続いたまとまり（groupLiveRuns）。
 * 最初の 1 件（いちばん古い投稿）を普通の行で出し、続きはその場に開かずルームで読む。リンクは操作の行の右端に置く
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
	<PostRow post={first} {currentUserId}>
		{#snippet actionsEnd()}
			{#if room}
				<a href={room.href} class="post-row-end-link" title={room.title}>
					<span>続きの実況 {restCount} 件</span>
					<span class="i-lucide-chevron-right" aria-hidden="true"></span>
				</a>
			{:else}
				<span class="post-row-end-link">続きの実況 {restCount} 件</span>
			{/if}
		{/snippet}
	</PostRow>
</div>
