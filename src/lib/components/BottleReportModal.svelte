<script lang="ts">
import Modal from "#lib/components/Modal.svelte";
import ModalHeader from "#lib/components/ModalHeader.svelte";

/**
 * アニメボトルで届いたメッセージの通報。理由と補足は投稿の通報と同じ。
 * 送るのは自分の行の ID で、通報の対象（その行に届いたボトル）はサーバーがたどる。
 * 通報すると、そのメッセージは自分にはもう表示されない
 */
interface Props {
	/** 自分の行（anime_exchange_entries）の ID */
	exchangeId: string;
	onclose: () => void;
	/** 通報を受け付けたとき（画面側で、そのメッセージを隠す） */
	onreported: (exchangeId: string) => void;
}

let { exchangeId, onclose, onreported }: Props = $props();

let reason = $state("spam");
let details = $state("");
let submitting = $state(false);
let message = $state("");
let done = $state(false);

async function submit() {
	submitting = true;
	message = "";
	try {
		const fd = new FormData();
		fd.append("target_type", "anime_exchange_entry");
		fd.append("target_id", exchangeId);
		fd.append("reason", reason);
		fd.append("details", details.trim());

		const res = await fetch("/api/reports", { method: "POST", body: fd });
		const body = (await res.json().catch(() => ({}))) as { message?: string };
		if (res.ok) {
			done = true;
			message = "通報を受け付けました";
			setTimeout(() => onreported(exchangeId), 900);
		} else {
			message = body.message ?? "通報の送信に失敗しました";
		}
	} catch {
		message = "通報の送信に失敗しました";
	}
	submitting = false;
}
</script>

<Modal {onclose} dismissible={!submitting} labelledby="bottle-report-modal-title">
	<div class="bottle-report-card">
		<ModalHeader
			id="bottle-report-modal-title"
			title="届いたメッセージを通報"
			{onclose}
			closeDisabled={submitting}
		/>
		<div class="bottle-report-body">
			<p class="bottle-report-note">
				通報すると、このメッセージと主観タグはすぐに表示されなくなります。流した人には知らされません。
			</p>
			<label class="bottle-report-field">
				<span>理由</span>
				<select bind:value={reason}>
					<option value="spam">スパム</option>
					<option value="harassment">嫌がらせ</option>
					<option value="sexual">性的コンテンツ</option>
					<option value="violence">暴力的コンテンツ</option>
					<option value="illegal">違法・危険行為</option>
					<option value="other">その他</option>
				</select>
			</label>
			<label class="bottle-report-field">
				<span>補足</span>
				<textarea rows="3" maxlength="500" bind:value={details}></textarea>
			</label>
			{#if message}
				<p class="bottle-report-message" role="status" aria-live="polite">{message}</p>
			{/if}
		</div>
		<div class="bottle-report-footer">
			<button type="button" class="btn btn-primary" disabled={submitting || done} onclick={submit}>
				{submitting ? "送信中..." : "送信"}
			</button>
		</div>
	</div>
</Modal>

<style>
/* 大きさ・余白は投稿の通報モーダル（PostOverlays の .report-modal-card）と同じ */
.bottle-report-card {
	width: min(420px, 100%);
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: var(--color-bg-card);
	box-shadow: 0 24px 70px rgba(0, 0, 0, 0.42);
}

.bottle-report-body {
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 16px;
}

.bottle-report-note {
	margin: 0;
	color: var(--color-text-secondary);
	font-size: 13px;
	line-height: 1.6;
}

.bottle-report-field {
	display: flex;
	flex-direction: column;
	gap: 6px;
	color: var(--color-text-muted);
	font-size: 13px;
	font-weight: 700;
}

.bottle-report-field select,
.bottle-report-field textarea {
	width: 100%;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-control);
	background: var(--color-bg);
	color: var(--color-text);
	padding: 9px 10px;
	font-weight: 400;
}

.bottle-report-field textarea {
	resize: vertical;
}

.bottle-report-message {
	margin: 0;
	color: var(--color-text-secondary);
	font-size: 13px;
}

.bottle-report-footer {
	display: flex;
	align-items: center;
	justify-content: flex-end;
	gap: 12px;
	padding: 14px 16px;
	border-top: 1px solid var(--color-border);
}
</style>
