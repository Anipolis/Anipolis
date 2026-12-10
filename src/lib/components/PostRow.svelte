<script lang="ts">
import { type Snippet, untrack } from "svelte";
import type { Post } from "#lib/types.ts";
import {
	formatBroadcastRelativeTime,
	formatPostClock,
	formatPostDateTime,
	formatPostDay,
	formatRelativeTime,
} from "#lib/utils/format.ts";
import { getPostDisplayContent, getPostPermalink, getPostRoomContext } from "#lib/utils/post-presentation.ts";
import LikeButton from "./post/LikeButton.svelte";
import PostActionBar from "./post/PostActionBar.svelte";
import PostCwGuard from "./post/PostCwGuard.svelte";
import PostEmbeds from "./post/PostEmbeds.svelte";
import PostOverlays from "./post/PostOverlays.svelte";
import PostReplies from "./post/PostReplies.svelte";
import PostReplyForm from "./post/PostReplyForm.svelte";
import PostText from "./post/PostText.svelte";
import { PostController } from "./post/post-controller.svelte";
import ReactionErrorNotice from "./ReactionErrorNotice.svelte";
import ShareMenu from "./ShareMenu.svelte";
import UserAvatar from "./UserAvatar.svelte";

interface Props {
	post: Post;
	currentUserId?: string | null;
	/**
	 * 同じ人の連投を Discord のように 1 つにまとめる（話数ルームの時系列順だけ）。
	 * joinPrevious: 前の行の続き（アイコンと名前を出さない）。joinNext: 次の行が続き（境界線を出さない）
	 */
	joinPrevious?: boolean;
	joinNext?: boolean;
	/** Inside a live room, which already shows the room and anime context. */
	insideRoom?: boolean;
	broadcastStartAt?: string | null;
	/**
	 * 行を押すと、操作（返信・リポスト・ブックマーク・共有・削除／通報）と返信の一覧がその場に開く。
	 * onExpand を渡すと、返信の一覧は親が `children` で出す（実況ルームの軽い一覧）
	 */
	onExpand?: () => void;
	expanded?: boolean;
	children?: Snippet;
	/** 最初から開いておく（投稿 1 件のページ） */
	defaultOpen?: boolean;
	/** リンクで指した投稿として、左に線を引いて目立たせる（投稿 1 件のページ） */
	highlight?: boolean;
	/** この行から返信を送れたときに呼ぶ（親が返信の一覧を出しているとき、取り足すため） */
	onReplied?: () => void;
}

let {
	post,
	currentUserId = null,
	joinPrevious = false,
	joinNext = false,
	insideRoom = false,
	broadcastStartAt = null,
	onExpand,
	expanded = false,
	children,
	defaultOpen = false,
	highlight = false,
	onReplied,
}: Props = $props();

const controller = new PostController(
	() => post,
	() => currentUserId,
);

const displayName = $derived(post.display_name || post.username);
const content = $derived(getPostDisplayContent(post));
const roomContext = $derived(getPostRoomContext(post));
// 共有のリンク先。ルームの投稿はルームのその位置、普通の投稿は投稿 1 件のページ
const permalink = $derived(getPostPermalink(post));
// 投稿時刻: タイムラインは「3分前」のような相対時刻を名前の横に。実況画面（insideRoom）は時刻をアイコンの列（左端）に
// そろえて出し、名前の横には日付（今日・昨日・10/21）を出す
const headTime = $derived(insideRoom ? formatPostDay(post.created_at) : formatRelativeTime(post.created_at));
// アイコンの列（左端）の時刻は、実況ルームの行だけ
const showGutterTime = $derived(insideRoom);
const postDateTime = $derived(formatPostDateTime(post.created_at));
// まとまりの続きの行は、空のいいねを並べると圧迫感があるので、ホバー・フォーカス・操作中だけ出す。
// いいねが付いている・自分がいいねした投稿は常に出す
const quietLike = $derived(joinPrevious && controller.likeCount === 0 && !controller.likedByMe);
const broadcastRelativeTime = $derived(
	broadcastStartAt ? formatBroadcastRelativeTime(post.created_at, broadcastStartAt) : null,
);

let showActions = $state(untrack(() => defaultOpen));
const actionsOpen = $derived(showActions || expanded);
// タイムラインの行は、操作の行（返信・リポスト・いいね・ブックマーク）を閉じていても出す。
// 実況ルームの行は短い本文が続くので、開くまで本文といいねだけにする
const barVisible = $derived(!insideRoom || actionsOpen);
// 書きかけの返信。行を閉じても残るよう、入力欄ではなくここに持つ
let replyDraft = $state("");
// 返信ボタンで開いたときだけ、入力欄へ移す（行を押して開いたときは移さない。スマホでキーボードが出るため）
let replyFocusToken = $state(0);
$effect(() => {
	if (!actionsOpen) replyFocusToken = 0;
});
// 自分が返信を送るたびに増やし、返信の一覧に最新の返信を取り足させる
let replyRefreshKey = $state(0);

// 返信の一覧をこの行が出しているか（樹形図の幹の線を引く）
const showsThread = $derived(actionsOpen && controller.replyCount > 0);

function handleClick(e: MouseEvent) {
	const target = e.target as HTMLElement;
	if (target.closest("a, button, input, textarea, select, form")) return;
	// 返信の一覧の中の行を押したときは、その行だけが開く
	if (target.closest(".post-row") !== e.currentTarget) return;
	if (window.getSelection()?.toString()) return;
	if (onExpand) {
		onExpand();
		return;
	}
	toggleActions();
}

/** 返信ボタン: 閉じていれば開き、入力欄へ移す。開いていても閉じない */
function openForReply() {
	if (!actionsOpen) {
		if (onExpand) onExpand();
		else showActions = true;
	}
	replyFocusToken += 1;
}

function handleReplied() {
	controller.replyAdded += 1;
	replyRefreshKey += 1;
	onReplied?.();
}

function toggleActions() {
	showActions = !actionsOpen;
	if (expanded) onExpand?.();
}

function handleKeydown(event: KeyboardEvent) {
	// 返信を書いている途中の Esc では閉じない
	if (event.key === "Escape" && !(event.target instanceof HTMLTextAreaElement)) showActions = false;
}
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- biome-ignore lint/a11y/useKeyWithClickEvents: 行内のボタンで操作できるため、行全体のクリックは補助 -->
<article
	class="post-row"
	class:post-row--room={insideRoom}
	class:post-row--join-previous={joinPrevious}
	class:post-row--join-next={joinNext}
	class:post-row--quiet-like={quietLike}
	class:post-row--selected={actionsOpen}
	class:post-row--highlight={highlight}
	class:post-row--thread={showsThread}
	class:post-row--deleting={controller.deleting}
	class:post-row--modal-open={controller.modalOpen}
	onclick={handleClick}
>
	{#if onExpand}
		<button
			type="button"
			class="post-row-hitarea"
			aria-label="投稿の返信を表示"
			aria-expanded={expanded}
			onclick={onExpand}
		></button>
	{:else}
		<!-- 行を押すと、返信の入力欄と返信の一覧がその場に開く（「…」は置かない） -->
		<button
			type="button"
			class="post-row-hitarea"
			aria-label="投稿の返信を表示"
			aria-expanded={actionsOpen}
			aria-controls="post-actions-{post.id}"
			onclick={toggleActions}
		></button>
	{/if}

	{#if !joinPrevious}
		<div class="post-row-head">
			<a href="/profile/{post.username}" class="post-row-avatar" aria-label={displayName}>
				<UserAvatar src={post.avatar_url} username={post.username} {displayName} size="sm" />
			</a>
			<a href="/profile/{post.username}" class="post-row-name" title={displayName}>{displayName}</a>
			<!-- 時刻は押せない文字。投稿 1 件へのリンクは共有から取る -->
			<span class="post-row-time" title={postDateTime}><time datetime={post.created_at}>{headTime}</time></span>
			{#if !insideRoom && roomContext}
				<!-- どのルームへの投稿かは、名前の行に出す（本文の後ろには置かない） -->
				<a href={roomContext.href} class="post-row-room" title={roomContext.title}>
					<span class="i-lucide-messages-square" aria-hidden="true"></span>
					<span>{roomContext.title}</span>
				</a>
			{/if}
			{#if post.repost_context}
				<a href="/profile/{post.repost_context.username}" class="post-row-repost">
					<span class="i-lucide-repeat-2" aria-hidden="true"></span>
					<span>{post.repost_context.display_name || post.repost_context.username}がリポスト</span>
				</a>
			{/if}
		</div>
	{/if}

	<!-- 返信の一覧を出しているあいだ、アイコンの下から一覧まで幹の線を引く（.post-row--thread） -->
	<div class="post-row-upper">
		<div class="post-row-main">
			{#if showGutterTime}
				<!-- 実況画面と、まとまりの続きの行は、アイコンの列に時刻を出す -->
				<span class="post-row-gutter-time" title={postDateTime}
					><time datetime={post.created_at}>{formatPostClock(post.created_at)}</time></span
				>
			{/if}
			<div class="post-row-body">
				<!-- CW 中は本文と画像・引用・トレード結果をまとめて隠す（#318） -->
				<PostCwGuard {post}>
					<PostText {content} collapsible />
					<!-- 引用した作品は本文の下にカードで出す（ルームの投稿は名前の行のルームリンクだけ） -->
					<PostEmbeds {controller} animeCard={!insideRoom && !roomContext} />
				</PostCwGuard>
			</div>
			{#if insideRoom}
				<LikeButton {controller} usersList={actionsOpen} />
			{/if}
		</div>

		<!-- 操作行を閉じたままのいいねでも見えるよう、展開ブロックの外に置く -->
		{#if controller.reactionFeedback.message}
			<div class="post-row-indent"><ReactionErrorNotice feedback={controller.reactionFeedback} /></div>
		{/if}

		{#if barVisible}
			<!-- 操作（返信・リポスト・いいね・ブックマーク）。開いているあいだは、右端に共有と削除／通報が加わる -->
			<div class="post-row-indent post-row-actions">
				<PostActionBar
					{controller}
					id="post-actions-{post.id}"
					onReply={openForReply}
					replyOpen={actionsOpen}
					like={!insideRoom}
					usersList={actionsOpen}
				/>
				{#if actionsOpen}
					<div class="post-row-details">
						{#if broadcastRelativeTime}
							<span class="post-time">放送開始から {broadcastRelativeTime}</span>
						{/if}
						<!-- 共有（#271）と削除・通報は、左の返信・リポスト・ブックマークと同じ記号だけのボタンにする -->
						<ShareMenu url={permalink} title="{displayName}の投稿" variant="quiet" placement="above" />
						{#if controller.isOwn}
							<button
								type="button"
								class="post-row-tool post-row-tool--danger"
								aria-label="削除"
								title="削除"
								onclick={() => (controller.deleteModalOpen = true)}
							>
								<span class="i-lucide-trash-2" aria-hidden="true"></span>
							</button>
						{:else if controller.isLoggedIn}
							<button
								type="button"
								class="post-row-tool"
								aria-label="通報"
								title="通報"
								onclick={() => (controller.reportModalOpen = true)}
							>
								<span class="i-lucide-flag" aria-hidden="true"></span>
							</button>
						{/if}
					</div>
				{/if}
			</div>
		{/if}

		{#if actionsOpen}
			<div class="post-row-indent">
				<PostReplyForm
					{post}
					loggedIn={controller.isLoggedIn}
					bind:content={replyDraft}
					focusToken={replyFocusToken}
					onReplied={handleReplied}
				/>
			</div>
		{/if}
	</div>

	{#if expanded && children}
		<div class="post-row-indent">{@render children()}</div>
	{:else if actionsOpen && !onExpand}
		<div class="post-row-indent">
			<PostReplies
				postId={post.id}
				{currentUserId}
				replyCount={controller.replyCount}
				refreshKey={replyRefreshKey}
			/>
		</div>
	{/if}

	<PostOverlays {controller} {content} />
</article>

<style>
.post-row {
	--post-row-pad-x: 12px;
	--post-row-avatar: 28px;
	--post-row-gap: 10px;
	--post-row-indent: calc(var(--post-row-avatar) + var(--post-row-gap));
	position: relative;
	display: flex;
	flex-direction: column;
	min-height: 46px;
	padding: 8px var(--post-row-pad-x);
	border-bottom: 1px solid var(--color-border);
	cursor: pointer;
	transition: background 0.1s;
	-webkit-tap-highlight-color: transparent;
}
.post-row:hover,
.post-row--selected {
	background: var(--color-surface-hover);
}
/* 開いたまま出す行（投稿 1 件のページ）は、地の色を変えない */
.post-row--highlight {
	box-shadow: inset 3px 0 0 var(--color-accent);
}
.post-row--highlight.post-row--selected:not(:hover) {
	background: none;
}
.post-row--modal-open {
	z-index: 1100;
}
.post-row--deleting {
	opacity: 0.5;
	pointer-events: none;
}

/* The hit area covers the row for keyboard users; content sits above it. */
.post-row-hitarea {
	position: absolute;
	inset: 0;
	border: 0;
	background: transparent;
	cursor: pointer;
}
.post-row-hitarea:focus-visible {
	outline: 2px solid var(--color-accent);
	outline-offset: -3px;
}
.post-row > :not(.post-row-hitarea) {
	position: relative;
}

.post-row-head {
	display: flex;
	align-items: center;
	gap: var(--post-row-gap);
	height: var(--post-row-avatar);
}
.post-row-avatar {
	display: flex;
	flex-shrink: 0;
}
.post-row-avatar :global(.avatar) {
	width: var(--post-row-avatar);
	height: var(--post-row-avatar);
	font-size: 12px;
}
.post-row-name {
	flex: 0 1 auto;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	color: var(--color-text-muted);
	font-size: 12px;
	line-height: 18px;
	text-decoration: none;
}
.post-row-name:hover {
	color: var(--color-text-secondary);
	text-decoration: underline;
}
/*
 * タイムライン（フォローした人の投稿を読む場所）は、誰の投稿かを先に見せるため名前を本文の色・太字にする。
 * 実況ルーム（insideRoom）は本文が主役なので、名前は薄い小さな文字のまま（ux-guidelines）
 */
.post-row:not(.post-row--room) .post-row-name {
	color: var(--color-text);
	font-size: 13px;
	font-weight: 600;
}
.post-row:not(.post-row--room) .post-row-name:hover {
	color: var(--color-text);
}
.post-row-time {
	flex-shrink: 0;
	color: var(--color-text-muted);
	font-size: 12px;
	line-height: 18px;
	font-variant-numeric: tabular-nums;
	white-space: nowrap;
}
.post-row-time::before {
	content: "·";
	margin-right: 6px;
}
.post-row-gutter-time {
	position: absolute;
	top: 0;
	left: 0;
	width: var(--post-row-avatar);
	color: var(--color-text-muted);
	font-size: 10px;
	line-height: 24px;
	font-variant-numeric: tabular-nums;
	text-align: center;
	text-decoration: none;
	white-space: nowrap;
}
/* 連投の時刻はほとんど同じなので、知りたいときだけ（ホバー・フォーカス・操作中）出す。タッチでは行をタップすると出る */
.post-row:not(:hover):not(:focus-within):not(.post-row--selected) .post-row-gutter-time {
	visibility: hidden;
}

/*
 * 返信の樹形図: アイコンの中心の下から、返信の一覧まで幹の線を下ろす。
 * 枝（各返信のアイコンへの曲がった線）は PostReplies が引く。線の位置と太さは --post-thread-* でそろえる
 */
.post-row {
	--post-thread-x: calc(var(--post-row-avatar) / 2 - 1px);
	--post-thread-line: 2px solid var(--color-border-hover);
}
.post-row--thread > .post-row-upper::before {
	content: "";
	position: absolute;
	top: 4px;
	/* 返信の一覧の上の余白（6px）まで届かせる */
	bottom: -6px;
	left: var(--post-thread-x);
	border-left: var(--post-thread-line);
}
/* アイコンの列に時刻が出る行（実況ルーム、まとまりの続き）は、時刻（高さ 24px）の下から引く */
.post-row--room.post-row--thread > .post-row-upper::before,
.post-row--join-previous.post-row--thread > .post-row-upper::before {
	top: 24px;
}

/* Text and like share the second line; the like stays pinned to the right edge. */
.post-row-main {
	display: flex;
	align-items: flex-start;
	gap: 8px;
	padding-left: var(--post-row-indent);
}
.post-row-body {
	/* 一覧では画像の行を低めに止める（詳細は画面の 7 割まで） */
	--post-image-row-max-height: min(400px, 60vh);
	flex: 1;
	min-width: 0;
}
.post-row-body :global(.post-content) {
	margin: 0;
	font-size: 15px;
	line-height: 24px;
	overflow-wrap: anywhere;
}
.post-row-body :global(.post-images-natural) {
	margin: 6px 0;
}
/* Fixed width so a growing like count never squeezes the text column. */
.post-row-main :global(.post-footer-like) {
	flex-shrink: 0;
	justify-content: flex-end;
	width: 56px;
}
.post-row-main :global(.post-footer-like > :first-child) {
	margin: 0;
}
.post-row-main :global(.reaction-action-group) {
	gap: 0;
}
.post-row-main :global(.reaction-count-static) {
	min-width: 0;
	font-size: 11px;
	font-variant-numeric: tabular-nums;
}
/* 右端に 32px の列を取り、その中央に置く */
.post-row-main :global(.post-like-btn) {
	width: 26px;
	height: 26px;
	min-height: 0;
	margin: 0 4px 0 0;
	padding: 4.5px;
	justify-content: center;
}

.post-row-indent {
	padding-left: var(--post-row-indent);
}
.post-row-room,
.post-row-repost {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	flex: 0 100 auto;
	min-width: 0;
	color: var(--color-text-muted);
	font-size: 11px;
	font-weight: 700;
	line-height: 20px;
	text-decoration: none;
}
/* 幅が足りないときは、リポストの表示を先に縮め、次にルーム名、最後に名前を縮める */
.post-row-room {
	flex-shrink: 10;
	font-weight: 400;
}
.post-row-room:hover {
	color: var(--color-accent);
}
.post-row-repost:hover {
	color: var(--color-text-secondary);
	text-decoration: underline;
}
.post-row-room span:last-child,
.post-row-repost span:last-child {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.post-row-room [class^="i-lucide"],
.post-row-repost [class^="i-lucide"] {
	flex-shrink: 0;
	width: 13px;
	height: 13px;
}
.post-row-indent :global(.post-footer) {
	display: flex;
	gap: 20px;
	padding-top: 6px;
}
/* 操作の行の中のいいねは、返信・リポストと同じく記号の右に件数を出す（本文の右に出すときは件数が左） */
.post-row-indent :global(.post-footer .post-footer-like .reaction-action-group) {
	flex-direction: row-reverse;
}
.post-row-actions {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	column-gap: 12px;
}
.post-row-details {
	display: flex;
	align-items: center;
	gap: 8px;
	margin-left: auto;
	padding-top: 6px;
}
.post-row-details .post-time {
	font-size: 11px;
}
/* 削除・通報。共有（ShareMenu の quiet）と同じ大きさ */
.post-row-tool {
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
.post-row-tool:hover {
	color: var(--color-accent);
	background: var(--accent-muted);
}
/* 消す操作なので、ホバーで赤くする */
.post-row-tool--danger:hover {
	color: var(--color-danger);
	background: rgba(239, 68, 68, 0.1);
}
.post-row-tool [class^="i-lucide"] {
	width: 15px;
	height: 15px;
}

/* 連投のまとまり（Discord 風）: 続きの行はアイコンと名前を出さず、本文だけを前の行に寄せる */
.post-row--join-next {
	padding-bottom: 2px;
	border-bottom-color: transparent;
}
.post-row--join-previous {
	min-height: 0;
	padding-top: 2px;
}
/* 場所は残したまま隠す（本文の幅が変わらないように） */
.post-row--quiet-like:not(:hover):not(:focus-within):not(.post-row--selected)
	.post-row-main
	:global(.post-footer-like) {
	visibility: hidden;
}

/* Keep 40px touch targets without pushing the head and text lines apart. */
@media (max-width: 960px) {
	.post-row-tool {
		width: 40px;
		height: 40px;
	}
	.post-row-main :global(.post-like-btn) {
		height: 40px;
		margin-block: -6px;
	}
	.post-row-main :global(.post-like-btn) {
		margin-left: 0;
		width: 40px;
		margin-right: -4px;
		padding: 6.5px;
	}
}
@media (max-width: 640px) {
	.post-row {
		--post-row-pad-x: 10px;
		--post-row-gap: 8px;
	}
	.post-row-indent :global(.post-footer .post-action-btn) {
		min-width: 40px;
		min-height: 40px;
	}
}
</style>
