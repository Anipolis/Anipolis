import { describe, expect, it } from "vitest";
import type { BroadcastRoomOverride } from "#lib/types.ts";
import {
	type BroadcastEpisodeSlot,
	formatBroadcastOverrideEpisodeSummary,
	formatEpisodeSlotDisplay,
	generateBroadcastEpisodeSlots,
	inferEpisodeNumbersBackward,
	inferEpisodeNumbersForward,
	sessionEpisodeSlot,
} from "./broadcast-episodes";

function slot(date: string, start: number | null = null, label: string | null = null): BroadcastEpisodeSlot {
	return { date, start, end: start, label };
}

function override(partial: Partial<BroadcastRoomOverride> & { room_date: string }): BroadcastRoomOverride {
	return {
		anime_id: 1,
		is_cancelled: false,
		broadcast_time: null,
		duration_minutes: null,
		pre_open_minutes: null,
		post_close_minutes: null,
		episode_start: null,
		episode_end: null,
		episode_label: null,
		episode_count_increment: null,
		announcement_label: null,
		note: null,
		...partial,
	} as BroadcastRoomOverride;
}

describe("inferEpisodeNumbersBackward", () => {
	it("numbers pre-sync dates backward from the Syobocal anchor", () => {
		const slots = [slot("2026-07-07"), slot("2026-07-14"), slot("2026-07-21"), slot("2026-08-25", 8)];
		// 途中3週分は掲載していない想定（合成が全週返す実運用では連続になる）
		const mismatch = inferEpisodeNumbersBackward(slots, new Map());
		expect(slots.map((s) => s.start)).toEqual([5, 6, 7, 8]);
		// 最古が第1話にならない → leftoverとして検出される
		expect(mismatch).toEqual({ kind: "leftover", firstNumber: 5 });
	});

	it("reaches episode 1 cleanly for a continuous weekly run", () => {
		const slots = [
			slot("2026-07-07"),
			slot("2026-07-14"),
			slot("2026-07-21"),
			slot("2026-07-28"),
			slot("2026-08-04"),
			slot("2026-08-11"),
			slot("2026-08-18"),
			slot("2026-08-25", 8),
		];
		expect(inferEpisodeNumbersBackward(slots, new Map())).toBeNull();
		expect(slots.map((s) => s.start)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
	});

	it("respects recap overrides (no number, no count) and explicit episode ranges", () => {
		const overrides = new Map<string, BroadcastRoomOverride>([
			["2026-07-21", override({ room_date: "2026-07-21", episode_count_increment: 0, episode_label: "総集編" })],
			["2026-07-14", override({ room_date: "2026-07-14", episode_start: 2, episode_end: 3 })],
		]);
		const slots = [
			slot("2026-07-07"),
			slot("2026-07-14"),
			slot("2026-07-21", null, "総集編"),
			slot("2026-07-28"),
			slot("2026-08-04", 5),
		];
		expect(inferEpisodeNumbersBackward(slots, overrides)).toBeNull();
		expect(slots.map((s) => [s.start, s.end])).toEqual([
			[1, 1],
			[2, 3],
			[null, null],
			[4, 4],
			[5, 5],
		]);
	});

	it("flags underflow when there are more dates than episodes", () => {
		const slots = [slot("2026-07-07"), slot("2026-07-14"), slot("2026-07-21"), slot("2026-07-28", 2)];
		const mismatch = inferEpisodeNumbersBackward(slots, new Map());
		expect(mismatch).toEqual({ kind: "underflow", date: "2026-07-14" });
		expect(slots.map((s) => s.start)).toEqual([null, null, 1, 2]);
	});
});

describe("inferEpisodeNumbersForward", () => {
	it("numbers from episode 1 respecting recap and marathon overrides", () => {
		const overrides = new Map<string, BroadcastRoomOverride>([
			["2026-07-14", override({ room_date: "2026-07-14", episode_count_increment: 0, episode_label: "総集編" })],
			["2026-07-21", override({ room_date: "2026-07-21", episode_start: 2, episode_end: 3 })],
		]);
		const slots = [
			slot("2026-07-07"),
			slot("2026-07-14", null, "総集編"),
			slot("2026-07-21"),
			slot("2026-07-28"),
			slot("2026-08-04"),
		];
		const last = inferEpisodeNumbersForward(slots, overrides);
		expect(slots.map((s) => [s.start, s.end])).toEqual([
			[1, 1],
			[null, null],
			[2, 3],
			[4, 4],
			[5, 5],
		]);
		expect(last).toBe(5);
	});

	it("does not consume counts for slots that already carry a label", () => {
		const slots = [slot("2026-07-07"), slot("2026-07-14", null, "特番"), slot("2026-07-21")];
		expect(inferEpisodeNumbersForward(slots, new Map())).toBe(2);
		expect(slots.map((s) => s.start)).toEqual([1, null, 2]);
	});
});

describe("sessionEpisodeSlot", () => {
	it("uses the Syobocal episode when there is no override", () => {
		expect(sessionEpisodeSlot("2026-07-07", 10, undefined)).toEqual(slot("2026-07-07", 10));
	});

	it("adds the override label to the Syobocal episode (#102)", () => {
		const recap = override({ room_date: "2026-07-07", episode_label: "特別編" });
		expect(sessionEpisodeSlot("2026-07-07", 10, recap)).toEqual(slot("2026-07-07", 10, "特別編"));
	});

	it("shows the marathon range when it contains the Syobocal episode (#748)", () => {
		const marathon = override({ room_date: "2026-07-07", episode_start: 1, episode_end: 3 });
		for (const sessionEpisode of [1, 2, 3]) {
			const result = sessionEpisodeSlot("2026-07-07", sessionEpisode, marathon);
			expect(result).toEqual({ date: "2026-07-07", start: 1, end: 3, label: null });
			expect(formatEpisodeSlotDisplay(result, "12")).toEqual({
				episode: "第1話〜第3話",
				total: null,
				marathon: "一挙放送",
				label: null,
			});
		}
	});

	it("keeps the Syobocal episode when it is outside the override range", () => {
		const marathon = override({ room_date: "2026-07-07", episode_start: 1, episode_end: 3 });
		expect(sessionEpisodeSlot("2026-07-07", 7, marathon)).toEqual(slot("2026-07-07", 7));
	});

	it("keeps the Syobocal episode for a single-episode override", () => {
		const single = override({ room_date: "2026-07-07", episode_start: 5, episode_end: 5, episode_label: "特別編" });
		expect(sessionEpisodeSlot("2026-07-07", 4, single)).toEqual(slot("2026-07-07", 4, "特別編"));
	});
});

describe("formatEpisodeSlotDisplay", () => {
	it("writes a single episode as 第N話 with the total when known", () => {
		expect(formatEpisodeSlotDisplay(slot("2026-07-07", 10), "20")).toEqual({
			episode: "第10話",
			total: "全20話",
			marathon: null,
			label: null,
		});
	});

	it("uses the same 第N話 form when the total is unknown (no #245)", () => {
		expect(formatEpisodeSlotDisplay(slot("2026-07-07", 245), null)).toEqual({
			episode: "第245話",
			total: null,
			marathon: null,
			label: null,
		});
	});

	it("drops the total when the number exceeds it (#246)", () => {
		expect(formatEpisodeSlotDisplay(slot("2026-07-07", 22), "13").total).toBeNull();
		expect(formatEpisodeSlotDisplay(slot("2026-07-07", 3), "不明").total).toBeNull();
	});

	it("shows a marathon as 一挙放送 plus the range, without the total", () => {
		const display = formatEpisodeSlotDisplay({ date: "2026-07-07", start: 1, end: 3, label: null }, "12");
		expect(display).toEqual({ episode: "第1話〜第3話", total: null, marathon: "一挙放送", label: null });
	});

	it("keeps the label for unnumbered slots", () => {
		expect(formatEpisodeSlotDisplay(slot("2026-07-07", null, "総集編"), "12")).toEqual({
			episode: null,
			total: null,
			marathon: null,
			label: "総集編",
		});
	});

	it("keeps the label together with an explicit episode range (#102)", () => {
		const overrides = [
			override({ room_date: "2026-07-14", episode_start: 5, episode_end: 5, episode_label: "特別編" }),
		];
		const slots = generateBroadcastEpisodeSlots({
			airedFrom: "2026-07-07",
			airedTo: null,
			broadcastDay: 2,
			broadcastTime: "23:00",
			episodeCount: "12",
			overrides,
			today: new Date("2026-07-14T00:00:00"),
		});
		const target = slots.find((item) => item.date === "2026-07-14");
		expect(target).toBeDefined();
		expect(formatEpisodeSlotDisplay(target as BroadcastEpisodeSlot, "12")).toEqual({
			episode: "第5話",
			total: "全12話",
			marathon: null,
			label: "特別編",
		});
		// ルームのログ・管理画面の書き方と同じ「第5話」
		expect(formatBroadcastOverrideEpisodeSummary(overrides[0] as BroadcastRoomOverride)).toBe("第5話 特別編");
	});
});
