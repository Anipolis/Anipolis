<script lang="ts">
import { untrack } from "svelte";
import {
	deriveRoomConnectionPhase,
	formatRelativeTime,
	isTransientRoomConnectionPhase,
	ROOM_CONNECTION_PHASE_LABELS,
	ROOM_CONNECTION_PHASE_TONES,
	ROOM_CONNECTION_SETTLE_MS,
	type RoomConnectionPhase,
	type RoomConnectionState,
	roomPollingLabel,
	shouldOfferManualReconnect,
	shouldShowRoomConnectionStatus,
	shouldShowRoomLastUpdate,
} from "#lib/utils/room-connection.ts";

/**
 * ルームのライブ更新の接続状態。問題があるとき（定期取得に落ちた・止まった・失敗・オフライン・再接続中）だけ出す。
 * 定期取得・再接続中は、数秒続いたときだけ出す（入室直後やタブに戻った直後に一瞬出て消えるのを防ぐ）
 */
interface Props {
	connection: RoomConnectionState;
	now: number;
	/** これだけ更新が無ければ「止まっている」とみなす（ポーリングの間隔に合わせる） */
	staleAfterMs: number;
	/** 定期取得の間隔（「◯秒ごとに更新中」の文言に使う） */
	pollIntervalMs: number;
	reconnecting: boolean;
	onreconnect: () => void;
}
let { connection, now, staleAfterMs, pollIntervalMs, reconnecting, onreconnect }: Props = $props();

const phase = $derived(deriveRoomConnectionPhase(connection, now, staleAfterMs));
const label = $derived(phase === "polling" ? roomPollingLabel(pollIntervalMs) : ROOM_CONNECTION_PHASE_LABELS[phase]);
const tone = $derived(ROOM_CONNECTION_PHASE_TONES[phase]);
const needsAttention = $derived(shouldOfferManualReconnect(phase));
const lastUpdateLabel = $derived(formatRelativeTime(connection.lastSuccessAt, now));

// いまのフェーズになった時刻。一時的なフェーズ（定期取得・再接続中）は、これが数秒続くまで出さない
let phaseStart = $state<{ phase: RoomConnectionPhase | null; at: number }>({ phase: null, at: 0 });
$effect(() => {
	const current = phase;
	untrack(() => {
		if (phaseStart.phase !== current) phaseStart = { phase: current, at: Date.now() };
	});
});
const settled = $derived(
	!isTransientRoomConnectionPhase(phase) ||
		(phaseStart.phase === phase && now - phaseStart.at >= ROOM_CONNECTION_SETTLE_MS),
);
</script>

{#if (shouldShowRoomConnectionStatus(phase) && settled) || reconnecting}
	<div class="room-connection room-connection--{tone}">
		<span class="room-connection-status">
			<span class="room-connection-dot" aria-hidden="true"></span>
			<!-- 状態変化のみ読み上げる。毎秒変わる「最終更新」は live region に含めない -->
			<span class="room-connection-label" role="status" aria-live="polite" aria-atomic="true">{label}</span>
			{#if shouldShowRoomLastUpdate(phase)}
				<span class="room-connection-updated">最終更新 {lastUpdateLabel}</span>
			{/if}
		</span>
		<!-- リアルタイムでつながっている間は押す必要が無いので出さない（#432）。定期取得（polling）に
		     落ちたときはリアルタイムに戻せるよう出す（目立たせるのは要対応のときだけ） -->
		{#if needsAttention || reconnecting || phase === "polling"}
			<button
				type="button"
				class="room-connection-reconnect"
				class:room-connection-reconnect--attention={needsAttention}
				onclick={onreconnect}
				disabled={reconnecting}
				aria-label="再接続して最新の投稿を取得"
				title="再接続して最新の投稿を取得"
			>
				<span class="i-lucide-refresh-cw" class:room-connection-spin={reconnecting} aria-hidden="true"></span>
				<span>{reconnecting ? "再接続中" : "再接続"}</span>
			</button>
		{/if}
	</div>
{/if}

<style>
.room-connection {
	display: inline-flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px 10px;
	min-width: 0;
	font-size: 12px;
	line-height: 1.2;
	color: var(--color-text-muted);
}

.room-connection-status {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	min-width: 0;
}

.room-connection-dot {
	width: 8px;
	height: 8px;
	flex-shrink: 0;
	border-radius: 999px;
	corner-shape: round;
	background: var(--color-text-muted);
}

.room-connection--ok .room-connection-dot {
	background: #22c55e;
}

.room-connection--pending .room-connection-dot {
	background: #f59e0b;
	animation: room-connection-pulse 1.2s ease-in-out infinite;
}

.room-connection--warn .room-connection-dot {
	background: #f59e0b;
}

.room-connection--error .room-connection-dot {
	background: #ef4444;
}

.room-connection--warn .room-connection-label,
.room-connection--error .room-connection-label {
	color: var(--color-text);
	font-weight: 600;
}

.room-connection-updated {
	font-variant-numeric: tabular-nums;
	white-space: nowrap;
}

.room-connection-reconnect {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	min-height: 28px;
	padding: 4px 8px;
	border: 1px solid var(--color-border);
	/* 押すと何かが起きるボタンなので角丸（ピルは状態やタグの形。ux-guidelines「ボタンとタグの形」） */
	border-radius: var(--radius-sm);
	background: var(--color-surface);
	color: var(--color-text-muted);
	font: inherit;
	font-size: 12px;
	font-weight: 600;
	line-height: 1;
	cursor: pointer;
	transition:
		color 0.2s,
		border-color 0.2s,
		background-color 0.2s;
}

.room-connection-reconnect:hover:not(:disabled) {
	color: var(--color-text);
	border-color: var(--color-border-hover);
}

/* 指で押す端末では、見た目の高さは変えずに押せる高さだけ 40px に広げる */
@media (pointer: coarse) {
	.room-connection-reconnect {
		position: relative;
	}
	.room-connection-reconnect::after {
		content: "";
		position: absolute;
		inset: -6px 0;
	}
}

.room-connection-reconnect:disabled {
	cursor: default;
	opacity: 0.7;
}

.room-connection-reconnect--attention {
	color: var(--color-primary);
	border-color: color-mix(in srgb, var(--color-primary) 40%, transparent);
	background: color-mix(in srgb, var(--color-surface) 92%, var(--color-primary));
}

.room-connection-reconnect .i-lucide-refresh-cw {
	width: 14px;
	height: 14px;
	flex-shrink: 0;
}

.room-connection-spin {
	animation: room-connection-rotate 1s linear infinite;
}

@keyframes room-connection-pulse {
	0%,
	100% {
		opacity: 1;
	}
	50% {
		opacity: 0.35;
	}
}

@keyframes room-connection-rotate {
	to {
		transform: rotate(360deg);
	}
}

@media (prefers-reduced-motion: reduce) {
	.room-connection--pending .room-connection-dot,
	.room-connection-spin {
		animation: none;
	}
}
</style>
