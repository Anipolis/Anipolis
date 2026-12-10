<script lang="ts">
import Modal from "#lib/components/Modal.svelte";
import PostRow from "#lib/components/PostRow.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import type { Post, ReactionUser } from "#lib/types.ts";

/**
 * 「リポストした人」の画面。投稿を引用した投稿（引用）と、そのままリポストした人（リポスト）をタブで切り替える。
 * 引用が 1 件でもあれば引用から、無ければリポストから開く
 */
interface Props {
	postId: string;
	currentUserId: string | null;
	onclose: () => void;
}
let { postId, currentUserId, onclose }: Props = $props();

type Tab = "quotes" | "reposts";
let tab = $state<Tab>("quotes");
let loading = $state(true);
let quotes = $state<Post[]>([]);
let users = $state<ReactionUser[]>([]);
let quotesError = $state("");
let usersError = $state("");

async function load<T>(path: string, key: string, fallback: string): Promise<{ items: T[]; error: string }> {
	try {
		const response = await fetch(`/api/posts/${encodeURIComponent(postId)}/${path}`);
		const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
		if (!response.ok) return { items: [], error: typeof body["message"] === "string" ? body["message"] : fallback };
		return { items: (body[key] as T[] | undefined) ?? [], error: "" };
	} catch {
		return { items: [], error: fallback };
	}
}

$effect(() => {
	let cancelled = false;
	void Promise.all([
		load<Post>("quotes", "quotes", "引用を読み込めませんでした"),
		load<ReactionUser>("reactions?type=repost", "users", "一覧を取得できませんでした"),
	]).then(([quoteResult, userResult]) => {
		if (cancelled) return;
		// 一覧の中では、引用元（この投稿）のカードは繰り返さない
		quotes = quoteResult.items.map((quote) => ({ ...quote, quoted_post: null }));
		quotesError = quoteResult.error;
		users = userResult.items;
		usersError = userResult.error;
		if (quotes.length === 0 && !quotesError) tab = "reposts";
		loading = false;
	});
	return () => {
		cancelled = true;
	};
});
</script>

<Modal {onclose} labelledby="post-reposts-title">
	<div class="post-reposts-card">
		<header class="post-reposts-header">
			<strong id="post-reposts-title">リポストした人</strong>
			<button type="button" class="post-reposts-close" aria-label="閉じる" onclick={onclose}>
				<span class="i-lucide-x" aria-hidden="true"></span>
			</button>
		</header>
		<div class="post-reposts-tabs" role="tablist" aria-label="リポストの種類">
			<button
				type="button"
				role="tab"
				id="post-reposts-tab-quotes"
				aria-selected={tab === "quotes"}
				aria-controls="post-reposts-panel"
				onclick={() => (tab = "quotes")}
			>
				引用
			</button>
			<button
				type="button"
				role="tab"
				id="post-reposts-tab-reposts"
				aria-selected={tab === "reposts"}
				aria-controls="post-reposts-panel"
				onclick={() => (tab = "reposts")}
			>
				リポスト
			</button>
		</div>
		<div
			class="post-reposts-panel"
			id="post-reposts-panel"
			role="tabpanel"
			aria-labelledby="post-reposts-tab-{tab}"
		>
			{#if loading}
				<p class="post-reposts-status">読み込み中...</p>
			{:else if tab === "quotes"}
				{#if quotesError}
					<p class="post-reposts-status post-reposts-error">{quotesError}</p>
				{:else if quotes.length === 0}
					<p class="post-reposts-status">引用した投稿はまだありません</p>
				{:else}
					{#each quotes as quote (quote.id)}
						<PostRow post={quote} {currentUserId} />
					{/each}
				{/if}
			{:else if usersError}
				<p class="post-reposts-status post-reposts-error">{usersError}</p>
			{:else if users.length === 0}
				<p class="post-reposts-status">リポストした人はまだいません</p>
			{:else}
				{#each users as user (user.user_id)}
					<a href="/profile/{user.username}" class="reaction-user">
						<UserAvatar
							src={user.avatar_url}
							username={user.username}
							displayName={user.display_name}
							size="sm"
						/>
						<span class="reaction-user-names">
							<strong>{user.display_name || user.username}</strong>
							<span>@{user.username}</span>
						</span>
					</a>
				{/each}
			{/if}
		</div>
	</div>
</Modal>

<style>
.post-reposts-card {
	display: flex;
	flex-direction: column;
	width: 100%;
	max-width: 560px;
	max-height: min(640px, 80vh);
	overflow: hidden;
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: var(--color-bg-card);
	box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
	/* 行（article）の中に置かれるので、行の指の形のカーソルを引き継がない */
	cursor: auto;
}
.post-reposts-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 8px 8px 8px 16px;
	color: var(--color-text);
	font-size: 15px;
}
.post-reposts-close {
	display: grid;
	place-items: center;
	width: 40px;
	height: 40px;
	border: 0;
	border-radius: var(--radius-sm);
	background: none;
	color: var(--color-text-muted);
	cursor: pointer;
}
.post-reposts-close:hover {
	background: var(--color-surface-hover);
	color: var(--color-text);
}
/* 同じ画面の中で一覧を切り替えるタブ: 選択中は本文の色と青い下線 */
.post-reposts-tabs {
	display: flex;
	border-bottom: 1px solid var(--color-border);
}
.post-reposts-tabs [role="tab"] {
	flex: 1;
	min-height: 40px;
	margin-bottom: -1px;
	border: 0;
	border-bottom: 2px solid transparent;
	background: none;
	color: var(--color-text-muted);
	font: inherit;
	font-size: 13px;
	font-weight: 700;
	cursor: pointer;
}
.post-reposts-tabs [role="tab"]:hover {
	color: var(--color-text);
}
.post-reposts-tabs [role="tab"][aria-selected="true"] {
	border-bottom-color: var(--color-accent);
	color: var(--color-text);
}
.post-reposts-panel {
	min-height: 160px;
	overflow-y: auto;
}
.post-reposts-status {
	margin: 0;
	padding: 40px 16px;
	color: var(--color-text-muted);
	font-size: 13px;
	text-align: center;
}
.post-reposts-error {
	color: var(--color-danger, #f87171);
}
</style>
