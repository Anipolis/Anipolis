import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const track = vi.hoisted(() => vi.fn());
vi.mock("#lib/analytics.ts", () => ({ track }));

import { startRoomVisit } from "./room-visit-analytics.ts";

const room = { room_kind: "episode_room", room_id: "r1", anime_id: "1", episode_number: 3, on_air: false } as const;

function pageEvent(type: string, persisted: boolean) {
	return Object.assign(new Event(type), { persisted });
}

let target: EventTarget;
beforeEach(() => {
	target = new EventTarget();
	vi.stubGlobal("window", target);
	track.mockClear();
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe("startRoomVisit", () => {
	it("入った・投稿した・出たを送り、出たときに滞在秒数と投稿数を付ける", () => {
		let now = 1_000;
		const visit = startRoomVisit(room, () => now);
		visit.posted();
		visit.posted();
		now += 95_400;
		visit.end();
		visit.end();
		expect(track.mock.calls).toEqual([
			["room_entered", room],
			["room_posted", room],
			["room_posted", room],
			["room_left", { ...room, stayed_seconds: 95, post_count: 2 }, { beacon: true }],
		]);
	});

	it("タブを閉じたら出たを送り、キャッシュから戻ったら入ったから数え直す", () => {
		let now = 0;
		const visit = startRoomVisit(room, () => now);
		visit.posted();
		now = 10_000;
		target.dispatchEvent(pageEvent("pagehide", true));
		now = 50_000;
		target.dispatchEvent(pageEvent("pageshow", true));
		now = 53_000;
		visit.end();
		expect(track.mock.calls.map(([name, props]) => [name, props.stayed_seconds, props.post_count])).toEqual([
			["room_entered", undefined, undefined],
			["room_posted", undefined, undefined],
			["room_left", 10, 1],
			["room_entered", undefined, undefined],
			["room_left", 3, 0],
		]);
	});

	it("end() のあとはページの出入りを拾わない", () => {
		const visit = startRoomVisit(room);
		visit.end();
		target.dispatchEvent(pageEvent("pageshow", true));
		target.dispatchEvent(pageEvent("pagehide", false));
		expect(track.mock.calls.map(([name]) => name)).toEqual(["room_entered", "room_left"]);
	});
});
