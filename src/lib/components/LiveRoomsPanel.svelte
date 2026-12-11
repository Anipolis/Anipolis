<script lang="ts">
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import { LIVE_ROOM_STACK_LIMIT, liveRoomCountLabel, liveRoomSoonLabel, visibleLiveRoomCards } from "#lib/live-rooms.ts";
import { minuteNow } from "#lib/minute-clock.svelte.ts";
import type { LiveRoomCard } from "#lib/types.ts";
import LiveRoomPickerModal from "./LiveRoomPickerModal.svelte";

/**
 * ホームの右の列の「ライブ実況ルーム」。いま放送中のルームを、たたまずにカードで縦に積む。
 * 放送中のルームが無ければ何も出さない（トレンドが上に詰まる）
 */
interface Props {
	rooms: LiveRoomCard[];
}

let { rooms }: Props = $props();

// 開いたままでも、終わった放送は外し、始まったら「まもなく」が消える
const visible = $derived(visibleLiveRoomCards(rooms, minuteNow()));
const stacked = $derived(visible.slice(0, LIVE_ROOM_STACK_LIMIT));
const restCount = $derived(visible.length - stacked.length);

let pickerOpen = $state(false);
</script>

{#if visible.length > 0}
	<section class="trending-panel live-rooms-panel" aria-label="ライブ実況ルーム">
		<div class="trending-header">ライブ実況ルーム</div>
		<ul class="live-rooms-list">
			{#each stacked as room (room.id)}
				{@const soon = liveRoomSoonLabel(room, minuteNow())}
				{@const count = liveRoomCountLabel(room)}
				<li>
					<a href={room.href} class="live-room-card">
						{#if room.cover_url}
							<img
								src={coverThumbSrc(room.cover_url)}
								{@attach coverThumbFallback(room.cover_url)}
								alt=""
								class="live-room-cover"
							>
						{:else}
							<span class="live-room-cover live-room-cover--empty" aria-hidden="true"
								><span class="i-lucide-film"></span></span
							>
						{/if}
						<span class="live-room-info">
							<!-- 話数は作品名の続きとして読ませる（「星をめぐる旅 第7話」） -->
							<span
								class="live-room-title"
								title={room.label ? `${room.title} ${room.label}` : room.title}
							>
								{room.title}
								{#if room.label}
									<span class="live-room-ep">{room.label}</span>
								{/if}
							</span>
							{#if soon || count}
								<span class="live-room-sub">
									{#if soon}
										<span>{soon}</span>
									{/if}
									{#if count}
										<span>{count}</span>
									{/if}
								</span>
							{/if}
						</span>
					</a>
				</li>
			{/each}
		</ul>
		{#if restCount > 0}
			<button type="button" class="live-rooms-more" onclick={() => (pickerOpen = true)} aria-haspopup="dialog">
				ほか {restCount} 件を見る
			</button>
		{/if}
	</section>

	<LiveRoomPickerModal open={pickerOpen} rooms={pickerOpen ? visible : null} onclose={() => (pickerOpen = false)} />
{/if}

<style>
.live-rooms-panel {
	margin-bottom: 16px;
}
.live-rooms-list {
	margin: 0;
	padding: 12px 0 0;
	list-style: none;
}
.live-rooms-list > li {
	border-top: 1px solid var(--color-border);
}
/* カバーは枠の左端・上下いっぱいに置く（余白を取らず、その分だけ絵を大きく見せる） */
.live-room-card {
	display: flex;
	align-items: stretch;
	color: inherit;
	text-decoration: none;
	transition: background 0.15s;
}
.live-room-card:hover {
	background: var(--color-surface-hover);
}
.live-room-cover {
	display: block;
	flex-shrink: 0;
	width: 80px;
	aspect-ratio: 400 / 566;
	background: var(--color-surface-hover);
	object-fit: cover;
}
.live-room-cover--empty {
	display: flex;
	align-items: center;
	justify-content: center;
	color: var(--color-text-muted);
	font-size: 22px;
}
.live-room-info {
	display: flex;
	flex: 1;
	flex-direction: column;
	gap: 4px;
	min-width: 0;
	padding: 10px 12px;
}
/* 作品名と話数は4行まで。話数が後ろに付くので、長い題名でも話数まで見える行数にする */
.live-room-title {
	display: -webkit-box;
	overflow: hidden;
	color: var(--color-text);
	font-size: 14px;
	font-weight: 700;
	line-height: 1.3;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 4;
	line-clamp: 4;
}
/* 「第7話」の途中で折り返さない */
.live-room-ep {
	white-space: nowrap;
}
.live-room-sub {
	display: flex;
	flex-wrap: wrap;
	column-gap: 8px;
	color: var(--color-text-muted);
	font-size: 12px;
}
.live-rooms-more {
	display: block;
	width: 100%;
	min-height: 40px;
	padding: 8px 16px;
	border: 0;
	border-top: 1px solid var(--color-border);
	background: none;
	color: var(--color-text-secondary);
	font: inherit;
	font-size: 13px;
	font-weight: 700;
	text-align: left;
	cursor: pointer;
}
.live-rooms-more:hover {
	background: var(--color-surface-hover);
	color: var(--color-text);
}
</style>
