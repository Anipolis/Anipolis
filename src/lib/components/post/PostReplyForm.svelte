<script lang="ts">
import { NETWORK_ERROR_MESSAGE } from "#lib/components/post-composer-submit.ts";
import type { Post } from "#lib/types.ts";
import { charCountClass } from "#lib/utils/format.ts";
import { page } from "$app/state";

/** 投稿の行の中で、その場で返信を書く欄。送れたら onReplied を呼ぶ（書きかけは失敗しても残す） */
interface Props {
	post: Pick<Post, "id" | "username" | "display_name">;
	loggedIn: boolean;
	/** 書きかけの本文。行を閉じても残るよう、行の側で持つ */
	content: string;
	/** 増えるたびに入力欄へ移す（返信ボタンを押したとき）。0 のあいだは移さない */
	focusToken?: number;
	onReplied: () => void;
}
let { post, loggedIn, content = $bindable(), focusToken = 0, onReplied }: Props = $props();

const MAX_LENGTH = 280;
let submitting = $state(false);
let errorMessage = $state("");
const remaining = $derived(MAX_LENGTH - content.length);
const canSubmit = $derived(content.trim().length > 0 && content.length <= MAX_LENGTH && !submitting);

let input = $state<HTMLTextAreaElement>();
// 返信ボタンを押したときだけ、すぐ書けるよう入力欄へ移す
$effect(() => {
	if (focusToken > 0) input?.focus({ preventScroll: true });
});

async function submit(event: SubmitEvent) {
	event.preventDefault();
	if (!canSubmit) return;
	submitting = true;
	errorMessage = "";
	try {
		const body = new FormData();
		body.set("content", content.trim());
		body.set("parent_id", post.id);
		const response = await fetch("/api/posts", { method: "POST", body });
		if (!response.ok) {
			const data = (await response.json().catch(() => ({}))) as { message?: string };
			errorMessage = data.message ?? "返信できませんでした。入力内容は残っているので、もう一度送信してください";
			return;
		}
		content = "";
		onReplied();
	} catch {
		errorMessage = NETWORK_ERROR_MESSAGE;
	} finally {
		submitting = false;
	}
}

function handleKeydown(event: KeyboardEvent) {
	// Ctrl / ⌘ + Enter で送る（投稿欄と同じ）
	if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
		event.preventDefault();
		(event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
	}
}
</script>

{#if loggedIn}
	<form class="post-reply-form" onsubmit={submit}>
		{#if errorMessage}
			<p class="post-reply-error" role="alert">{errorMessage}</p>
		{/if}
		<textarea
			class="post-reply-input"
			rows="2"
			aria-label="{post.display_name || post.username} への返信"
			placeholder="{post.display_name || post.username} に返信"
			maxlength={MAX_LENGTH + 10}
			bind:value={content}
			onkeydown={handleKeydown}
			bind:this={input}
		></textarea>
		<div class="post-reply-foot">
			<span class="char-count {charCountClass(content.length, MAX_LENGTH)}">{remaining}</span>
			<button type="submit" class="btn btn-primary post-reply-submit" disabled={!canSubmit}>
				{submitting ? "送信中…" : "返信"}
			</button>
		</div>
	</form>
{:else}
	<p class="post-reply-login">
		返信するには<a href={`/auth?next=${encodeURIComponent(page.url.pathname)}`}>ログイン</a>が必要です
	</p>
{/if}

<style>
.post-reply-form {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding-top: 6px;
}
.post-reply-input {
	width: 100%;
	padding: 8px 10px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-control);
	background: var(--color-bg-card);
	color: var(--color-text);
	/* 16px 未満だと iOS で入力のたびに画面が拡大する */
	font-size: 16px;
	font-family: inherit;
	line-height: 1.5;
	resize: vertical;
}
.post-reply-input:focus-visible {
	outline: 2px solid var(--color-accent);
	outline-offset: -1px;
}
.post-reply-foot {
	display: flex;
	align-items: center;
	justify-content: flex-end;
	gap: 12px;
}
.post-reply-submit {
	min-height: 36px;
	padding: 6px 16px;
}
.post-reply-error {
	margin: 0;
	color: var(--color-danger);
	font-size: 12px;
}
.post-reply-login {
	margin: 0;
	padding-top: 6px;
	color: var(--color-text-muted);
	font-size: 13px;
}
.post-reply-login a {
	color: var(--color-accent);
}
@media (max-width: 960px) {
	.post-reply-submit {
		min-height: 40px;
	}
}
</style>
