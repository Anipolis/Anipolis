<script lang="ts">
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import {
	isLiveRoomOnAir,
	LIVE_ROOM_STACK_LIMIT,
	liveRoomCountLabel,
	liveRoomSoonLabel,
	visibleLiveRoomCards,
} from "#lib/live-rooms.ts";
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

/**
 * 作品名が長くて話数まで入りきらないときは、話数を自分の行に分けて必ず残す
 * （作品名は3行で切り、4行目に話数）。入りきるかは実際の折り返しで決まるので、描いてから測る
 */
const SPLIT_CLASS = "live-room-title--split";
// 行の高さの端数で 1px ずれることがある。あふれるときは1行（18px）以上の差になる
const ROUNDING_SLACK = 4;
function keepEpisodeVisible(element: HTMLElement) {
	let lastWidth = -1;
	const measure = () => {
		element.classList.remove(SPLIT_CLASS);
		element.classList.toggle(SPLIT_CLASS, element.scrollHeight > element.clientHeight + ROUNDING_SLACK);
	};
	measure();
	// 幅が変わったとき（文字の折り返しが変わる）と、フォントが読めたときに測り直す
	const observer = new ResizeObserver(([entry]) => {
		const width = Math.round(entry?.contentRect.width ?? 0);
		if (width === lastWidth) return;
		lastWidth = width;
		measure();
	});
	observer.observe(element);
	let alive = true;
	void document.fonts?.ready.then(() => {
		if (alive) measure();
	});
	return () => {
		alive = false;
		observer.disconnect();
	};
}
</script>

{#if visible.length > 0}
	<section class="trending-panel live-rooms-panel" aria-label="ライブ実況ルーム">
		<div class="trending-header">ライブ実況ルーム</div>
		<ul class="live-rooms-list">
			{#each stacked as room (room.id)}
				{@const now = minuteNow()}
				{@const soon = liveRoomSoonLabel(room, now)}
				{@const count = liveRoomCountLabel(room)}
				<li>
					<a
						href={room.href}
						class="live-room-card"
						class:live-room-card--on-air={isLiveRoomOnAir(room, now)}
					>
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
								{@attach keepEpisodeVisible}
							>
								<span class="live-room-name">{room.title}</span>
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
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin: 0;
	padding: 12px 0 0;
	list-style: none;
}
/* 1枚ずつ枠で囲む。カバーは枠の内側いっぱいに置き、文字の左右に余白を取らない分だけ絵を大きくする */
.live-room-card {
	display: flex;
	align-items: stretch;
	gap: 10px;
	padding: 6px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	color: inherit;
	text-decoration: none;
	transition: background 0.15s;
}
/* いま放送中のルームは青い枠（ホームの色に合わせ、ライブらしく見せる。赤は「放送中」の文字と組で使う）。
   始まる前の5分は灰色の枠のまま。
   枠を 2px に太くした分だけ内側の余白を減らし、中身の位置と大きさは変えない */
.live-room-card--on-air {
	padding: 5px;
	border: 2px solid var(--color-accent);
}
.live-room-card:hover {
	background: var(--color-surface-hover);
}
.live-room-cover {
	display: block;
	flex-shrink: 0;
	width: 72px;
	aspect-ratio: 400 / 566;
	border-radius: calc(var(--radius-sm) - 7px);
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
	padding: 4px 6px 4px 0;
}
/* 作品名と話数は合わせて4行まで */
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
/* 4行に入りきらないとき（keepEpisodeVisible が付ける）: 作品名を3行で切り、話数を4行目に残す */
.live-room-title:global(.live-room-title--split) {
	display: block;
}
.live-room-title:global(.live-room-title--split) .live-room-name {
	display: -webkit-box;
	overflow: hidden;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 3;
	line-clamp: 3;
}
.live-room-title:global(.live-room-title--split) .live-room-ep {
	display: block;
	overflow: hidden;
	text-overflow: ellipsis;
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
	margin-top: 4px;
	padding: 8px 16px;
	border: 0;
	border-radius: var(--radius-sm);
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
