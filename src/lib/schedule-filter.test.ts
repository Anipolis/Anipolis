import { describe, expect, it } from "vitest";
import {
	isOnScheduleMylist,
	parseScheduleFilter,
	SCHEDULE_FILTER_COOKIE,
	scheduleFilterCookie,
} from "./schedule-filter.ts";

describe("parseScheduleFilter", () => {
	it("mylist だけを絞り込みとして読む", () => {
		expect(parseScheduleFilter("mylist")).toBe("mylist");
	});

	it("値なし・知らない値は「すべて」にする", () => {
		expect(parseScheduleFilter(undefined)).toBe("all");
		expect(parseScheduleFilter(null)).toBe("all");
		expect(parseScheduleFilter("")).toBe("all");
		expect(parseScheduleFilter("watching")).toBe("all");
	});
});

describe("isOnScheduleMylist", () => {
	it("マイリストに無い作品は出さない", () => {
		expect(isOnScheduleMylist(null)).toBe(false);
		expect(isOnScheduleMylist(undefined)).toBe(false);
	});

	it("視聴中・視聴予定・一時中断・視聴済みは出す", () => {
		for (const status of ["watching", "plan_to_watch", "on_hold", "completed"] as const) {
			expect(isOnScheduleMylist({ status })).toBe(true);
		}
	});

	it("視聴中止は出さない", () => {
		expect(isOnScheduleMylist({ status: "dropped" })).toBe(false);
	});
});

describe("scheduleFilterCookie", () => {
	it("「マイリスト」は1年覚える", () => {
		expect(scheduleFilterCookie("mylist", true)).toBe(
			`${SCHEDULE_FILTER_COOKIE}=mylist; Max-Age=31536000; Path=/schedule; SameSite=Lax; Secure`,
		);
	});

	it("「すべて」は覚えずに消す", () => {
		expect(scheduleFilterCookie("all", true)).toBe(
			`${SCHEDULE_FILTER_COOKIE}=; Max-Age=0; Path=/schedule; SameSite=Lax; Secure`,
		);
	});

	it("http（手元の開発）では Secure を付けない", () => {
		expect(scheduleFilterCookie("mylist", false)).not.toContain("Secure");
	});
});
