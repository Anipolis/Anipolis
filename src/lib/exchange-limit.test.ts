import { describe, expect, it } from "vitest";
import { EXCHANGE_DAILY_LIMIT, exchangeDayStartIso, exchangeRemainingToday } from "./exchange-limit.ts";

describe("exchangeDayStartIso", () => {
	it("日本時間の 0 時を返す（UTC では前日の 15 時）", () => {
		const iso = exchangeDayStartIso(new Date("2026-12-27T14:59:59Z"));
		expect(iso).toBe("2026-12-27T00:00:00+09:00");
		expect(new Date(iso).toISOString()).toBe("2026-12-26T15:00:00.000Z");
	});

	it("UTC の 15 時を過ぎたら、日本時間の翌日に切り替わる", () => {
		expect(exchangeDayStartIso(new Date("2026-12-27T15:00:00Z"))).toBe("2026-12-28T00:00:00+09:00");
	});
});

describe("exchangeRemainingToday", () => {
	it("上限から今日の回数を引く", () => {
		expect(exchangeRemainingToday(0)).toBe(EXCHANGE_DAILY_LIMIT);
		expect(exchangeRemainingToday(3)).toBe(EXCHANGE_DAILY_LIMIT - 3);
	});

	it("上限を超えていても 0 より小さくしない", () => {
		expect(exchangeRemainingToday(EXCHANGE_DAILY_LIMIT + 2)).toBe(0);
	});

	it("数えられなかったときは null", () => {
		expect(exchangeRemainingToday(null)).toBeNull();
	});
});
