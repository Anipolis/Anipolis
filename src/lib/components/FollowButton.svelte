<script lang="ts">
import type { FollowState } from "#lib/types.ts";

/**
 * 人の一覧の行に置く「フォローする」ボタン。押した結果はその場で切り替え、ページは読み直さない
 * （読み直すと一覧の並びが動く）。切り替えではなく「いま見えている状態からこうしたい」を送るので、
 * 別の画面でもうフォローしていた相手を、押して外してしまうことはない（/api/follows）
 */
interface Props {
	targetId: string;
	/** 読み上げ用の相手の名前 */
	name: string;
	state: FollowState;
}

let { targetId, name, state: initial }: Props = $props();

let changed = $state<FollowState | null>(null);
let processing = $state(false);
let errorMessage = $state<string | null>(null);

const current = $derived(changed ?? initial);

async function submit() {
	if (processing || current === "pending") return;
	processing = true;
	errorMessage = null;
	try {
		const body = new FormData();
		body.set("target_id", targetId);
		body.set("follow", current === "none" ? "1" : "0");
		const response = await fetch("/api/follows", { method: "POST", body });
		const result = (await response.json().catch(() => ({}))) as {
			followed?: boolean;
			requestStatus?: string;
			message?: string;
		};
		if (!response.ok) {
			errorMessage = result.message ?? "フォローできませんでした";
			return;
		}
		changed = result.followed ? "followed" : result.requestStatus === "pending" ? "pending" : "none";
	} catch {
		errorMessage = "フォローできませんでした";
	} finally {
		processing = false;
	}
}
</script>

<span class="follow-button">
	<button
		type="button"
		class="btn {current === "none" ? "btn-primary" : "btn-secondary"} follow-button-btn"
		disabled={processing || current === "pending"}
		aria-label="{name}さんを{current === "followed"
			? "フォロー中（押すと解除）"
			: current === "pending"
				? "フォロー申請中"
				: "フォローする"}"
		onclick={submit}
	>
		{current === "followed" ? "フォロー中" : current === "pending" ? "申請中" : "フォローする"}
	</button>
	{#if errorMessage}
		<span class="follow-button-error" role="alert">{errorMessage}</span>
	{/if}
</span>

<style>
.follow-button {
	display: inline-flex;
	flex: none;
	flex-direction: column;
	align-items: flex-end;
	gap: 4px;
}
/* 「フォローする」と「フォロー中」で幅も高さも変わらないようにする（枠の太さを先に取っておく） */
.follow-button-btn {
	justify-content: center;
	min-width: 112px;
	border: 1.5px solid transparent;
	font-size: 13px;
	white-space: nowrap;
}
.follow-button-btn.btn-secondary {
	border-color: var(--color-border-hover);
}
.follow-button-error {
	max-width: 160px;
	color: var(--color-danger);
	font-size: 12px;
	line-height: 1.4;
	text-align: right;
}
</style>
