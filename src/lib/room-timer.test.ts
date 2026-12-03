import { describe, expect, it } from "vitest";
import { formatHMS, roomStatus, roomTimerLabel } from "./room-timer.ts";
import type { RoomAiring } from "./types.ts";

const HOUR = 60 * 60 * 1000;
const now = Date.parse("2026-12-04T12:00:00.000Z");
const base = { now, opensAtKnown: true, liveAiring: null } as const;

describe("roomStatus", () => {
	it("開場前・受付中・終了を分ける", () => {
		expect(roomStatus(now, now + 1, now + 2)).toBe("not_open");
		expect(roomStatus(now, now, now + 1)).toBe("open");
		expect(roomStatus(now, now - 2, now)).toBe("ended");
	});
});

describe("formatHMS", () => {
	it("時:分:秒にそろえる", () => {
		expect(formatHMS(2 * HOUR + 3 * 60 * 1000 + 4500)).toBe("02:03:04");
	});
});

describe("roomTimerLabel", () => {
	it("作品ルームはいつでも投稿できる", () => {
		expect(roomTimerLabel({ ...base, kind: "global", openMs: 0, scheduledMs: 0, closeMs: Infinity })).toBe(
			"作品ルームはいつでも投稿できます",
		);
	});

	it("話数ルームの開場前は、24時間を切ったら残り時間、それより先なら日時（日本時間）", () => {
		const near = roomTimerLabel({
			...base,
			kind: "episode_room",
			openMs: now + 2 * HOUR,
			scheduledMs: 0,
			closeMs: Infinity,
		});
		expect(near).toBe("投稿受付まで 02:00:00");
		const far = roomTimerLabel({
			...base,
			kind: "episode_room",
			openMs: now + 72 * HOUR,
			scheduledMs: 0,
			closeMs: Infinity,
		});
		expect(far).toBe("12/7(月) 21:00から投稿できます");
		const unknown = roomTimerLabel({
			...base,
			kind: "episode_room",
			opensAtKnown: false,
			openMs: now + HOUR,
			scheduledMs: 0,
			closeMs: Infinity,
		});
		expect(unknown).toBe("まだ放送されていません");
	});

	it("話数ルームの放送枠の中では、放送開始までの残り時間と、始まったら実況中を出す", () => {
		const airing = {
			id: "a",
			airing_kind: "first",
			scheduled_at: new Date(now + 5 * 60 * 1000).toISOString(),
			posting_opens_at: new Date(now - 10 * 60 * 1000).toISOString(),
			ends_at: new Date(now + HOUR).toISOString(),
			channel_name: null,
		} as unknown as RoomAiring;
		const room = { ...base, kind: "episode_room", openMs: now - HOUR, scheduledMs: 0, closeMs: Infinity } as const;
		expect(roomTimerLabel({ ...room, liveAiring: airing })).toBe("放送開始まで 00:05:00");
		expect(roomTimerLabel({ ...room, now: now + 10 * 60 * 1000, liveAiring: airing })).toContain("の実況中");
		expect(roomTimerLabel(room)).toBe("いつでも実況・感想を投稿できます");
	});

	it("放送ルームは開場まで・放送開始まで・投稿終了まで・終了", () => {
		const room = {
			...base,
			kind: "episode" as const,
			openMs: now + HOUR,
			scheduledMs: now + 2 * HOUR,
			closeMs: now + 3 * HOUR,
		};
		expect(roomTimerLabel(room)).toBe("開場まで 01:00:00");
		expect(roomTimerLabel({ ...room, now: now + 90 * 60 * 1000 })).toBe("放送開始まで 00:30:00");
		expect(roomTimerLabel({ ...room, now: now + 150 * 60 * 1000 })).toBe("投稿終了まで 00:30:00");
		expect(roomTimerLabel({ ...room, now: now + 4 * HOUR })).toBe("このルームは終了しました");
		expect(roomTimerLabel({ ...room, openMs: now + 30 * HOUR })).toBe("12/6(日) 03:00に開場");
	});
});
