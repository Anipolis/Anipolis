<script lang="ts">
import { untrack } from "svelte";
import PostRow from "#lib/components/PostRow.svelte";
import { mergeReplies, type RoomPostCursor } from "#lib/room-live-sync.ts";
import type { Post } from "#lib/types.ts";

/**
 * 投稿の行を開いたときに、その場に出す返信の一覧（古い順）。返信も同じ行（PostRow）で出すので、
 * いいね・削除・さらに返信がそのままできる。実況ルームは LiveRoomPostCard が 1 行ずつの軽い一覧を出す
 */
interface Props {
	postId: string;
	currentUserId: string | null;
	/** いまの返信数。0 なら取りに行かない */
	replyCount: number;
	/** 自分が返信するたびに増える。増えたら最新の返信を取り足す */
	refreshKey: number;
}
let { postId, currentUserId, replyCount, refreshKey }: Props = $props();

const PAGE_SIZE = 20;
let replies = $state<Post[]>([]);
let loading = $state(false);
let loaded = $state(false);
let errorMessage = $state("");
let hasMore = $state(false);
let cursor: RoomPostCursor | null = null;

type ReplyResponse = { replies?: Post[]; nextCursor?: RoomPostCursor | null; hasMore?: boolean; message?: string };

async function request(params: URLSearchParams): Promise<ReplyResponse | null> {
	try {
		const response = await fetch(`/api/posts/${encodeURIComponent(postId)}/replies?${params}`);
		const body = (await response.json().catch(() => ({}))) as ReplyResponse;
		if (!response.ok) {
			errorMessage = body.message ?? "返信を読み込めませんでした";
			return null;
		}
		return body;
	} catch {
		errorMessage = "返信を読み込めませんでした";
		return null;
	}
}

/** 取得済みの境界から、続きを古い順に 1 ページ取る */
async function loadPage() {
	if (loading) return;
	loading = true;
	errorMessage = "";
	const params = new URLSearchParams({ mode: "all", limit: String(PAGE_SIZE) });
	if (cursor) {
		params.set("after_created_at", cursor.createdAt);
		params.set("after_id", cursor.id);
	}
	const body = await request(params);
	if (body) {
		replies = mergeReplies(replies, body.replies ?? []);
		cursor = body.nextCursor ?? cursor;
		hasMore = Boolean(body.hasMore);
		loaded = true;
	}
	loading = false;
}

/** 自分の返信を送った直後: いちばん新しい返信を取り足す（続きの境界は動かさない） */
async function loadNewest() {
	const body = await request(new URLSearchParams({ mode: "recent", limit: "1" }));
	if (body) {
		replies = mergeReplies(replies, body.replies ?? []);
		loaded = true;
	}
}

// 開いたとき（この部品ができたとき）に、返信があれば最初のページを取る
$effect(() => {
	if (replyCount > 0 && !untrack(() => loaded || loading || errorMessage !== "")) void loadPage();
});

let seenRefreshKey = untrack(() => refreshKey);
$effect(() => {
	if (refreshKey === seenRefreshKey) return;
	seenRefreshKey = refreshKey;
	void loadNewest();
});
</script>

{#if replies.length > 0 || loading || errorMessage || hasMore}
	<div class="post-replies">
		{#each replies as reply (reply.id)}
			<!-- 樹形図の枝: 親の幹から、この返信のアイコンへ曲がった線を引く -->
			<div class="post-reply-node"><PostRow post={reply} {currentUserId} /></div>
		{/each}
		{#if loading}
			<p class="post-replies-status" role="status">返信を読み込み中…</p>
		{:else if errorMessage}
			<p class="post-replies-status post-replies-error" role="alert">
				{errorMessage}
				<button type="button" class="post-replies-more" onclick={loadPage}>もう一度読み込む</button>
			</p>
		{:else if hasMore}
			<button type="button" class="post-replies-more" onclick={loadPage}>返信をさらに表示</button>
		{/if}
	</div>
{/if}

<style>
.post-replies {
	display: flex;
	flex-direction: column;
	margin-top: 6px;
}
/*
 * 樹形図の線。位置は親の行（PostRow）の変数から決める:
 * 幹は親のアイコンの中心（--post-thread-x）、枝は返信のアイコンの中心の高さ（上の余白 8px + 半分）で右へ曲がる
 */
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
.post-replies :global(.post-row) {
	border-bottom: 0;
}
.post-replies-status {
	margin: 0;
	padding: 6px 12px;
	color: var(--color-text-muted);
	font-size: 12px;
}
.post-replies-error {
	color: var(--color-danger);
}
.post-replies-more {
	align-self: flex-start;
	min-height: 32px;
	margin-left: 4px;
	padding: 4px 8px;
	border: 0;
	border-radius: var(--radius-xs);
	background: none;
	color: var(--color-text-muted);
	font-size: 12px;
	font-weight: 700;
	cursor: pointer;
}
.post-replies-more:hover {
	background: var(--color-surface-hover);
	color: var(--color-accent);
}
@media (max-width: 960px) {
	.post-replies-more {
		min-height: 40px;
	}
}
</style>
