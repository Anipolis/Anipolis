import { mount, tick, unmount } from "svelte";
import { afterEach, describe, expect, it } from "vitest";
import type { LiveRoomCard } from "#lib/types.ts";
import LiveRoomsPanel from "./LiveRoomsPanel.svelte";
import LiveRoomsStrip from "./LiveRoomsStrip.svelte";

const minutes = (value: number) => new Date(Date.now() + value * 60_000).toISOString();

function cards(count: number): LiveRoomCard[] {
	return Array.from({ length: count }, (_, index) => ({
		id: `s${index}`,
		anime_id: String(index + 1),
		title: `作品${index + 1}`,
		cover_url: null,
		href: `/rooms/anime/${index + 1}/ep/1`,
		label: "第1話",
		scheduled_at: minutes(-10),
		ends_at: minutes(20),
		post_count: 100 - index,
		in_mylist: false,
	}));
}

let component: ReturnType<typeof mount> | null = null;
afterEach(async () => {
	if (component) await unmount(component);
	component = null;
	document.body.innerHTML = "";
});

async function render(Component: typeof LiveRoomsPanel | typeof LiveRoomsStrip, rooms: LiveRoomCard[]) {
	const target = document.body.appendChild(document.createElement("div"));
	component = mount(Component, { target, props: { rooms } });
	await tick();
	return target;
}

describe("ホームの右の列のライブ実況ルーム", () => {
	it("放送中のルームが無ければ、何も出さない", async () => {
		const target = await render(LiveRoomsPanel, []);
		expect(target.querySelector(".live-rooms-panel")).toBeNull();
		expect(target.textContent?.trim()).toBe("");
	});

	it("終わった放送だけなら、何も出さない", async () => {
		const [ended] = cards(1);
		const target = await render(LiveRoomsPanel, [{ ...(ended as LiveRoomCard), ends_at: minutes(-1) }]);
		expect(target.querySelector(".live-rooms-panel")).toBeNull();
	});

	it("3件まではたたまずに積み、ルームへ直接入るリンクにする", async () => {
		const target = await render(LiveRoomsPanel, cards(3));
		const links = [...target.querySelectorAll<HTMLAnchorElement>(".live-room-card")];
		expect(links.map((link) => link.getAttribute("href"))).toEqual([
			"/rooms/anime/1/ep/1",
			"/rooms/anime/2/ep/1",
			"/rooms/anime/3/ep/1",
		]);
		// 話数は作品名の続き。「放送中」「参加」は出さない（並ぶのは放送中のルームで、カード全体がリンク）
		expect(links[0]?.querySelector(".live-room-title")?.textContent?.replace(/\s+/g, " ").trim()).toBe(
			"作品1 第1話",
		);
		expect(links[0]?.textContent).toContain("100件の投稿");
		expect(links[0]?.textContent).not.toContain("放送中");
		expect(links[0]?.textContent).not.toContain("参加");
		expect(links[0]?.classList.contains("live-room-card--on-air")).toBe(true);
	});

	it("始まる前の5分は青い枠にせず、「まもなく」と開始時刻を出す", async () => {
		const [soon] = cards(1);
		const target = await render(LiveRoomsPanel, [{ ...(soon as LiveRoomCard), scheduled_at: minutes(3) }]);
		const link = target.querySelector(".live-room-card");
		expect(link?.classList.contains("live-room-card--on-air")).toBe(false);
		expect(link?.querySelector(".live-room-sub")?.textContent).toMatch(/まもなく \d{2}:\d{2}/);
		expect(target.querySelector(".live-rooms-more")).toBeNull();
	});

	it("4件以上は3件だけ積み、残りは一覧で開く", async () => {
		const target = await render(LiveRoomsPanel, cards(5));
		expect(target.querySelectorAll(".live-room-card")).toHaveLength(3);
		const more = target.querySelector<HTMLButtonElement>(".live-rooms-more");
		expect(more?.textContent?.trim()).toBe("ほか 2 件を見る");
		more?.click();
		await tick();
		expect(
			document.querySelectorAll(".live-room-picker-modal .anime-row, .live-room-picker-modal a"),
		).not.toHaveLength(0);
	});
});

describe("タイムラインの上のライブ実況ルームの帯", () => {
	it("放送中のルームが無ければ、何も出さない", async () => {
		const target = await render(LiveRoomsStrip, []);
		expect(target.querySelector(".live-strip")).toBeNull();
	});

	it("あるだけ横に並べる（上限なし）", async () => {
		const target = await render(LiveRoomsStrip, cards(5));
		expect(target.querySelectorAll(".live-strip-item")).toHaveLength(5);
		const first = target.querySelector(".live-strip-item");
		expect(first?.querySelector(".live-strip-head")?.textContent?.replace(/\s+/g, " ").trim()).toBe("作品1 第1話");
		expect(first?.querySelector(".live-strip-sub")?.textContent?.trim()).toBe("100件の投稿");
		expect(first?.classList.contains("live-strip-item--on-air")).toBe(true);
	});

	it("始まる前の5分だけ「まもなく」と開始時刻を出す", async () => {
		const [soon] = cards(1);
		const target = await render(LiveRoomsStrip, [{ ...(soon as LiveRoomCard), scheduled_at: minutes(3) }]);
		expect(target.querySelector(".live-strip-sub")?.textContent).toMatch(/^まもなく \d{2}:\d{2} · 100件の投稿$/);
		expect(target.querySelector(".live-strip-item--on-air")).toBeNull();
	});
});
