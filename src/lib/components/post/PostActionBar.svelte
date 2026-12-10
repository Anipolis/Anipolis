<script lang="ts">
import ReactionUsersPopover from "#lib/components/ReactionUsersPopover.svelte";
import { enhance } from "$app/forms";
import LikeButton from "./LikeButton.svelte";
import type { PostController } from "./post-controller.svelte";

interface Props {
	controller: PostController;
	id?: string;
	/** 返信ボタンで、その場の入力欄を開け閉めする */
	onReply: () => void;
	replyOpen?: boolean;
	/** いいねをこの行に含める（タイムライン）。実況ルームは本文の右に出すので含めない */
	like?: boolean;
	/** 件数を押すと、いいね・リポストした人の一覧を出す */
	usersList?: boolean;
}

let { controller, id, onReply, replyOpen = false, like = false, usersList = false }: Props = $props();

const post = $derived(controller.post);
const repostLabel = $derived(controller.repostedByMe ? "リポストメニュー" : "リポスト");
const bookmarkLabel = $derived(controller.bookmarkedByMe ? "ブックマーク解除" : "ブックマーク");
</script>

<div class="post-footer" {id}>
	<div class="post-footer-item">
		<div class="reaction-action-group">
			<button
				type="button"
				class="post-action-btn post-reply-btn reaction-icon-hitbox"
				aria-label="返信"
				title="返信"
				aria-expanded={replyOpen}
				onclick={onReply}
			>
				<svg
					width="15"
					height="15"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
				</svg>
			</button>
			<span class="reaction-count-static">{controller.replyCount > 0 ? controller.replyCount : ""}</span>
		</div>
	</div>

	<div class="post-footer-item">
		<div class="post-repost-wrapper reaction-action-group">
			<button
				type="button"
				class="post-action-btn post-repost-btn reaction-icon-hitbox"
				class:active={controller.repostedByMe}
				disabled={!controller.isLoggedIn}
				aria-label={repostLabel}
				title={repostLabel}
				onclick={() => {
					if (controller.isLoggedIn) controller.repostMenuOpen = !controller.repostMenuOpen;
				}}
			>
				<svg
					width="15"
					height="15"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M17 1l4 4-4 4" />
					<path d="M3 11V9a4 4 0 0 1 4-4h14" />
					<path d="M7 23l-4-4 4-4" />
					<path d="M21 13v2a4 4 0 0 1-4 4H3" />
				</svg>
			</button>
			{#if controller.repostCount > 0 && !usersList}
				<span class="reaction-count-static">{controller.repostCount}</span>
			{:else if controller.repostCount > 0}
				<button
					type="button"
					class="reaction-count-button post-repost-count reaction-count-hitbox"
					aria-label="リポストしたユーザーを表示"
					aria-expanded={controller.openReactionType === "repost"}
					onclick={(event) => controller.openReactionPopover(event, "repost")}
				>
					{controller.repostCount}
				</button>
			{/if}

			{#if controller.repostMenuOpen}
				<button
					type="button"
					class="repost-backdrop modal-click-target"
					tabindex="-1"
					aria-label="リポストメニューを閉じる"
					onclick={(e) => {
						e.stopPropagation();
						controller.repostMenuOpen = false;
					}}
				></button>
				<div class="repost-dropdown">
					<form
						method="POST"
						action="?/repost"
						use:enhance={controller.handleRepost}
						bind:this={controller.repostForm}
					>
						<input type="hidden" name="post_id" value={post.id}>
						<button type="submit" class="repost-menu-item">
							<svg
								width="14"
								height="14"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="M17 1l4 4-4 4" />
								<path d="M3 11V9a4 4 0 0 1 4-4h14" />
								<path d="M7 23l-4-4 4-4" />
								<path d="M21 13v2a4 4 0 0 1-4 4H3" />
							</svg>
							{controller.repostedByMe ? "リポストを取り消す" : "リポスト"}
						</button>
					</form>
					<button
						type="button"
						class="repost-menu-item repost-menu-item-quote"
						onclick={() => {
							controller.repostMenuOpen = false;
							controller.quoteModalOpen = true;
						}}
					>
						<svg
							width="14"
							height="14"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
							<path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
						</svg>
						引用リポスト
					</button>
				</div>
			{/if}
			{#if controller.openReactionType === "repost"}
				<ReactionUsersPopover
					title="リポストしたユーザー"
					users={controller.reactionUsers}
					loading={controller.reactionUsersLoading}
					errorMessage={controller.reactionUsersError}
					onClose={() => controller.closeReactionPopover()}
				/>
			{/if}
		</div>
	</div>

	{#if like}
		<LikeButton {controller} {usersList} />
	{/if}

	<div class="post-footer-item">
		<form method="POST" action="?/bookmark" use:enhance={controller.handleBookmark}>
			<input type="hidden" name="post_id" value={post.id}>
			<button
				type="submit"
				class="post-action-btn post-bookmark-btn reaction-icon-hitbox"
				class:active={controller.bookmarkedByMe}
				disabled={!controller.isLoggedIn}
				aria-label={bookmarkLabel}
				title={bookmarkLabel}
			>
				<svg
					width="15"
					height="15"
					viewBox="0 0 24 24"
					fill={controller.bookmarkedByMe ? "currentColor" : "none"}
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
				</svg>
			</button>
		</form>
	</div>
</div>
