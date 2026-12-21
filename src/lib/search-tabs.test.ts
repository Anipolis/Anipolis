import { describe, expect, it } from "vitest";
import { parseSearchTab, searchTabHref } from "./search-tabs";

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
