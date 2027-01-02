import { describe, expect, it } from "vitest";
import { buildIlikeContainsPattern, escapeIlikePattern, kanaVariants, normalizeAccountQuery } from "./search";

describe("normalizeAccountQuery", () => {
	it("strips a leading @ so mention-style input finds the account", () => {
		expect(normalizeAccountQuery("@mikan_cat")).toBe("mikan_cat");
		expect(normalizeAccountQuery("＠mikan_cat")).toBe("mikan_cat");
		expect(normalizeAccountQuery("  @@mikan ")).toBe("mikan");
	});

	it("leaves plain terms and inner @ untouched", () => {
		expect(normalizeAccountQuery("mikan")).toBe("mikan");
		expect(normalizeAccountQuery("mi@kan")).toBe("mi@kan");
	});

	it("treats a bare @ or empty input as no query", () => {
		expect(normalizeAccountQuery("@")).toBe("");
		expect(normalizeAccountQuery("  ")).toBe("");
		expect(normalizeAccountQuery(null)).toBe("");
	});
});

describe("search pattern escaping", () => {
	it("keeps wildcard characters literal while preserving the search term", () => {
		expect(escapeIlikePattern("100%_done")).toBe("100\\%\\_done");
		expect(buildIlikeContainsPattern("100%_done")).toBe("%100\\%\\_done%");
	});

	it("escapes backslashes before adding wildcard escapes", () => {
		expect(escapeIlikePattern(String.raw`C:\\temp\\100%`)).toBe(String.raw`C:\\\\temp\\\\100\%`);
	});

	it("leaves punctuation used by the search term intact", () => {
		expect(buildIlikeContainsPattern('a,b"c')).toBe('%a,b"c%');
		expect(buildIlikeContainsPattern("鬼滅の刃")).toBe("%鬼滅の刃%");
	});
});

describe("kanaVariants", () => {
	it("ひらがなはカタカナに、カタカナはひらがなにもする", () => {
		expect(kanaVariants("れいあーす")).toEqual(["れいあーす", "レイアース"]);
		expect(kanaVariants("レイアース")).toEqual(["レイアース", "れいあーす"]);
		expect(kanaVariants("ゔぁ魔法ガール")).toEqual(["ゔぁ魔法ガール", "ヴァ魔法ガール", "ゔぁ魔法がーる"]);
	});

	it("かなを含まない検索語は1つだけ", () => {
		expect(kanaVariants("BEYBLADE X 第2期")).toEqual(["BEYBLADE X 第2期"]);
	});
});
