<script lang="ts">
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import { isLiveRoomOnAir, liveRoomCountLabel, liveRoomSoonLabel, visibleLiveRoomCards } from "#lib/live-rooms.ts";
import { minuteNow } from "#lib/minute-clock.svelte.ts";
import type { LiveRoomCard } from "#lib/types.ts";

/**
 * 右の列が出ない幅（スマホなど）で、タイムラインのいちばん上に出す「いま放送中のルーム」の帯。
 * 横に並べて、多ければ横にスクロールする（縦に積むとタイムラインを押し下げる）。無ければ何も出さない
 */
interface Props {
	rooms: LiveRoomCard[];
}

let { rooms }: Props = $props();

const visible = $derived(visibleLiveRoomCards(rooms, minuteNow()));
</script>

{#if visible.length > 0}
	<nav class="live-strip" aria-label="ライブ実況ルーム">
		<ul class="live-strip-list">
			{#each visible as room (room.id)}
				{@const now = minuteNow()}
				{@const soon = liveRoomSoonLabel(room, now)}
				{@const count = liveRoomCountLabel(room)}
				<li>
					<a
						href={room.href}
						class="live-strip-item"
						class:live-strip-item--on-air={isLiveRoomOnAir(room, now)}
					>
						{#if room.cover_url}
							<img
								src={coverThumbSrc(room.cover_url)}
								{@attach coverThumbFallback(room.cover_url)}
								alt=""
								class="live-strip-cover"
							>
						{:else}
							<span class="live-strip-cover live-strip-cover--empty" aria-hidden="true"
								><span class="i-lucide-film"></span></span
							>
						{/if}
						<span class="live-strip-info">
							<!-- 作品名が長くて切れても、後ろの話数は残す -->
							<span class="live-strip-head">
								<span class="live-strip-title">{room.title}</span>
								{#if room.label}
									<span class="live-strip-ep">{room.label}</span>
								{/if}
							</span>
							{#if soon || count}
								<span class="live-strip-sub">{[soon, count].filter(Boolean).join(" · ")}</span>
							{/if}
						</span>
					</a>
				</li>
			{/each}
		</ul>
	</nav>
{/if}

<style>
/* 右の列（ライブ実況ルームのカード）が出る幅では出さない。app.css の .sidebar-column を隠す幅と合わせる */
.live-strip {
	display: none;
}
@media (max-width: 1160px) {
	.live-strip {
		display: block;
		border-bottom: 1px solid var(--color-border);
	}
}
.live-strip-list {
	display: flex;
	gap: 8px;
	margin: 0;
	padding: 10px 12px;
	overflow-x: auto;
	list-style: none;
	scroll-snap-type: x proximity;
	scrollbar-width: none;
}
.live-strip-list::-webkit-scrollbar {
	display: none;
}
.live-strip-list > li {
	flex: 0 0 auto;
	scroll-snap-align: start;
}
/* 1件だけなら幅いっぱい、複数なら次の1件が少し見える幅にして、横に続きがあると分かるようにする */
.live-strip-list > li:only-child {
	flex: 1 1 auto;
	min-width: 0;
}
.live-strip-item {
	display: flex;
	align-items: stretch;
	gap: 10px;
	width: min(72vw, 280px);
	min-height: 56px;
	padding: 5px 12px 5px 5px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	background: var(--color-surface);
	color: inherit;
	text-decoration: none;
}
.live-strip-list > li:only-child .live-strip-item {
	width: auto;
}
/* いま放送中のルームは青い枠（右の列のカードと同じ）。枠を太くした分だけ内側の余白を減らす */
.live-strip-item--on-air {
	padding: 4px 11px 4px 4px;
	border: 2px solid var(--color-accent);
}
.live-strip-item:hover {
	background: var(--color-surface-hover);
}
.live-strip-cover {
	display: block;
	flex-shrink: 0;
	width: 36px;
	aspect-ratio: 400 / 566;
	border-radius: calc(var(--radius-sm) - 6px);
	background: var(--color-surface-hover);
	object-fit: cover;
}
.live-strip-cover--empty {
	display: flex;
	align-items: center;
	justify-content: center;
	color: var(--color-text-muted);
	font-size: 14px;
}
.live-strip-info {
	display: flex;
	flex: 1;
	flex-direction: column;
	justify-content: center;
	gap: 2px;
	min-width: 0;
}
.live-strip-head {
	display: flex;
	gap: 6px;
	min-width: 0;
	color: var(--color-text);
	font-size: 14px;
	font-weight: 700;
}
.live-strip-ep {
	flex-shrink: 0;
	max-width: 50%;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.live-strip-title,
.live-strip-sub {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.live-strip-sub {
	color: var(--color-text-muted);
	font-size: 12px;
}
</style>
