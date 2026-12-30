<script lang="ts">
import { enhance } from "#lib/enhance.ts";
import { visibleBounds } from "#lib/utils/visible-bounds.ts";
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
	/** 返信の記号と件数だけを出す（実況ルームの閉じた行で、返信が付いているとき） */
	replyOnly?: boolean;
}

let { controller, id, onReply, replyOpen = false, like = false, replyOnly = false }: Props = $props();

const post = $derived(controller.post);
const repostLabel = $derived(controller.repostedByMe ? "リポストメニュー" : "リポスト");

// リポストのメニューは上へ開く。上がスクロールする一覧の端や画面の端からはみ出すときだけ、下へ開く
// （実況ルームのいちばん上の行では、はみ出した分がタイトルの下に隠れる。「…」のメニューと同じ決まり）
let repostMenuBelow = $state(false);
function keepRepostMenuInView(panel: HTMLElement) {
	const anchor = panel.parentElement;
	if (!anchor) return;
	const bounds = visibleBounds(anchor);
	const rect = anchor.getBoundingClientRect();
	const height = panel.getBoundingClientRect().height + 6;
	repostMenuBelow = rect.top - height < bounds.top && rect.bottom + height <= bounds.bottom;
	return () => {
		repostMenuBelow = false;
	};
}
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

	<!-- 実況ルームの閉じた行（返信が付いているとき）は、返信だけを出す -->
	{#if !replyOnly}
		<div class="post-footer-item">
			<div class="post-repost-wrapper reaction-action-group">
				<button
					type="button"
					class="post-action-btn post-repost-btn reaction-icon-hitbox"
					class:active={controller.repostedByMe || controller.quotedByMe}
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
				<!-- 件数は押せない数字（いいねと同じ形）。リポストした人の一覧は、下のメニューの「リポストした人」から -->
				<span class="reaction-count-static">{controller.repostCount > 0 ? controller.repostCount : ""}</span>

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
					<div
						class="repost-dropdown"
						class:repost-dropdown--below={repostMenuBelow}
						{@attach keepRepostMenuInView}
					>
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
						<!-- リポストも引用も 0 件なら、開いても空なので出さない（「いいねした人」と同じ） -->
						{#if controller.repostCount > 0}
							<button
								type="button"
								class="repost-menu-item"
								onclick={() => {
									controller.repostMenuOpen = false;
									controller.repostsModalOpen = true;
								}}
							>
								<span class="i-lucide-users repost-menu-icon" aria-hidden="true"></span>
								リポストした人
							</button>
						{/if}
					</div>
				{/if}
			</div>
		</div>

		{#if like}
			<LikeButton {controller} />
		{/if}
	{/if}
</div>

<style>
.repost-menu-icon {
	flex-shrink: 0;
	width: 14px;
	height: 14px;
}
</style>
