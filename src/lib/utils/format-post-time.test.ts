import { describe, expect, it } from "vitest";
import { formatPostDateTime, formatRelativeTime } from "./format";

describe("投稿の時刻", () => {
	const now = new Date("2026-10-21T15:30:00Z"); // JST 10/22 00:30
	it("7 日未満は経過で出す", () => {
		expect(formatRelativeTime("2026-10-21T15:30:00Z", now)).toBe("たった今");
		expect(formatRelativeTime("2026-10-21T15:29:30Z", now)).toBe("30秒前");
		expect(formatRelativeTime("2026-10-21T15:03:00Z", now)).toBe("27分前");
		expect(formatRelativeTime("2026-10-21T12:03:00Z", now)).toBe("3時間前");
		expect(formatRelativeTime("2026-10-15T15:30:00Z", now)).toBe("6日前");
	});
	it("7 日以上前は JST の日付で出し、今年でなければ年を付ける", () => {
		expect(formatRelativeTime("2026-10-14T15:30:00Z", now)).toBe("10月15日");
		expect(formatRelativeTime("2025-12-31T14:59:00Z", now)).toBe("2025年12月31日");
	});
	it("秒までの日時も JST で出す", () => {
		expect(formatPostDateTime("2026-10-21T12:03:05Z")).toBe("2026/10/21 21:03:05");
	});
});
