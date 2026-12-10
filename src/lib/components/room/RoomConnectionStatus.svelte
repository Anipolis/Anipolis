<script lang="ts">
import {
	deriveRoomConnectionPhase,
	isRoomUpdateStopped,
	type RoomConnectionState,
} from "#lib/utils/room-connection.ts";

/**
 * ルームのライブ更新が止まったときだけ出す「更新が止まっています」。
 * 普段は何も出さない。定期取得で追従している間や自動で再接続している間も、投稿は届いているので出さない。
 * 全体が押せるボタンで、押すと取り直す（取り直している間だけ記号が回る）
 */
interface Props {
	connection: RoomConnectionState;
	now: number;
	/** これだけ更新が無ければ「止まっている」とみなす（ポーリングの間隔に合わせる） */
	staleAfterMs: number;
	reconnecting: boolean;
	onreconnect: () => void;
}
let { connection, now, staleAfterMs, reconnecting, onreconnect }: Props = $props();

const stopped = $derived(isRoomUpdateStopped(deriveRoomConnectionPhase(connection, now, staleAfterMs)));
</script>

{#if stopped || reconnecting}
	<button
		type="button"
		class="room-connection"
		onclick={onreconnect}
		disabled={reconnecting}
		title="押すと最新の投稿を取り直します"
	>
		<span class="i-lucide-refresh-cw" class:room-connection-spin={reconnecting} aria-hidden="true"></span>
		<!-- 出たときに読み上げる -->
		<span role="status">更新が止まっています</span>
	</button>
{/if}

<style>
/* 見出しの2段目（12px の薄い文字）に並ぶ。気づけるよう本文の色・太字にし、枠は付けない（補助の操作。青は使わない） */
.room-connection {
	position: relative;
	display: inline-flex;
	align-items: center;
	gap: 4px;
	min-width: 0;
	padding: 2px 6px;
	margin: -2px -6px;
	border: 0;
	border-radius: var(--radius-xs);
	background: transparent;
	color: var(--color-text);
	font: inherit;
	font-weight: 600;
	cursor: pointer;
}

.room-connection:hover:not(:disabled) {
	background: var(--hover-bg);
}

.room-connection:disabled {
	cursor: default;
}

.room-connection .i-lucide-refresh-cw {
	width: 14px;
	height: 14px;
	flex-shrink: 0;
}

.room-connection-spin {
	animation: room-connection-rotate 1s linear infinite;
}

/* 指で押す端末では、見た目の高さは変えずに押せる高さだけ 40px に広げる */
@media (pointer: coarse) {
	.room-connection::after {
		content: "";
		position: absolute;
		inset: -10px 0;
	}
}

@keyframes room-connection-rotate {
	to {
		transform: rotate(360deg);
	}
}

@media (prefers-reduced-motion: reduce) {
	.room-connection-spin {
		animation: none;
	}
}
</style>
