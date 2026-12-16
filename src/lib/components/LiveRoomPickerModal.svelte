<script lang="ts">
import { liveRoomMeta } from "#lib/live-rooms.ts";
import { minuteNow } from "#lib/minute-clock.svelte.ts";
import type { LiveRoomCard } from "#lib/types.ts";
import AnimeRow from "./AnimeRow.svelte";
import Modal from "./Modal.svelte";
import ModalHeader from "./ModalHeader.svelte";

type Props = {
	open: boolean;
	rooms: LiveRoomCard[] | null;
	loadError?: boolean;
	onclose: () => void;
};

let { open, rooms, loadError = false, onclose }: Props = $props();
</script>

{#if open}
	<Modal {onclose} labelledby="live-room-picker-title">
		<div class="anime-search-modal live-room-picker-modal">
			<div class="live-room-picker-header">
				<ModalHeader id="live-room-picker-title" title="ライブ実況ルームを選択" {onclose} />
			</div>
			<div class="anime-search-results">
				{#if rooms === null}
					<p class="anime-search-empty">読み込み中…</p>
				{:else if loadError}
					<p class="anime-search-empty">ライブ実況ルームを読み込めませんでした</p>
				{:else if rooms.length === 0}
					<p class="anime-search-empty">いま放送中のルームはありません</p>
				{:else}
					{#each rooms as room (room.id)}
						<AnimeRow
							href={room.href}
							coverUrl={room.cover_url}
							title={room.title}
							meta={liveRoomMeta(room, minuteNow())}
							onclick={onclose}
						/>
					{/each}
				{/if}
			</div>
		</div>
	</Modal>
{/if}

<style>
.live-room-picker-modal {
	width: min(480px, calc(100vw - 32px));
	max-height: min(76vh, 620px);
	background: var(--color-surface);
	border: 1px solid var(--color-border);
	box-shadow: 0 24px 80px rgba(0, 0, 0, 0.56);
}

.live-room-picker-header,
.live-room-picker-modal .anime-search-results {
	background: var(--color-surface);
}

@media (max-width: 640px) {
	.live-room-picker-modal {
		max-height: min(82vh, 620px);
	}
}
</style>
