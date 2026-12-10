<script lang="ts">
import type { Snippet } from "svelte";

/**
 * 返信の樹形図の枝 1 本。親の行（PostRow）の幹から、中に入れた返信のアイコンへ曲がった線を引く。
 * タイムラインの返信の一覧（PostReplies）と実況ルームの返信の一覧（LiveRoomPostCard）で同じ形にする。
 * 線の位置は親の行の変数（--post-thread-x・--post-row-indent・--post-row-pad-x）から決める
 */
let { children, class: className = "" }: { children: Snippet; class?: string } = $props();
</script>

<div class="post-reply-node {className}">{@render children()}</div>

<style>
/* 幹は親のアイコンの中心、枝は返信のアイコンの中心の高さ（上の余白 8px + 半分）で右へ曲がる */
.post-reply-node {
	--branch-left: calc(var(--post-thread-x) - var(--post-row-indent));
	position: relative;
}
.post-reply-node::before {
	content: "";
	position: absolute;
	top: 0;
	left: var(--branch-left);
	/* 返信のアイコンの手前 4px まで */
	width: calc(var(--post-row-pad-x) - var(--branch-left) - 4px);
	height: calc(8px + var(--post-row-avatar) / 2);
	border-left: var(--post-thread-line);
	border-bottom: var(--post-thread-line);
	border-bottom-left-radius: 10px; /* radius-allow: 樹形図の線（太さ 2px）の曲がり角 */
	pointer-events: none;
}
/* 続きがあるあいだは、幹を下まで通す（最後の返信は枝で終わる） */
.post-reply-node:not(:last-child)::after {
	content: "";
	position: absolute;
	top: 0;
	bottom: 0;
	left: var(--branch-left);
	border-left: var(--post-thread-line);
	pointer-events: none;
}
/* 返信どうしは線で区切らず、樹形図の線でつながりを見せる */
.post-reply-node > :global(.post-row) {
	border-bottom: 0;
}
</style>
