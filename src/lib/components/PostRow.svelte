<script lang="ts">
import { type Snippet, untrack } from "svelte";
import { minuteNow } from "#lib/minute-clock.svelte.ts";
import type { Post } from "#lib/types.ts";
import { formatPostDateTime, formatRelativeTime } from "#lib/utils/format.ts";
import { getPostDisplayContent, getPostPermalink, getPostRoomContext } from "#lib/utils/post-presentation.ts";
import LikeButton from "./post/LikeButton.svelte";
import PostActionBar from "./post/PostActionBar.svelte";
import PostCwGuard from "./post/PostCwGuard.svelte";
import PostEmbeds from "./post/PostEmbeds.svelte";
import PostMoreMenu from "./post/PostMoreMenu.svelte";
import PostOverlays from "./post/PostOverlays.svelte";
import PostReplies from "./post/PostReplies.svelte";
import PostReplyForm from "./post/PostReplyForm.svelte";
import PostText from "./post/PostText.svelte";
import { PostController } from "./post/post-controller.svelte";
import { isRoomMutedEventFor, ROOM_MUTED_EVENT } from "./post/room-mute.ts";
import ReactionErrorNotice from "./ReactionErrorNotice.svelte";
import UserAvatar from "./UserAvatar.svelte";

interface Props {
	post: Post;
	currentUserId?: string | null;
	/** Inside a live room, which already shows the room and anime context. */
	insideRoom?: boolean;
	/**
	 * 行を押すと、操作（返信・リポスト・ブックマーク・共有・削除／通報）と返信の一覧がその場に開く。
	 * onExpand を渡すと、返信の一覧は親が `children` で出す（実況ルームの軽い一覧）
	 */
	onExpand?: () => void;
	expanded?: boolean;
	children?: Snippet;
	/** 操作の行の右端に足すもの（タイムラインの「続きの実況 5 件」）。見た目は .post-row-end-link */
	actionsEnd?: Snippet;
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
	insideRoom = false,
	onExpand,
	expanded = false,
	children,
	actionsEnd,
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
// 投稿時刻: タイムラインも実況ルームも、名前の横に「3分前」のような経過で出す（7 日以上前は日付）。
// 開いたままでも進むよう、共有の時計（30 秒ごと）で描き直す。正確な日時は title に出す
const headTime = $derived(formatRelativeTime(post.created_at, new Date(minuteNow())));
const postDateTime = $derived(formatPostDateTime(post.created_at));
// 実況ルームのいいねは、どの行でも本文の右の同じ場所に常に出す（重ねたときだけ出す形にしない。指で操作する端末では出ない）。
// まだ付いていないものは薄い色にして、付いているものと見分ける
const noLikes = $derived(insideRoom && controller.likeCount === 0 && !controller.likedByMe);

let showActions = $state(untrack(() => defaultOpen));
const actionsOpen = $derived(showActions || expanded);
// タイムラインの行は、操作の行（返信・リポスト・いいね・「…」）を閉じていても出す。
// 実況ルームの行は短い本文が続くので、開くまで本文といいねだけにする
const barVisible = $derived(!insideRoom || actionsOpen);
// 返信が付いている行だけ、閉じていても「2件の返信」と出す（開かなくても返信があると分かる）。
// 開くと、この文字は操作の行に置き換わる（件数は返信の記号の横に出る）
const replyPeek = $derived(!barVisible && controller.replyCount > 0);
// 書きかけの返信。行を閉じても残るよう、入力欄ではなくここに持つ
let replyDraft = $state("");
// 返信の入力欄は、返信ボタンを押したときだけ出す（行を押して開いたときは返信の一覧だけ）
let replying = $state(false);
let replyFocusToken = $state(0);
$effect(() => {
	if (actionsOpen) return;
	replyFocusToken = 0;
	// 書きかけがあれば、次に開いたときも入力欄を出したままにする
	if (!replyDraft.trim()) replying = false;
});
// 「…」の置き場所。タイムラインの行は名前の行の右端（行の右上）。実況ルームの行は、開いたときの操作の行の右端
const menuInHead = $derived(!insideRoom);
const formVisible = $derived(actionsOpen && replying);
// 押して開くものがある行か。タイムラインの行は、返信が 0 件なら押しても何も開かない（実況ルームの行は操作の行が開く）
const canOpen = $derived(insideRoom || actionsOpen || controller.replyCount > 0);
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
	if (!canOpen) return;
	if (onExpand) {
		onExpand();
		return;
	}
	toggleActions();
}

/** 返信ボタン: 行が閉じていれば開いて入力欄を出し、そこへ移す。入力欄が出ていれば入力欄だけをしまう */
function openForReply() {
	if (formVisible) {
		replying = false;
		// 返信が 0 件の行は、入力欄のほかに開いているものが無いので行ごと閉じる
		if (!insideRoom && controller.replyCount === 0) showActions = false;
		return;
	}
	if (!actionsOpen) {
		if (onExpand) onExpand();
		else showActions = true;
	}
	replying = true;
	replyFocusToken += 1;
}

function handleReplied() {
	controller.addReply();
	replyRefreshKey += 1;
	onReplied?.();
}

function toggleActions() {
	showActions = !actionsOpen;
	if (expanded) onExpand?.();
}

// タイムラインの行は、この投稿のルームをミュートしたら、その場で隠す（読み直すと一覧から外れている）。
// ルームの中ではミュート中も投稿が見えるので隠さない
let mutedAway = $state(false);
$effect(() => {
	if (insideRoom) return;
	const hide = (event: Event) => {
		if (isRoomMutedEventFor(event, post)) mutedAway = true;
	};
	window.addEventListener(ROOM_MUTED_EVENT, hide);
	return () => window.removeEventListener(ROOM_MUTED_EVENT, hide);
});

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
	class:post-row--muted-away={mutedAway}
	class:post-row--room={insideRoom}
	class:post-row--no-likes={noLikes}
	class:post-row--selected={actionsOpen}
	class:post-row--static={!canOpen}
	class:post-row--room-link={!insideRoom && !!roomContext}
	class:post-row--highlight={highlight}
	class:post-row--thread={showsThread}
	class:post-row--deleting={controller.deleting}
	class:post-row--modal-open={controller.modalOpen}
	onclick={handleClick}
>
	{#if !canOpen}
		<!-- 返信が無いタイムラインの行は、押しても開くものが無いので押せる形にしない -->
	{:else if onExpand}
		<button
			type="button"
			class="post-row-hitarea"
			aria-label="投稿の返信を表示"
			aria-expanded={expanded}
			onclick={onExpand}
		></button>
	{:else}
		<!-- 行を押すと、返信の一覧がその場に開く（入力欄は返信ボタンから） -->
		<button
			type="button"
			class="post-row-hitarea"
			aria-label="投稿の返信を表示"
			aria-expanded={actionsOpen}
			aria-controls="post-actions-{post.id}"
			onclick={toggleActions}
		></button>
	{/if}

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
				<!-- 作品名が長いときは作品名のほうを省略し、後ろの「第10話」は残す -->
				<span class="post-row-room-name">{roomContext.name}</span>
				{#if roomContext.suffix}
					<span class="post-row-room-suffix">{roomContext.suffix}</span>
				{/if}
			</a>
		{/if}
		{#if post.repost_context}
			<a href="/profile/{post.repost_context.username}" class="post-row-repost">
				<span class="i-lucide-repeat-2" aria-hidden="true"></span>
				<span>{post.repost_context.display_name || post.repost_context.username}がリポスト</span>
			</a>
		{/if}
		{#if menuInHead}
			<!-- ブックマーク・共有・削除／通報は「…」のメニューにまとめる -->
			<PostMoreMenu
				{controller}
				url={permalink}
				title="{displayName}の投稿"
				direction="down"
				canMuteRoom={!insideRoom}
			/>
		{/if}
	</div>

	<!-- 返信の一覧を出しているあいだ、アイコンの下から一覧まで幹の線を引く（.post-row--thread） -->
	<div class="post-row-upper">
		<div class="post-row-main">
			<div class="post-row-body">
				<!-- CW 中は本文と画像・引用・アニメボトルの結果をまとめて隠す（#318） -->
				<PostCwGuard {post}>
					<PostText {content} collapsible />
					<!-- 引用した作品は本文の下にカードで出す（ルームの投稿は名前の行のルームリンクだけ） -->
					<PostEmbeds {controller} animeCard={!insideRoom && !roomContext} />
				</PostCwGuard>
			</div>
			{#if insideRoom && actionsOpen}
				<!-- 開いているあいだ、いいねは下の操作の行へ移る。右端の列は空けたまま残す（本文の折り返しを変えない） -->
				<span class="post-row-like-space" aria-hidden="true"></span>
			{:else if insideRoom}
				<LikeButton {controller} />
			{/if}
		</div>

		<!-- 操作行を閉じたままのいいねでも見えるよう、展開ブロックの外に置く -->
		{#if controller.reactionFeedback.message}
			<div class="post-row-indent"><ReactionErrorNotice feedback={controller.reactionFeedback} /></div>
		{/if}

		{#if replyPeek}
			<!-- 押せるボタンにはしない（行のどこを押しても開く）。記号だけだと返信を書くボタンと見分けがつかないので文字で出す -->
			<p class="post-row-indent post-row-reply-count">{controller.replyCount.toLocaleString("ja-JP")}件の返信</p>
		{/if}

		{#if barVisible}
			<!-- 操作（返信・リポスト・いいね）と「…」。行を開く前と後で中身を変えない -->
			<div class="post-row-indent post-row-actions">
				<PostActionBar
					{controller}
					id="post-actions-{post.id}"
					onReply={openForReply}
					replyOpen={formVisible}
					like
				/>
				{#if actionsEnd}
					<div class="post-row-actions-end">{@render actionsEnd()}</div>
				{:else if post.exchange_share}
					<!-- アニメボトルの結果を付けた投稿は、自分も流せる入口を右端に置く -->
					<div class="post-row-actions-end">
						<a href="/exchange" class="post-row-end-link">
							<span>アニメボトルを流す</span>
							<span class="i-lucide-chevron-right" aria-hidden="true"></span>
						</a>
					</div>
				{/if}
				{#if !menuInHead}
					<PostMoreMenu {controller} url={permalink} title="{displayName}の投稿" canMuteRoom={!insideRoom} />
				{/if}
			</div>
		{/if}

		{#if formVisible}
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
				confirmedCount={post.reply_count}
				refreshKey={replyRefreshKey}
			/>
		</div>
	{/if}

	<PostOverlays {controller} {content} />
</article>

<style>
/* ミュートしたルームの投稿。行ごと消す */
.post-row.post-row--muted-away {
	display: none;
}

.post-row {
	--post-row-pad-x: 12px;
	--post-row-avatar: 28px;
	/* 名前の行の高さ。アイコンの高さには合わせず 1 行ぶんにして、本文をすぐ下に続ける */
	--post-row-head-line: 18px;
	--post-row-gap: 10px;
	--post-row-indent: calc(var(--post-row-avatar) + var(--post-row-gap));
	position: relative;
	display: flex;
	flex-direction: column;
	min-height: calc(var(--post-row-avatar) + 16px);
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
/* 押しても開くものが無い行（返信の無いタイムラインの行）も、重ねたときの地の色は付ける。指の形のカーソルだけ付けない */
.post-row--static {
	cursor: auto;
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

/*
 * アイコンは名前の行と本文の左に通して置く（X と同じ形）。タイムラインも実況ルームも同じ作りで、
 * 大きさだけが違う（タイムラインは 36px、実況ルームは 28px）
 */
.post-row-head {
	position: relative;
	display: flex;
	align-items: center;
	gap: var(--post-row-gap);
	min-height: var(--post-row-head-line);
	padding-left: var(--post-row-indent);
}
.post-row-avatar {
	position: absolute;
	top: 0;
	left: 0;
	display: flex;
	flex-shrink: 0;
}
.post-row-avatar :global(.avatar) {
	width: var(--post-row-avatar);
	height: var(--post-row-avatar);
	font-size: 12px;
}
/* タイムラインの行: アイコンを大きく（36px）し、名前の行を 20px にする */
.post-row:not(.post-row--room) {
	--post-row-avatar: 36px;
	--post-row-head-line: 20px;
}
.post-row:not(.post-row--room) .post-row-avatar :global(.avatar) {
	font-size: 14px;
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
/* タイムラインで太字にするのは名前だけ（時刻・ルーム名・リポストの表示は薄い色の普通の太さ） */
.post-row:not(.post-row--room) .post-row-name {
	color: var(--color-text);
	font-size: 15px;
	font-weight: 700;
}
/* 本文は普通の太さにして、名前との差を付ける（サイトの基本は 500） */
.post-row:not(.post-row--room) .post-row-body :global(.post-content) {
	font-weight: 400;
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
	/* 名前の行より下にはみ出したアイコンのすぐ下から引く */
	top: calc(var(--post-row-avatar) - var(--post-row-head-line) + 4px);
	/* 返信の一覧の上の余白（6px）まで届かせる */
	bottom: -6px;
	left: var(--post-thread-x);
	border-left: var(--post-thread-line);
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
	/* 名前の行と本文の 1 行目を合わせた高さの中央に置く（名前の行の半分だけ上げる）。
	   行全体の中央にはしない（本文が長い行や画像のある行で下がり、行ごとに高さが変わる） */
	position: relative;
	top: calc(var(--post-row-head-line) / -2);
	flex-shrink: 0;
	justify-content: flex-end;
	width: 56px;
}
/* 上げたいいねの下に、長い名前がもぐり込まないようにする（開いている間も同じ幅を空けて、名前が動かないようにする） */
.post-row--room > .post-row-head {
	padding-right: 56px;
}
.post-row-main :global(.post-footer-like > :first-child) {
	margin: 0;
}
.post-row-main :global(.reaction-action-group) {
	gap: 0;
}
.post-row-main :global(.reaction-count-static) {
	min-width: 0;
	/* 本文の 1 行（24px）と同じ高さにして、いいねが行を高くしないようにする */
	height: 24px;
	font-size: 11px;
	font-variant-numeric: tabular-nums;
}
/* 開いた行で、いいねがあった右端の列（同じ幅の空き） */
.post-row-like-space {
	flex-shrink: 0;
	width: 56px;
}
/* 右端に 32px の列を取り、その中央に置く。押せる範囲は本文の 1 行（24px）から上下にはみ出させる */
.post-row-main :global(.post-like-btn) {
	width: 26px;
	height: 26px;
	min-height: 0;
	margin: -1px 4px -1px 0;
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
	font-size: 12px;
	font-weight: 400;
	line-height: 20px;
	text-decoration: none;
}
/* 幅が足りないときは、リポストの表示を先に縮め、次にルーム名、最後に名前を縮める */
.post-row-room {
	flex-shrink: 10;
	font-weight: 400;
	/* 行が極端に狭いときに、縮まない話数が隣へはみ出さないようにする */
	overflow: hidden;
}
.post-row-room:hover {
	color: var(--color-accent);
}
.post-row-repost:hover {
	color: var(--color-text-secondary);
	text-decoration: underline;
}
.post-row-room-name,
.post-row-room-suffix,
.post-row-repost span:last-child {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.post-row-room-name {
	min-width: 0;
}
/* 「第10話」は切らない。特番などの長いルーム名は、作品名の分を残して省略する */
.post-row-room-suffix {
	flex-shrink: 0;
	max-width: 50%;
}
.post-row-room [class^="i-lucide"],
.post-row-repost [class^="i-lucide"] {
	flex-shrink: 0;
	width: 13px;
	height: 13px;
}
/*
 * 操作の行: 返信・リポスト・いいねを同じ幅の枠に入れ、記号と件数の位置を枠の中でそろえる
 * （件数の桁や、件数が押せるかどうかで隣の記号が動かない）
 */
.post-row-actions {
	--post-action-hit: 28px;
	--post-action-slot: 64px;
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	column-gap: 12px;
}
.post-row-actions :global(.post-footer) {
	display: flex;
	gap: 0;
	/* 最初の記号（15px）の左端を本文の左端にそろえる */
	margin-left: calc((15px - var(--post-action-hit)) / 2);
	padding-top: 6px;
}
/* 幅が足りないとき（スマホで右端に「続きの実況」が入る行）は、3 つの枠を同じだけ縮めて 1 行に収める */
.post-row:not(.post-row--room) > .post-row-upper > .post-row-actions {
	flex-wrap: nowrap;
}
.post-row-actions :global(.post-footer) {
	flex: 0 1 auto;
	min-width: 0;
}
.post-row-actions :global(.post-footer-item) {
	flex: 0 1 auto;
	width: var(--post-action-slot);
	min-width: var(--post-action-hit);
}
.post-row-actions :global(.post-footer-item > *) {
	margin-left: 0;
}
.post-row-actions :global(.post-footer .reaction-icon-hitbox) {
	justify-content: center;
	width: var(--post-action-hit);
	min-width: var(--post-action-hit);
	height: var(--post-action-hit);
	min-height: var(--post-action-hit);
	margin: 0;
	padding: 0;
}
.post-row-actions :global(.post-footer .reaction-count-static),
.post-row-actions :global(.post-footer .reaction-count-button) {
	justify-content: flex-start;
	min-width: 0;
	height: var(--post-action-hit);
	min-height: var(--post-action-hit);
	margin: 0 0 0 var(--post-action-count-shift, 0);
	padding: 0 6px 0 2px;
}
/* 操作の行の中のいいねは、返信・リポストと同じく記号の右に件数を出す（本文の右に出すときは件数が左） */
.post-row-actions :global(.post-footer .post-footer-like .reaction-action-group) {
	flex-direction: row-reverse;
}
@media (max-width: 960px) {
	/* 「…」の押せる範囲（40px）が名前の行（20px）を広げないようにする */
	.post-row .post-row-head > :global(.post-more) {
		margin-block: -10px;
	}
	.post-row-actions {
		--post-action-hit: 40px;
		--post-action-slot: 66px;
		/* 押せる範囲を広げたぶん記号と件数が離れるので、件数を記号へ寄せる */
		--post-action-count-shift: -6px;
	}
}
.post-row-actions > :global(.post-more) {
	padding-top: 6px;
}
.post-row-actions-end {
	display: flex;
	flex-shrink: 0;
	margin-left: auto;
	padding-top: 6px;
}
/* 名前の行の「…」: 行の高さ（28px）を変えずに、押せる範囲だけ上下にはみ出させる */
.post-row-head > :global(.post-more) {
	flex-shrink: 0;
	margin-block: -6px;
}

/* 実況ルームは投稿の間に線を引かない（Discord と同じ）。人が変わるところはアイコンと名前の行で分かるので、
   行の上下の余白だけで区切る。横線は放送枠の区切りだけの意味にする */
.post-row--room {
	border-bottom-color: transparent;
}
/* まだ付いていないいいねは薄くする（どの行にも出るので、並んでも重く見えないように）。重ねたときの色はそのまま。
   地の色との明るさの比は 3:1 以上を保つ（ダークは 60%、ライトは 78% でそれぞれ約 3.4:1・3.1:1） */
.post-row--no-likes .post-row-main :global(.post-like-btn:not(:disabled):not(:hover)) {
	color: color-mix(in srgb, var(--color-text-muted) 60%, transparent);
}
:global([data-theme="light"]) .post-row--no-likes .post-row-main :global(.post-like-btn:not(:disabled):not(:hover)) {
	color: color-mix(in srgb, var(--color-text-muted) 78%, transparent);
}
/* 実況ルームの閉じた行の「2件の返信」。時刻などの添え書きと同じ、薄い色の小さな文字 */
.post-row-reply-count {
	margin: 0;
	padding-top: 2px;
	color: var(--color-text-muted);
	font-size: 12px;
	font-weight: 400;
	line-height: 18px;
}

/* Keep 40px touch targets without pushing the head and text lines apart. */
@media (max-width: 960px) {
	.post-row-main :global(.post-like-btn) {
		height: 40px;
		margin-block: -8px;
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
		--post-row-room-line: 20px;
	}
	/* 幅が狭いので、ルーム名は名前の行に詰めず、名前の下の 2 行目に出す（本文の左端にそろえる） */
	.post-row-head {
		flex-wrap: wrap;
		row-gap: 0;
	}
	.post-row-room {
		order: 1;
		flex: 0 0 100%;
		box-sizing: border-box;
		min-width: 0;
		height: var(--post-row-room-line);
	}
	/* 幹の線は、2 行目のぶんだけ上から引く（アイコンのすぐ下） */
	.post-row:not(.post-row--room).post-row--room-link.post-row--thread > .post-row-upper::before {
		top: calc(var(--post-row-avatar) - var(--post-row-head-line) - var(--post-row-room-line) + 4px);
	}
}
</style>
