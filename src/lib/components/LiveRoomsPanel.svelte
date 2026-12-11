<script lang="ts">
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import { isLiveRoomOnAir, LIVE_ROOM_STACK_LIMIT, liveRoomStatusLabel, visibleLiveRoomCards } from "#lib/live-rooms.ts";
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

// 開いたままでも、終わった放送は外し、「まもなく」は「放送中」に変わる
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
				{@const now = minuteNow()}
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
							<span class="live-room-title">{room.title}</span>
							<span class="live-room-sub">
								<span
									class="live-room-status"
									class:live-room-status--on-air={isLiveRoomOnAir(room, now)}
								>
									{liveRoomStatusLabel(room, now)}
								</span>
								{#if room.label}
									· {room.label}
								{/if}
							</span>
							<span class="live-room-foot">
								<span class="live-room-count">
									{#if room.post_count != null}
										{room.post_count.toLocaleString("ja-JP")}件
									{/if}
								</span>
								<!-- カード全体がリンク。ボタンの形は「ここから入れる」と分かるための見た目 -->
								<span class="live-room-join" aria-hidden="true">参加</span>
							</span>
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
	padding: 8px 0 0;
	list-style: none;
}
.live-room-card {
	display: flex;
	align-items: flex-start;
	gap: 12px;
	padding: 10px 16px;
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
	width: 56px;
	aspect-ratio: 400 / 566;
	border-radius: var(--radius-xs);
	background: var(--color-surface-hover);
	object-fit: cover;
}
.live-room-cover--empty {
	display: flex;
	align-items: center;
	justify-content: center;
	color: var(--color-text-muted);
	font-size: 18px;
}
.live-room-info {
	display: flex;
	flex: 1;
	flex-direction: column;
	gap: 2px;
	min-width: 0;
}
/* 作品名は2行まで。何の放送かが一番の手がかりなので、1行で切らない */
.live-room-title {
	display: -webkit-box;
	overflow: hidden;
	color: var(--color-text);
	font-size: 14px;
	font-weight: 700;
	line-height: 1.35;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	line-clamp: 2;
}
.live-room-sub {
	overflow: hidden;
	color: var(--color-text-muted);
	font-size: 12px;
	text-overflow: ellipsis;
	white-space: nowrap;
}
/* 右の列は狭い（240px）ので、投稿数と「参加」は文字の下の段に置く */
.live-room-foot {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	margin-top: 4px;
}
.live-room-count {
	color: var(--color-text-muted);
	font-size: 12px;
}
/* ルームの見出しの「放送中」と同じ赤 */
.live-room-status--on-air {
	color: var(--color-danger);
	font-weight: 700;
}
/* 青は「投稿する」だけなので、灰色の枠にする（カードを積んでも青が並ばない） */
.live-room-join {
	flex-shrink: 0;
	padding: 3px 12px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	color: var(--color-text);
	font-size: 13px;
	font-weight: 700;
}
.live-room-card:hover .live-room-join {
	background: var(--color-surface);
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
