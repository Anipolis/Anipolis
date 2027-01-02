import { describe, expect, it } from "vitest";
import { parseSearchFilters, parseSearchTab, searchPeriodStart, searchTabHref } from "./search-tabs";

describe("parseSearchTab", () => {
	it("reads the known tabs", () => {
		expect(parseSearchTab("latest")).toBe("latest");
		expect(parseSearchTab("anime")).toBe("anime");
		expect(parseSearchTab("accounts")).toBe("accounts");
		expect(parseSearchTab("images")).toBe("images");
	});

	it("falls back to the first tab for a missing or unknown value", () => {
		expect(parseSearchTab(null)).toBe("top");
		expect(parseSearchTab("")).toBe("top");
		expect(parseSearchTab("videos")).toBe("top");
	});
});

describe("searchTabHref", () => {
	it("leaves tab off for the first tab", () => {
		expect(searchTabHref("レイアース", "top")).toBe(`/search?q=${encodeURIComponent("レイアース")}`);
	});

	it("keeps the query and adds the tab", () => {
		expect(searchTabHref("a b&c", "latest")).toBe("/search?q=a+b%26c&tab=latest");
		expect(searchTabHref("レイ", "images")).toBe(`/search?q=${encodeURIComponent("レイ")}&tab=images`);
	});
});

describe("search filters", () => {
	it("URL から読み、知らない値はふだんの値にする", () => {
		expect(parseSearchFilters(new URLSearchParams("period=month&spoiler=1"))).toEqual({
			period: "month",
			spoilers: true,
		});
		expect(parseSearchFilters(new URLSearchParams("period=decade&spoiler=yes"))).toEqual({
			period: "all",
			spoilers: false,
		});
	});

	it("タブを移っても絞り込みを残し、ふだんの値は URL に付けない", () => {
		expect(searchTabHref("x", "images", { period: "day", spoilers: true })).toBe(
			"/search?q=x&tab=images&period=day&spoiler=1",
		);
		expect(searchTabHref("x", "latest", { period: "all", spoilers: false })).toBe("/search?q=x&tab=latest");
	});

	it("期間の始まりを返す", () => {
		const now = new Date("2027-01-08T00:00:00.000Z");
		expect(searchPeriodStart("all", now)).toBeNull();
		expect(searchPeriodStart("day", now)).toBe("2027-01-07T00:00:00.000Z");
		expect(searchPeriodStart("week", now)).toBe("2027-01-01T00:00:00.000Z");
	});
});
