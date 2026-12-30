import { describe, expect, it } from "vitest";
import {
	GUEST_BOTTLE_DAILY_LIMIT,
	GUEST_BOTTLE_SEEN_LIMIT,
	guestBottleRemaining,
	parseGuestBottleState,
	recordGuestBottle,
} from "#lib/exchange-guest.ts";

// 日本時間の 2026-12-30 12:00
const noon = new Date("2026-12-30T03:00:00Z");
// 日本時間の 2026-12-31 00:30（UTC ではまだ 12/30）
const afterMidnight = new Date("2026-12-30T15:30:00Z");

describe("未ログインのアニメボトルの回数", () => {
	it("何も保存されていなければ、今日の分は 0 本から始まる", () => {
		const state = parseGuestBottleState(null, noon);
		expect(state).toEqual({ day: "2026-12-30", count: 0, seen: [] });
		expect(guestBottleRemaining(state, noon)).toBe(GUEST_BOTTLE_DAILY_LIMIT);
	});

	it("流すたびに回数が増え、届いた作品を覚える", () => {
		let state = parseGuestBottleState(null, noon);
		state = recordGuestBottle(state, "100", noon);
		state = recordGuestBottle(state, "200", noon);
		expect(state).toEqual({ day: "2026-12-30", count: 2, seen: ["100", "200"] });
		expect(guestBottleRemaining(state, noon)).toBe(GUEST_BOTTLE_DAILY_LIMIT - 2);
	});

	it("上限まで流したら、残りは 0 本（負の数にしない）", () => {
		let state = parseGuestBottleState(null, noon);
		for (let i = 0; i < GUEST_BOTTLE_DAILY_LIMIT + 2; i++) state = recordGuestBottle(state, String(i), noon);
		expect(guestBottleRemaining(state, noon)).toBe(0);
	});

	it("日本時間で日が変わったら回数を数え直し、届いた作品は覚えたままにする", () => {
		const saved = JSON.stringify({ day: "2026-12-30", count: 3, seen: ["100"] });
		const state = parseGuestBottleState(saved, afterMidnight);
		expect(state).toEqual({ day: "2026-12-31", count: 0, seen: ["100"] });
		expect(guestBottleRemaining(state, afterMidnight)).toBe(GUEST_BOTTLE_DAILY_LIMIT);
		// 読み直さずに使い続けても、日が変われば残りは戻る
		expect(guestBottleRemaining({ day: "2026-12-30", count: 3, seen: [] }, afterMidnight)).toBe(
			GUEST_BOTTLE_DAILY_LIMIT,
		);
		expect(recordGuestBottle({ day: "2026-12-30", count: 3, seen: [] }, "7", afterMidnight).count).toBe(1);
	});

	it("壊れた値・数字でない ID は捨てる", () => {
		expect(parseGuestBottleState("{", noon).count).toBe(0);
		expect(parseGuestBottleState("null", noon).seen).toEqual([]);
		const state = parseGuestBottleState(
			JSON.stringify({ day: "2026-12-30", count: -5, seen: ["1", "../x", 3, "22"] }),
			noon,
		);
		expect(state).toEqual({ day: "2026-12-30", count: 0, seen: ["1", "22"] });
	});

	it("同じ作品は1つにまとめ、覚える数に上限を付ける", () => {
		let state = parseGuestBottleState(null, noon);
		for (let i = 0; i < GUEST_BOTTLE_SEEN_LIMIT + 5; i++) state = recordGuestBottle(state, String(i), noon);
		state = recordGuestBottle(state, "10", noon);
		expect(state.seen).toHaveLength(GUEST_BOTTLE_SEEN_LIMIT);
		expect(state.seen.at(-1)).toBe("10");
		expect(state.seen.filter((id) => id === "10")).toHaveLength(1);
	});
});
