<script lang="ts">
import { untrack } from "svelte";
import PostRow from "#lib/components/PostRow.svelte";
import { mergeReplies, type RoomPostCursor } from "#lib/room-live-sync.ts";
import type { Post } from "#lib/types.ts";
import PostReplyNode from "./PostReplyNode.svelte";

/**
 * 投稿の行を開いたときに、その場に出す返信の一覧（古い順）。返信も同じ行（PostRow）で出すので、
 * いいね・削除・さらに返信がそのままできる。実況ルームは LiveRoomPostCard が 1 行ずつの軽い一覧を出す
 */
interface Props {
	postId: string;
	currentUserId: string | null;
	/** いまの返信数。0 なら取りに行かない */
	replyCount: number;
	/** サーバーから届いた返信数。開いたまま動いたら、一覧を取り直して合わせる */
	confirmedCount?: number;
	/** 自分が返信するたびに増える。増えたら最新の返信を取り足す */
	refreshKey: number;
}
let { postId, currentUserId, replyCount, confirmedCount, refreshKey }: Props = $props();

const PAGE_SIZE = 20;
/** 返信の API が 1 回で返す上限 */
const MAX_LIMIT = 100;
let replies = $state<Post[]>([]);
let loading = $state(false);
let loaded = $state(false);
let errorMessage = $state("");
let hasMore = $state(false);
let cursor: RoomPostCursor | null = null;
/** 自分が送って取り足した返信。取り直した範囲の外にあっても一覧に残す */
const sentIds = new Set<string>();
let reconcileRun = 0;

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
	// 途中の取り直しは捨てる（続きを足したあとの一覧を、古い結果で入れ替えない）
	reconcileRun += 1;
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
		for (const reply of body.replies ?? []) sentIds.add(reply.id);
		replies = mergeReplies(replies, body.replies ?? []);
		loaded = true;
	}
}

/**
 * 開いたまま返信数が動いたとき（返信の削除、ほかの人の返信）: 出している分を先頭から取り直して入れ替える。
 * 取り直せなかったときは今の一覧のまま（読み直しの失敗を、返信が消えたことにしない）
 */
async function reconcile() {
	const run = ++reconcileRun;
	const limit = Math.min(MAX_LIMIT, Math.max(PAGE_SIZE, replies.length));
	let body: ReplyResponse | null = null;
	try {
		const response = await fetch(
			`/api/posts/${encodeURIComponent(postId)}/replies?${new URLSearchParams({ mode: "all", limit: String(limit) })}`,
		);
		if (response.ok) body = (await response.json()) as ReplyResponse;
	} catch {
		// 今の一覧のまま
	}
	// 続きの読み込みや、次の取り直しが先に進んでいたら捨てる
	if (!body || run !== reconcileRun) return;
	const fresh = body.replies ?? [];
	const freshIds = new Set(fresh.map((reply) => reply.id));
	const moreExists = Boolean(body.hasMore);
	// 続きがまだあるなら、取り直した範囲の外にある自分の返信は残す（送った直後に消えて見えないように）
	const kept = moreExists ? replies.filter((reply) => sentIds.has(reply.id) && !freshIds.has(reply.id)) : [];
	replies = mergeReplies(fresh, kept);
	cursor = body.nextCursor ?? null;
	hasMore = moreExists;
}

// 開いたとき（この部品ができたとき）に、返信があれば最初のページを取る
$effect(() => {
	if (replyCount > 0 && !untrack(() => loaded || loading || errorMessage !== "")) void loadPage();
});

let seenConfirmedCount = untrack(() => confirmedCount);
$effect(() => {
	if (confirmedCount === seenConfirmedCount) return;
	seenConfirmedCount = confirmedCount;
	if (untrack(() => loaded)) void reconcile();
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
			<PostReplyNode><PostRow post={reply} {currentUserId} /></PostReplyNode>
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
