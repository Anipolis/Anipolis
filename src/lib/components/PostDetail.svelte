<script lang="ts">
import type { Post } from "#lib/types.ts";
import { formatRelativeTime } from "#lib/utils/format.ts";
import { getPostDisplayContent, getPostRoomContext } from "#lib/utils/post-presentation.ts";
import PostActionBar from "./post/PostActionBar.svelte";
import PostCwGuard from "./post/PostCwGuard.svelte";
import PostEmbeds from "./post/PostEmbeds.svelte";
import PostOverlays from "./post/PostOverlays.svelte";
import PostText from "./post/PostText.svelte";
import { PostController } from "./post/post-controller.svelte";
import ReactionErrorNotice from "./ReactionErrorNotice.svelte";
import ShareMenu from "./ShareMenu.svelte";
import UserAvatar from "./UserAvatar.svelte";

interface Props {
	post: Post;
	currentUserId?: string | null;
}

let { post, currentUserId = null }: Props = $props();

const controller = new PostController(
	() => post,
	() => currentUserId,
);

const displayName = $derived(post.display_name || post.username);
const content = $derived(getPostDisplayContent(post));
const roomContext = $derived(getPostRoomContext(post));
const relativeTime = $derived(formatRelativeTime(post.created_at));

let menuOpen = $state(false);

function handleKeydown(event: KeyboardEvent) {
	if (event.key === "Escape") menuOpen = false;
}
</script>

<svelte:window onkeydown={handleKeydown} />

<article
	class="post-detail"
	class:post-detail--deleting={controller.deleting}
	class:post-detail--modal-open={controller.modalOpen}
>
	{#if roomContext}
		<a href={roomContext.href} class="post-detail-room">
			<span class="i-lucide-messages-square" aria-hidden="true"></span>
			<span>{roomContext.title}</span>
		</a>
	{/if}

	<header class="post-detail-head">
		<a href="/profile/{post.username}" class="post-avatar-link" aria-label={displayName}>
			<UserAvatar src={post.avatar_url} username={post.username} {displayName} size="md" />
		</a>
		<div class="post-meta">
			<a href="/profile/{post.username}" class="post-username" title={displayName}>{displayName}</a>
			<div class="post-display-name">@{post.username}</div>
		</div>
		<span class="post-time" title={post.created_at}>
			<time datetime={post.created_at}>{relativeTime}</time>
		</span>
		<!-- 共有（#271）。未ログインでも使えるよう、メニュー（ログイン中だけ）の外に置く -->
		<ShareMenu url="/posts/{post.id}" title="{displayName}の投稿" variant="quiet" />
		{#if controller.isLoggedIn}
			<div class="post-kebab-wrapper">
				<button
					type="button"
					class="post-kebab-btn"
					aria-label="メニュー"
					aria-haspopup="true"
					onclick={() => (menuOpen = !menuOpen)}
				>
					<span class="i-lucide-ellipsis-vertical" aria-hidden="true"></span>
				</button>
				{#if menuOpen}
					<button
						type="button"
						class="post-kebab-backdrop modal-click-target"
						tabindex="-1"
						aria-label="メニューを閉じる"
						onclick={() => (menuOpen = false)}
					></button>
					<div class="post-kebab-menu">
						{#if controller.isOwn}
							<button
								type="button"
								class="post-kebab-item post-kebab-item--danger"
								onclick={() => {
									menuOpen = false;
									controller.deleteModalOpen = true;
								}}
							>
								<span class="i-lucide-trash-2" aria-hidden="true"></span>
								削除
							</button>
						{:else}
							<button
								type="button"
								class="post-kebab-item"
								onclick={() => {
									menuOpen = false;
									controller.reportModalOpen = true;
								}}
							>
								<span class="i-lucide-flag" aria-hidden="true"></span>
								通報
							</button>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</header>

	<!-- CW 中は本文と画像・引用・トレード結果をまとめて隠す（#318） -->
	<PostCwGuard {post}>
		<PostText {content} />
		<PostEmbeds {controller} animeCard={!roomContext} />
	</PostCwGuard>
	<ReactionErrorNotice feedback={controller.reactionFeedback} />
	<PostActionBar {controller} id="post-actions-{post.id}" detail />
	<PostOverlays {controller} {content} />
</article>

<style>
.post-detail {
	position: relative;
	display: flex;
	flex-direction: column;
	gap: 10px;
	padding: 16px;
	border-bottom: 1px solid var(--color-border);
	border-left: 3px solid var(--color-border);
}
.post-detail--modal-open {
	z-index: 1100;
}
.post-detail--deleting {
	opacity: 0.5;
	pointer-events: none;
}

.post-detail-room {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	align-self: flex-start;
	max-width: 100%;
	margin-bottom: -2px;
	color: var(--color-text-muted);
	font-size: 12px;
	font-weight: 700;
	line-height: 1.2;
	text-decoration: none;
}
.post-detail-room:hover {
	color: var(--color-text-secondary);
	text-decoration: underline;
}
.post-detail-room span:last-child {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.post-detail-room [class^="i-lucide"] {
	flex-shrink: 0;
	width: 13px;
	height: 13px;
}

.post-detail-head {
	display: flex;
	align-items: center;
	gap: 10px;
}

@media (max-width: 480px) {
	.post-detail {
		padding: 10px 12px;
	}
}
@media (max-width: 375px) {
	.post-detail {
		padding: 8px 10px;
	}
}
</style>
