<script lang="ts">
import ReactionUsersPopover from "#lib/components/ReactionUsersPopover.svelte";
import { shareText, toAbsoluteUrl, xIntentUrl } from "#lib/seo.ts";
import { visibleBounds } from "#lib/utils/visible-bounds.ts";
import { enhance } from "$app/forms";
import { page } from "$app/state";
import type { PostController } from "./post-controller.svelte";
import { announceRoomMuted, requestRoomMute } from "./room-mute.ts";

/**
 * 投稿の「…」メニュー。使う回数の少ない操作（ブックマーク・共有・削除／通報）をまとめ、
 * 操作の行には返信・リポスト・いいねだけを残す。行を開く前と後で、操作の行の中身は変わらない
 */
interface Props {
	controller: PostController;
	/** 共有するアドレス（ルームの投稿はルームのその位置、普通の投稿は投稿 1 件のページ） */
	url: string;
	/** 共有文の題名（「◯◯の投稿」） */
	title: string;
	/** メニューを開く向き。名前の行（行の右上）に置くときは下、操作の行に置くときは上 */
	direction?: "up" | "down";
	/** ルームの投稿に「このルームをミュート」を出すか。ルームの中ではミュート中も投稿が見えるので、タイムラインの行だけ */
	canMuteRoom?: boolean;
}
let { controller, url, title, direction = "up", canMuteRoom = false }: Props = $props();

let open = $state(false);
let copied = $state(false);

const shareUrl = $derived(toAbsoluteUrl(url, page.url.origin));
const text = $derived(shareText(title));
const bookmarkLabel = $derived(controller.bookmarkedByMe ? "ブックマークを外す" : "ブックマーク");
// PC の Chrome / Edge にも navigator.share はあるが、OS の共有画面は使いにくいので、指で操作する端末だけ共有シートにする
const nativeShare = $derived(
	open &&
		typeof navigator.share === "function" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia("(pointer: coarse)").matches,
);

// 開く向きは direction が基本。その向きだと枠の外（スクロールする一覧の端・画面の端）にはみ出すときだけ、逆へ開く。
// 実況ルームの一覧はスクロールする枠なので、はみ出した分は上のタイトルの下に隠れてしまう（前面には出せない）
let flipped = $state(false);
const opensUp = $derived((direction === "up") !== flipped);
let rootEl = $state<HTMLElement | null>(null);

/** 開いた枠（メニューや一覧）がはみ出していたら、逆の向きへ開き直す */
function keepInView(panel: HTMLElement) {
	if (!rootEl) return;
	const bounds = visibleBounds(rootEl);
	const anchor = rootEl.getBoundingClientRect();
	const height = panel.getBoundingClientRect().height + 4;
	const fitsAbove = anchor.top - height >= bounds.top;
	const fitsBelow = anchor.bottom + height <= bounds.bottom;
	if (opensUp && !fitsAbove && fitsBelow) flipped = !flipped;
	else if (!opensUp && !fitsBelow && fitsAbove) flipped = !flipped;
}

function toggle() {
	if (open) close();
	else {
		flipped = false;
		open = true;
	}
}

function close() {
	open = false;
	copied = false;
	muteNote = "";
}

// 「このルームをミュート」は押したらすぐミュートする（確認は出さない。相手には伝わらず、設定のミュート設定で解除できる）。
// 結果を項目の文字で見せてから閉じ、ミュートできていたら画面に出ている同じルームの投稿を隠す
let muteNote = $state<"" | "sending" | "done" | "failed">("");
async function muteRoom() {
	const target = controller.roomMuteTarget;
	if (!target || muteNote) return;
	muteNote = "sending";
	const ok = await requestRoomMute(target);
	muteNote = ok ? "done" : "failed";
	setTimeout(() => {
		close();
		if (ok) announceRoomMuted(target);
	}, 900);
}

async function share() {
	close();
	try {
		await navigator.share({ title: text, url: shareUrl });
	} catch {
		// 共有シートを閉じただけなら何もしない
	}
}

async function copyLink() {
	try {
		await navigator.clipboard.writeText(shareUrl);
		copied = true;
		setTimeout(close, 1200);
	} catch {
		// クリップボードが使えない環境（http や権限なし）では、選んでコピーしてもらう
		window.prompt("このリンクをコピーしてください", shareUrl);
		close();
	}
}

function handleKeydown(event: KeyboardEvent) {
	if (open && event.key === "Escape") {
		// 行（PostRow）の Esc で会話まで閉じないよう、ここで止める
		event.stopImmediatePropagation();
		close();
	}
}
</script>

<svelte:window onkeydowncapture={handleKeydown} />

<div class="post-more" bind:this={rootEl}>
	<button
		type="button"
		class="post-more-btn"
		aria-label="その他の操作"
		title="その他の操作"
		aria-haspopup="menu"
		aria-expanded={open}
		onclick={toggle}
	>
		<span class="i-lucide-ellipsis" aria-hidden="true"></span>
	</button>
	{#if open}
		<button
			type="button"
			class="post-kebab-backdrop modal-click-target"
			tabindex="-1"
			aria-label="メニューを閉じる"
			onclick={close}
		></button>
		<div class="post-kebab-menu post-more-menu" class:post-more-menu--up={opensUp} role="menu" {@attach keepInView}>
			{#if controller.isLoggedIn}
				<!-- 送信の前にフォームを消すと送られないので、閉じるのは送信が始まってから -->
				<form
					method="POST"
					action="?/bookmark"
					use:enhance={controller.handleBookmark}
					onsubmit={() => setTimeout(close)}
				>
					<input type="hidden" name="post_id" value={controller.post.id}>
					<button type="submit" class="post-kebab-item" role="menuitem">
						<!-- 付けているあいだは、同じしおりの中を塗る（別の記号には替えない） -->
						<svg
							class="post-more-bookmark"
							viewBox="0 0 24 24"
							fill={controller.bookmarkedByMe ? "currentColor" : "none"}
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />
						</svg>
						{bookmarkLabel}
					</button>
				</form>
			{/if}
			{#if nativeShare}
				<button type="button" class="post-kebab-item" role="menuitem" onclick={share}>
					<span class="i-lucide-share-2" aria-hidden="true"></span>
					共有
				</button>
			{:else}
				<button type="button" class="post-kebab-item" role="menuitem" onclick={copyLink}>
					<span class={copied ? "i-lucide-check" : "i-lucide-link"} aria-hidden="true"></span>
					{copied ? "コピーしました" : "リンクをコピー"}
				</button>
				<a
					class="post-kebab-item"
					role="menuitem"
					href={xIntentUrl(text, shareUrl)}
					target="_blank"
					rel="noopener noreferrer"
					onclick={close}
				>
					<span class="i-lucide-forward" aria-hidden="true"></span>
					X でポスト
				</a>
			{/if}
			{#if controller.isOwn && controller.likeCount > 0}
				<!-- いいねした人の一覧は、投稿した本人だけが見られる -->
				<button
					type="button"
					class="post-kebab-item"
					role="menuitem"
					onclick={(event) => {
						close();
						void controller.openReactionPopover(event, "like");
					}}
				>
					<span class="i-lucide-heart" aria-hidden="true"></span>
					いいねした人
				</button>
			{/if}
			{#if controller.isOwn}
				<button
					type="button"
					class="post-kebab-item post-kebab-item--danger"
					role="menuitem"
					onclick={() => {
						close();
						controller.deleteModalOpen = true;
					}}
				>
					<span class="i-lucide-trash-2" aria-hidden="true"></span>
					削除
				</button>
			{:else if controller.isLoggedIn}
				{#if canMuteRoom && controller.roomMuteTarget}
					<button type="button" class="post-kebab-item" role="menuitem" onclick={muteRoom}>
						{#if muteNote === "done"}
							<span class="i-lucide-check" aria-hidden="true"></span>
							ミュートしました
						{:else if muteNote === "failed"}
							<span class="i-lucide-circle-alert" aria-hidden="true"></span>
							ミュートできませんでした
						{:else}
							<span class="i-lucide-volume-x" aria-hidden="true"></span>
							{controller.roomMuteTarget.kind === "event"
								? "このイベントをミュート"
								: "このルームをミュート"}
						{/if}
					</button>
				{/if}
				<button
					type="button"
					class="post-kebab-item"
					role="menuitem"
					onclick={() => {
						close();
						controller.reportModalOpen = true;
					}}
				>
					<span class="i-lucide-flag" aria-hidden="true"></span>
					通報
				</button>
			{/if}
		</div>
	{/if}
	{#if controller.openReactionType === "like"}
		<div class="post-more-likers" class:post-more-likers--up={opensUp}>
			<ReactionUsersPopover
				title="いいねした人"
				users={controller.reactionUsers}
				loading={controller.reactionUsersLoading}
				errorMessage={controller.reactionUsersError}
				onClose={() => controller.closeReactionPopover()}
			/>
		</div>
	{/if}
</div>

<style>
.post-more {
	position: relative;
	display: flex;
	margin-left: auto;
}
/* 返信・リポストと同じ、枠のない記号だけのボタン */
.post-more-btn {
	display: grid;
	place-items: center;
	width: 32px;
	height: 32px;
	padding: 0;
	border: 0;
	border-radius: var(--radius-sm);
	background: none;
	color: var(--color-text-muted);
	cursor: pointer;
}
.post-more-btn:hover,
.post-more-btn[aria-expanded="true"] {
	color: var(--color-accent);
	background: var(--accent-muted);
}
.post-more-btn [class^="i-lucide"] {
	width: 16px;
	height: 16px;
}
.post-more-menu {
	min-width: 180px;
}
/* いいねした人の一覧は、メニューと同じ場所（「…」の右端にそろえ、同じ向き）に開く */
.post-more-likers :global(.reaction-popover) {
	top: calc(100% + 4px);
	right: 0;
	bottom: auto;
	left: auto;
}
.post-more-likers--up :global(.reaction-popover) {
	top: auto;
	bottom: calc(100% + 4px);
}
.post-more-bookmark {
	flex-shrink: 0;
	width: 15px;
	height: 15px;
}
/* 操作の行に置くときは、行が一覧の下の端にあることが多いので上へ開く */
.post-more-menu--up {
	top: auto;
	bottom: calc(100% + 4px);
}
.post-more-menu :global(a.post-kebab-item) {
	text-decoration: none;
}
@media (max-width: 960px) {
	.post-more-btn {
		width: 40px;
		height: 40px;
	}
}
</style>
