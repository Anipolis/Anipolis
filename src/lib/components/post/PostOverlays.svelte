<script lang="ts">
import AnimeExchangeResult from "#lib/components/AnimeExchangeResult.svelte";
import AnimeIcon from "#lib/components/AnimeIcon.svelte";
import Modal from "#lib/components/Modal.svelte";
import RoomMuteModal from "#lib/components/RoomMuteModal.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import { contentWarningLabel, hasContentWarning } from "#lib/content-warning.ts";
import { postImageFallback } from "#lib/post-image-fallback.ts";
import { enhance } from "$app/forms";
import PostRepostsModal from "./PostRepostsModal.svelte";
import type { PostController } from "./post-controller.svelte";
import { announceRoomMuted } from "./room-mute.ts";

interface Props {
	controller: PostController;
	/** Post text as displayed, shown in the quote preview. */
	content: string;
}

let { controller, content }: Props = $props();

const post = $derived(controller.post);
let deleteFormEl = $state<HTMLFormElement | null>(null);

// モーダル（<Modal>）の Esc は Modal が受けて、いちばん上のものだけを閉じる。
// ここではモーダルではないリアクションの一覧（ポップアップ）だけを Esc で閉じる
function handleKeydown(event: KeyboardEvent) {
	if (event.key === "Escape") controller.closeReactionPopover();
}

// <dialog> は DOM の上では投稿の行（article）の中にあるので、モーダルの中や背景のクリックが行の onclick
// （投稿を開く・操作を出す）まで届いてしまう。ここで止める。リンクだけは SvelteKit のルーターに届くよう通す
function stopRowClick(event: MouseEvent) {
	if ((event.target as Element | null)?.closest("a[href]")) return;
	event.stopPropagation();
}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if controller.isOwn}
	<form
		method="POST"
		action="?/deletePost"
		use:enhance={controller.handleDelete}
		bind:this={deleteFormEl}
		style="display: none;"
	>
		<input type="hidden" name="post_id" value={post.id}>
	</form>
{/if}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -- クリックを行へ伝えないためだけの入れ物（操作はしない） -->
<!-- biome-ignore lint/a11y/useKeyWithClickEvents: クリックを行へ伝えないためだけの入れ物 -->
<!-- biome-ignore lint/a11y/noStaticElementInteractions: クリックを行へ伝えないためだけの入れ物 -->
<div class="post-overlays" onclick={stopRowClick}>
	{#if controller.repostsModalOpen}
		<PostRepostsModal
			postId={post.id}
			currentUserId={controller.currentUserId}
			onclose={() => (controller.repostsModalOpen = false)}
		/>
	{/if}
	{#if controller.quoteModalOpen}
		<Modal
			onclose={() => controller.closeQuoteModal()}
			dismissible={!controller.quoteSubmitting}
			labelledby="quote-modal-title"
		>
			<div class="quote-modal-card">
				<div class="quote-modal-header">
					<span id="quote-modal-title" class="quote-modal-title">引用リポスト</span>
					<button
						type="button"
						class="quote-modal-close"
						aria-label="閉じる"
						onclick={() => controller.closeQuoteModal()}
					>
						✕
					</button>
				</div>
				<div class="quote-modal-body">
					<textarea
						class="quote-modal-textarea"
						placeholder="コメントを追加..."
						rows="3"
						bind:value={controller.quoteText}
						disabled={controller.quoteSubmitting}
					></textarea>
					<div class="quote-preview">
						<div class="quote-preview-header">
							<UserAvatar
								src={post.avatar_url}
								username={post.username}
								displayName={post.display_name}
								size="sm"
							/>
							<span class="quote-preview-name">{post.display_name || post.username}</span>
							<span class="quote-preview-at">@{post.username}</span>
						</div>
						{#if hasContentWarning(post)}
							<!-- 引用元の CW は作成画面のプレビューでも守る（展開済みでも本文は出さない） -->
							<p class="quote-preview-content quote-preview-cw">
								<span class="i-lucide-eye-off" aria-hidden="true"></span>
								{contentWarningLabel(post)}
							</p>
						{:else}
							{#if content.trim()}
								<p class="quote-preview-content">{content}</p>
							{/if}
							{#if post.anime_quote}
								<p class="quoted-post-anime">
									<AnimeIcon size={13} />
									<span class="quoted-post-anime-title">{post.anime_quote.title}</span>
								</p>
							{/if}
							{#if post.image_urls.length > 0}
								<!-- 引用元の画像も縮小して出し、押すと拡大して元の画像を見られる。画像だけの投稿でも何を引用するか分かるように -->
								<div class="quoted-post-images">
									{#each post.image_urls.slice(0, 4) as url, i}
										<button
											type="button"
											class="quote-preview-image-button"
											aria-label="引用元の画像 {i + 1} を拡大"
											onclick={() => (controller.lightboxUrl = url)}
										>
											<img
												src={url}
												alt="引用元の画像 {i + 1}"
												class="quoted-post-image"
												width="72"
												height="72"
												{@attach postImageFallback}
											>
										</button>
									{/each}
								</div>
							{/if}
						{/if}
					</div>
					{#if controller.quoteError}
						<p class="flash-error" role="alert" style="margin-top: 8px;">{controller.quoteError}</p>
					{/if}
				</div>
				<div class="quote-modal-footer">
					<button
						type="button"
						class="btn btn-primary"
						disabled={!controller.quoteText.trim() || controller.quoteSubmitting}
						onclick={() => controller.submitQuoteRepost()}
					>
						{controller.quoteSubmitting ? "投稿中…" : "リポスト"}
					</button>
				</div>
			</div>
		</Modal>
	{/if}

	{#if controller.exchangeModalOpen && post.exchange_share}
		<Modal onclose={() => (controller.exchangeModalOpen = false)} labelledby="exchange-result-modal-title">
			<div class="exchange-result-modal-card">
				<div class="exchange-result-modal-header">
					<span id="exchange-result-modal-title" class="exchange-result-modal-title">トレード結果</span>
					<button
						type="button"
						class="exchange-result-modal-close"
						aria-label="閉じる"
						onclick={() => (controller.exchangeModalOpen = false)}
					>
						✕
					</button>
				</div>
				<div class="exchange-result-modal-body">
					<AnimeExchangeResult
						offeredAnime={post.exchange_share.offered_anime}
						receivedAnime={post.exchange_share.received_anime}
						offeredComment={post.exchange_share.offered_comment}
						receivedComment={post.exchange_share.received_comment}
						offeredSubjectiveTags={post.exchange_share.offered_subjective_tags}
						receivedSubjectiveTags={post.exchange_share.received_subjective_tags}
						framed={false}
					/>
				</div>
				<div class="exchange-result-modal-footer">
					<a href="/exchange" class="exchange-result-modal-link">アニメトレードへ</a>
				</div>
			</div>
		</Modal>
	{/if}

	{#if controller.lightboxUrl}
		<!-- 画像の外（暗い背景）を押すと閉じる。閉じるボタンは画面の右上に固定 -->
		<Modal onclose={() => (controller.lightboxUrl = null)} label="画像拡大表示">
			<button type="button" class="lightbox-content" aria-label="拡大画像">
				<img src={controller.lightboxUrl} alt="拡大画像" class="lightbox-image" {@attach postImageFallback}>
			</button>
			<button
				type="button"
				class="lightbox-close"
				onclick={() => (controller.lightboxUrl = null)}
				aria-label="閉じる"
			>
				✕
			</button>
		</Modal>
	{/if}

	{#if controller.reportModalOpen}
		<Modal
			onclose={() => (controller.reportModalOpen = false)}
			dismissible={!controller.reportSubmitting}
			labelledby="report-modal-title"
		>
			<div class="report-modal-card">
				<div class="report-modal-header">
					<span id="report-modal-title" class="report-modal-title">投稿を通報</span>
					<button
						type="button"
						class="report-modal-close"
						aria-label="閉じる"
						onclick={() => (controller.reportModalOpen = false)}
					>
						✕
					</button>
				</div>
				<div class="report-modal-body">
					<label class="report-field">
						<span>理由</span>
						<select bind:value={controller.reportReason}>
							<option value="spam">スパム</option>
							<option value="harassment">嫌がらせ</option>
							<option value="sexual">性的コンテンツ</option>
							<option value="violence">暴力的コンテンツ</option>
							<option value="illegal">違法・危険行為</option>
							<option value="other">その他</option>
						</select>
					</label>
					<label class="report-field">
						<span>補足</span>
						<textarea rows="3" maxlength="500" bind:value={controller.reportDetails}></textarea>
					</label>
					{#if controller.reportMessage}
						<p class="report-message" role="status" aria-live="polite">{controller.reportMessage}</p>
					{/if}
				</div>
				<div class="report-modal-footer">
					<button
						type="button"
						class="btn btn-primary"
						disabled={controller.reportSubmitting}
						onclick={() => controller.submitReport()}
					>
						{controller.reportSubmitting ? "送信中..." : "送信"}
					</button>
				</div>
			</div>
		</Modal>
	{/if}

	{#if controller.roomMuteModalOpen && controller.roomMuteTarget}
		{@const target = controller.roomMuteTarget}
		<!-- ミュートが今効いているなら、画面に出ているそのルームの投稿を隠す -->
		<RoomMuteModal
			{target}
			onclose={() => (controller.roomMuteModalOpen = false)}
			onmuted={(active) => {
				if (active) announceRoomMuted(target);
			}}
		/>
	{/if}

	{#if controller.deleteModalOpen}
		<Modal
			onclose={() => (controller.deleteModalOpen = false)}
			dismissible={!controller.deleting}
			labelledby="delete-modal-title"
		>
			<div class="delete-modal-card">
				<div class="delete-modal-header">
					<span id="delete-modal-title" class="delete-modal-title">投稿を削除</span>
				</div>
				<div class="delete-modal-body">
					{#if controller.deleteError}
						<p class="flash-error" role="alert">{controller.deleteError}</p>
					{/if}
					<p>この投稿を削除しますか？この操作は取り消せません。</p>
				</div>
				<div class="delete-modal-footer">
					<button type="button" class="btn btn-ghost" onclick={() => (controller.deleteModalOpen = false)}>
						キャンセル
					</button>
					<button
						type="button"
						class="btn btn-danger"
						disabled={controller.deleting}
						onclick={() => deleteFormEl?.requestSubmit()}
					>
						削除する
					</button>
				</div>
			</div>
		</Modal>
	{/if}
</div>

<style>
.post-overlays {
	display: contents;
}

/* 画像の拡大表示は、Modal の背景より暗くし、どこを押しても閉じることをカーソルで示す */
:global(dialog.modal):has(> .lightbox-content) {
	cursor: zoom-out;
}

:global(dialog.modal):has(> .lightbox-content)::backdrop {
	background: rgb(0 0 0 / 85%);
	backdrop-filter: none;
}

.delete-modal-card,
.report-modal-card {
	width: min(360px, 100%);
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: var(--color-bg-card);
	box-shadow: 0 24px 70px rgba(0, 0, 0, 0.42);
}

.report-modal-card {
	width: min(420px, 100%);
}

.delete-modal-header {
	padding: 16px 16px 0;
}

.delete-modal-title,
.report-modal-title {
	font-size: 15px;
	font-weight: 800;
}

.delete-modal-body {
	padding: 12px 16px 16px;
	color: var(--color-text-secondary);
	font-size: 14px;
}

.delete-modal-body p {
	margin: 0;
}

.delete-modal-footer {
	display: flex;
	align-items: center;
	justify-content: flex-end;
	gap: 8px;
	padding: 12px 16px;
	border-top: 1px solid var(--color-border);
}

.report-modal-header,
.report-modal-footer {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	padding: 14px 16px;
	border-bottom: 1px solid var(--color-border);
}

.report-modal-footer {
	justify-content: flex-end;
	border-top: 1px solid var(--color-border);
	border-bottom: 0;
}

.report-modal-close {
	display: grid;
	place-items: center;
	width: 32px;
	height: 32px;
	border-radius: var(--radius-sm);
	color: var(--color-text-muted);
}

.report-modal-close:hover {
	background: var(--color-bg-hover);
	color: var(--color-text);
}

.report-modal-body {
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 16px;
}

.report-field {
	display: flex;
	flex-direction: column;
	gap: 6px;
	color: var(--color-text-muted);
	font-size: 13px;
	font-weight: 700;
}

.report-field select,
.report-field textarea {
	width: 100%;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	background: var(--color-bg);
	color: var(--color-text);
	padding: 9px 10px;
	font-weight: 400;
}

.report-field textarea {
	resize: vertical;
}

.report-message {
	margin: 0;
	color: var(--color-text-secondary);
	font-size: 13px;
}
</style>
