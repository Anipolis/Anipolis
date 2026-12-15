<script lang="ts">
import Modal from "#lib/components/Modal.svelte";
import type { RoomMuteMode, RoomMuteTarget } from "./post/room-mute.ts";

/**
 * ルーム（作品のルーム・イベント）をミュートする画面。タイムラインの投稿の「…」と、作品詳細の「…」から開く。
 * 解除と細かい期間の設定は、設定のミュート設定が受け持つ
 */
interface Props {
	target: RoomMuteTarget;
	onclose: () => void;
	/** ミュートできたとき。active は、そのミュートが今効いているか（毎週のミュートは放送から3日以内だけ効く） */
	onmuted?: (active: boolean) => void;
}
let { target, onclose, onmuted }: Props = $props();

let mode = $state<RoomMuteMode>("always");
let submitting = $state(false);
let done = $state(false);
let errorMessage = $state("");

const place = $derived(target.kind === "event" ? "イベント" : "ルーム");

async function submit() {
	if (submitting || done) return;
	submitting = true;
	errorMessage = "";
	try {
		const fd = new FormData();
		fd.append("kind", target.kind);
		fd.append("id", target.id);
		if (target.kind === "anime") fd.append("mode", mode);

		const res = await fetch("/api/mutes/rooms", { method: "POST", body: fd });
		const body = (await res.json().catch(() => ({}))) as { message?: string; active?: boolean };
		if (!res.ok) {
			errorMessage = body.message ?? "ミュートできませんでした";
		} else {
			done = true;
			// 「ミュートしました」を見せてから閉じる
			setTimeout(() => {
				onmuted?.(body.active !== false);
				onclose();
			}, 900);
		}
	} catch {
		errorMessage = "ミュートできませんでした";
	}
	submitting = false;
}
</script>

<Modal {onclose} dismissible={!submitting} labelledby="room-mute-modal-title">
	<div class="room-mute-card">
		<div class="room-mute-header">
			<span id="room-mute-modal-title" class="room-mute-title">{place}をミュート</span>
		</div>
		<div class="room-mute-body">
			{#if errorMessage}
				<p class="flash-error" role="alert">{errorMessage}</p>
			{/if}
			<p>
				「{target.title}」の{place}の投稿を、タイムラインに出しません。{place}の中では、これまでどおり見えます。
			</p>
			{#if target.kind === "anime"}
				<fieldset class="room-mute-modes fieldset-reset">
					<legend class="room-mute-legend">ミュートする期間</legend>
					<label class="room-mute-mode">
						<input type="radio" value="always" bind:group={mode}>
						常に
					</label>
					<label class="room-mute-mode">
						<input type="radio" value="after3" bind:group={mode}>
						放送後3日間（毎週）
					</label>
				</fieldset>
			{/if}
			<p class="room-mute-note">
				解除は、設定の<a href="/settings/mutes?tab=anime">ミュート設定</a>からできます。
			</p>
		</div>
		<div class="room-mute-footer">
			{#if done}
				<span class="room-mute-done" role="status">ミュートしました</span>
			{/if}
			<button type="button" class="btn btn-ghost" onclick={onclose}>キャンセル</button>
			<button type="button" class="btn btn-primary" disabled={submitting || done} onclick={submit}>
				ミュートする
			</button>
		</div>
	</div>
</Modal>

<style>
/* 投稿の削除の確認（PostOverlays）と同じ形のカード */
.room-mute-card {
	width: min(360px, 100%);
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: var(--color-bg-card);
	box-shadow: 0 24px 70px rgba(0, 0, 0, 0.42);
}

.room-mute-header {
	padding: 16px 16px 0;
}

.room-mute-title {
	font-size: 15px;
	font-weight: 800;
}

.room-mute-body {
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 12px 16px 16px;
	color: var(--color-text-secondary);
	font-size: 14px;
}

.room-mute-body p {
	margin: 0;
}

.room-mute-modes {
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.room-mute-legend {
	padding: 0;
	margin-bottom: 4px;
	color: var(--color-text-muted);
	font-size: 13px;
	font-weight: 700;
}

/* 行ごと押せるようにし、押せる高さを 40px とる */
.room-mute-mode {
	display: flex;
	align-items: center;
	gap: 8px;
	min-height: 40px;
	color: var(--color-text);
	cursor: pointer;
}

.room-mute-mode input {
	width: 16px;
	height: 16px;
	accent-color: var(--color-accent);
}

.room-mute-note {
	color: var(--color-text-muted);
	font-size: 13px;
}

.room-mute-note a {
	color: var(--color-accent);
}

.room-mute-footer {
	display: flex;
	align-items: center;
	justify-content: flex-end;
	gap: 8px;
	padding: 12px 16px;
	border-top: 1px solid var(--color-border);
}

.room-mute-done {
	margin-right: auto;
	color: var(--color-text-secondary);
	font-size: 13px;
}
</style>
