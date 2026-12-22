<script lang="ts">
import { onDestroy, onMount, tick } from "svelte";
import { autosize } from "#lib/actions/autosize.ts";
import { enhance } from "#lib/enhance.ts";
import type { LiveRoomActionData, RoomProgressAdvance } from "#lib/types/live-room.ts";
import type { SubmitFunction } from "$app/forms";

/**
 * 実況ルームの投稿欄。
 * - 送信中に Enter で送った文章は送信待ちにして、前の投稿が終わったら順に送る（連投で Enter が空振りしないように）
 * - 送った文章はすぐ入力欄から消し、送れなかったら戻す
 * - 話数ルームでマイリストの話数が進んだら知らせ、元に戻せるようにする
 * - PC では投稿後も入力欄にフォーカスを残す（ほかの場所を押したら外す）
 */
interface Props {
	/** ほかの操作（投稿の削除など）の結果。失敗のメッセージを出す */
	form: LiveRoomActionData;
	isEpisodeRoom: boolean;
	/** ルームの名前（「第3話」など）。話数ルームの入力欄の案内に使う */
	roomNameLabel: string;
	/** 投稿が成功したとき。終わるまで「投稿中」のままにし、そのあと送信待ちを送る */
	onposted: () => Promise<void>;
	/** 投稿でマイリストの話数が進んだ（元に戻した）とき。今の話数を知らせる */
	onprogress?: (progress: number) => void;
}
let { form, isEpisodeRoom, roomNameLabel, onposted, onprogress }: Props = $props();

const maxLen = 280;
let postContent = $state("");
let isPosting = $state(false);
let textareaEl: HTMLTextAreaElement | null = $state(null);
let composerEl: HTMLDivElement | null = $state(null);
let composerFormEl: HTMLFormElement | null = $state(null);
let keepComposerFocused = $state(true);
let isMobileViewport = $state(false);
let mobileViewportQuery: MediaQueryList | null = null;
// 投稿の失敗理由。SvelteKit の applyAction（form の更新）は成功時にフォーカスをリセットするので使わず、ここで持つ
let composerError = $state<string | null>(null);
// 投稿を送ったら、ほかの操作（投稿の削除など）の古い失敗メッセージ（form.message）は隠す。
// 投稿の成功時は form を更新しないので、隠さないと関係のない失敗が残り続ける
let hideFormMessage = $state(false);
$effect(() => {
	// ほかの操作の結果で form が変わったら、また見せる
	void form;
	hideFormMessage = false;
});
// 投稿で進んだマイリストの話数。出したままにして、元に戻せるようにする
let progressAdvance = $state<RoomProgressAdvance | null>(null);
let isUndoingProgress = $state(false);
// 元に戻したら、このルームで投稿を続けても進め直さない（話数を移ると再マウントされて戻る）
let keepProgress = false;
// 送信中に Enter で送った文章。前の投稿が終わったら順に送る（連投で Enter が空振りしないように）
let queuedContents: string[] = [];
// 次の送信で送る送信待ちの文章（入力欄の文章ではなくこちらを送る）
let sendingQueued: string | null = null;

const charCount = $derived(postContent.length);
const overLimit = $derived(charCount > maxLen);

function shouldAutoFocusComposer() {
	return !("ontouchstart" in window) && navigator.maxTouchPoints === 0;
}

function canAutoRefocusComposer() {
	if (!shouldAutoFocusComposer() || !keepComposerFocused) return false;
	const activeElement = document.activeElement;
	return (
		!activeElement ||
		activeElement === document.body ||
		activeElement === textareaEl ||
		(composerEl?.contains(activeElement) ?? false)
	);
}

/** 入力欄にフォーカスする（タッチの端末と、ほかの場所を操作しているときは何もしない） */
export async function focus(options: FocusOptions = {}): Promise<void> {
	if (!canAutoRefocusComposer()) return;
	await tick();
	await new Promise<void>((resolve) => {
		requestAnimationFrame(() => resolve());
	});
	textareaEl?.focus(options);
}

function handleWindowPointerDown(event: PointerEvent) {
	const target = event.target;
	if (!(target instanceof Node)) return;
	if (target === textareaEl) {
		keepComposerFocused = true;
		return;
	}
	const targetElement = target instanceof Element ? target : target.parentElement;
	if (composerEl?.contains(target) && targetElement?.closest('button[type="submit"]')) return;
	keepComposerFocused = false;
}

function handleMobileViewportChange(event: MediaQueryListEvent) {
	isMobileViewport = event.matches;
}

onMount(() => {
	mobileViewportQuery = window.matchMedia("(max-width: 960px)");
	isMobileViewport = mobileViewportQuery.matches;
	mobileViewportQuery.addEventListener("change", handleMobileViewportChange);
	window.addEventListener("pointerdown", handleWindowPointerDown, true);
});

onDestroy(() => {
	mobileViewportQuery?.removeEventListener("change", handleMobileViewportChange);
	if (typeof window !== "undefined") window.removeEventListener("pointerdown", handleWindowPointerDown, true);
});

/** 送れなかった文章を入力欄に戻す。送信中に書き足した文章があれば、その前に置く */
function restoreUnsentContent(contents: string[]) {
	const unsent = contents.filter((content) => content.trim());
	if (unsent.length === 0) return;
	postContent = [...unsent, ...(postContent.trim() ? [postContent] : [])].join("\n");
}

/** 入力欄の文章を送る。送信中なら送信待ちに回し、入力欄はすぐ空にして次を書けるようにする */
function submitComposer() {
	if (overLimit || !postContent.trim()) return;
	if (isPosting) {
		queuedContents = [...queuedContents, postContent];
		postContent = "";
		return;
	}
	composerFormEl?.requestSubmit();
}

const handleCreatePost: SubmitFunction = ({ cancel, formData }) => {
	if (isPosting) {
		// 投稿ボタンは送信中は押せないので、ここに来るのは JavaScript から二重に送ったときだけ
		cancel();
		return;
	}
	const fromQueue = sendingQueued;
	sendingQueued = null;
	const submitted = fromQueue ?? String(formData.get("content") ?? "");
	if (fromQueue != null) formData.set("content", fromQueue);
	if (keepProgress) formData.set("keep_progress", "1");
	isPosting = true;
	keepComposerFocused = true;
	composerError = null;
	hideFormMessage = true;
	// 送った文章はすぐ入力欄から消し、送信中も次の文章を書けるようにする（失敗したら戻す）
	if (fromQueue == null) postContent = "";
	return async ({ result, update }) => {
		if (result.type === "success") {
			// update()（applyAction）は成功時にフォーカスをリセットして入力欄から外すので呼ばない。
			// 連投中にフォーカスが外れ、その間に打った文字が入力欄に入らなくなるため
			const advanced = result.data?.["progressAdvance"] as RoomProgressAdvance | undefined;
			if (advanced) {
				progressAdvance = advanced;
				onprogress?.(advanced.to);
			}
			await onposted();
			isPosting = false;
			const [next, ...rest] = queuedContents;
			if (next !== undefined) {
				// 送信待ちは、ここで続けて送り出す（requestSubmit の中で handleCreatePost が同期的に呼ばれ、
				// すぐ投稿中に戻る）。フォーカスを戻すのを待ってからにすると、その間の Enter に追い越される
				queuedContents = rest;
				sendingQueued = next;
				composerFormEl?.requestSubmit();
				if (!isPosting) {
					// 送り出せなかった（入力欄が無くなった等）ときは、送信待ちを入力欄に戻す
					sendingQueued = null;
					restoreUnsentContent([next, ...rest]);
					queuedContents = [];
				}
			}
			await focus({ preventScroll: true });
			return;
		}
		try {
			if (result.type === "failure") {
				const message = result.data?.["message"];
				composerError = typeof message === "string" ? message : "投稿できませんでした";
			}
			// 送れなかった文章と送信待ちの文章は入力欄に戻す（順番は保つ）
			restoreUnsentContent([submitted, ...queuedContents]);
			queuedContents = [];
			// エラーページ・リダイレクトは SvelteKit に任せる
			if (result.type !== "failure") await update({ reset: false, invalidateAll: false });
		} finally {
			isPosting = false;
		}
		await focus({ preventScroll: true });
	};
};

const handleUndoProgress: SubmitFunction = () => {
	isUndoingProgress = true;
	// 応答を待つ間の投稿でも進め直さないよう、押した時点で止める（失敗したら戻す）
	keepProgress = true;
	composerError = null;
	return async ({ result }) => {
		isUndoingProgress = false;
		if (result.type === "success") {
			if (progressAdvance) onprogress?.(progressAdvance.from);
			progressAdvance = null;
		} else {
			keepProgress = false;
			composerError = "話数を元に戻せませんでした";
		}
	};
};
</script>

<div class="card composer" bind:this={composerEl}>
	{#if composerError}
		<p class="flash-error" role="alert">{composerError}</p>
	{:else if !hideFormMessage && form && "message" in form}
		<!-- JavaScript が無いときの送信結果や、ほかの操作（投稿の削除など）の失敗 -->
		<p class="flash-error" role="alert">{form.message}</p>
	{/if}
	{#if progressAdvance}
		<div class="progress-advance" role="status">
			<span class="progress-advance-text">
				マイリストを {progressAdvance.to}
				{progressAdvance.total != null ? ` / ${progressAdvance.total}` : ""}
				話に進めました
			</span>
			<form method="POST" action="?/undoProgress" use:enhance={handleUndoProgress}>
				<input type="hidden" name="from" value={progressAdvance.from}>
				<input type="hidden" name="to" value={progressAdvance.to}>
				<button type="submit" class="progress-advance-undo" disabled={isUndoingProgress || isPosting}>
					元に戻す
				</button>
			</form>
			<button
				type="button"
				class="progress-advance-close"
				aria-label="閉じる"
				onclick={() => (progressAdvance = null)}
			>
				<span class="i-lucide-x" aria-hidden="true"></span>
			</button>
		</div>
	{/if}
	<form method="POST" action="?/createPost" use:enhance={handleCreatePost} bind:this={composerFormEl}>
		<div class="composer-body">
			<!-- 枠は外側の箱に付ける（textarea に付けると、高さの自動調整が枠の分だけ足りず、打つたびに少し動く） -->
			<div class="room-input-box">
				<textarea
					bind:this={textareaEl}
					class="composer-textarea room-composer-textarea"
					name="content"
					placeholder={isEpisodeRoom
						? `${roomNameLabel}の感想を投稿`
						: isMobileViewport
							? "いまの感想を投稿..."
							: "いまの感想を投稿... (Shift+Enterで改行)"}
					rows="1"
					aria-label="実況の投稿内容"
					use:autosize={postContent}
					enterkeyhint="send"
					bind:value={postContent}
					maxlength={maxLen}
					onfocus={() => {
						keepComposerFocused = true;
					}}
					onkeydown={(e) => {
						if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
							e.preventDefault();
							submitComposer();
						}
					}}
				></textarea>
			</div>
			<div class="composer-footer">
				{#if charCount >= maxLen - 40}
					<span class="char-count" class:danger={overLimit}>{charCount}/{maxLen}</span>
				{/if}
				<button
					type="submit"
					class="btn btn-primary btn-sm"
					disabled={isPosting || overLimit || !postContent.trim()}
				>
					{isPosting ? "投稿中..." : "投稿"}
				</button>
			</div>
		</div>
	</form>
	{#if isEpisodeRoom}
		<!-- 注意は投稿欄の下に小さく出す（上に置くと、実況の一覧と投稿欄の間に割り込む。横に並べると、打つ場所の幅を削る） -->
		<p class="composer-note">タイムラインにも表示されます</p>
	{/if}
</div>

<style>
.composer-note {
	margin: 4px 0 0;
	font-size: 11px;
	line-height: 1.4;
	color: var(--color-text-muted);
}

.progress-advance {
	display: flex;
	align-items: center;
	gap: 8px;
	margin-bottom: 8px;
	font-size: 12px;
	color: var(--color-text-muted);
}

.progress-advance-text {
	min-width: 0;
	margin-right: auto;
}

.progress-advance-undo {
	padding: 2px 4px;
	border: none;
	background: none;
	color: var(--color-primary);
	font: inherit;
	white-space: nowrap;
	cursor: pointer;
}

.progress-advance-undo:hover {
	text-decoration: underline;
}

.progress-advance-close {
	display: inline-flex;
	padding: 2px;
	border: none;
	background: none;
	color: inherit;
	cursor: pointer;
}

:global(.feed-column) > .composer {
	order: 3;
	position: relative;
	z-index: 2;
	flex: 0 0 auto;
	margin-top: 12px;
}

:global(.feed-column) > .composer {
	margin-bottom: 24px;
}

@media (max-width: 960px) {
	:global(.room-page-container .feed-column) > .composer {
		margin-top: 8px;
		margin-bottom: 0;
		padding: 8px 10px;
		border-radius: var(--radius-xs);
		transform: translateY(calc(0px - max(env(keyboard-inset-height, 0px), var(--room-keyboard-offset, 0px))));
		transition: transform 160ms ease;
		will-change: transform;
	}

	:global(.room-page-container) .composer > form,
	:global(.room-page-container) .composer-body {
		min-width: 0;
		width: 100%;
	}

	:global(.room-page-container) .composer-body {
		align-items: center;
		gap: 8px;
	}

	:global(.room-page-container) .composer-textarea {
		min-height: 24px;
		max-height: 80px;
		height: 24px;
		line-height: 1.5;
		/* 16px 未満だと iPhone の Safari が入力のたびに画面を拡大する（docs/ux-guidelines.md「フォーム」） */
		font-size: 16px;
		overflow-y: auto;
	}

	:global(.room-page-container) .composer-footer {
		flex: 0 0 auto;
		gap: 8px;
		margin-top: 0;
		padding-top: 0;
		border-top: 0;
	}

	:global(.room-page-container) .composer-footer .char-count {
		font-size: 12px;
		line-height: 1;
	}

	:global(.room-page-container) .composer-footer .btn {
		min-height: 32px;
		padding: 6px 12px;
		white-space: nowrap;
	}
}

:global(.room-page-container) .composer {
	padding: 10px 12px;
	border: 0;
	border-top: 1px solid var(--color-border);
	border-radius: 0;
	background: var(--color-bg);
	margin: 0;
}
:global(.room-page-container) .composer-body {
	align-items: flex-end;
	gap: 8px;
}
/* 打つ場所が分かるよう、背景より明るい面とはっきりした枠で囲む。打っている間は他の入力欄と同じく青い枠 */
.room-input-box {
	display: flex;
	flex: 1 1 auto;
	min-width: 0;
	padding: 0 12px;
	border: 1px solid var(--color-border-hover);
	border-radius: var(--radius-xs);
	background: var(--color-surface-hover);
}
.room-input-box:focus-within {
	border-color: var(--color-accent);
}
:global(.room-page-container) .composer-textarea {
	min-height: 36px;
	max-height: 144px;
	padding: 6px 0;
	height: auto;
	font-size: 16px;
	line-height: 24px;
}
:global(.room-page-container) .composer-footer {
	margin: 0;
	padding: 0;
	border: 0;
	gap: 8px;
}
:global(.room-page-container) .composer-footer .btn {
	min-height: 38px;
}
</style>
