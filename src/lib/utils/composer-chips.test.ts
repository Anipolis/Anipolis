import { describe, expect, it } from "vitest";
import { chipAnimeTitle } from "./composer-chips";

describe("chipAnimeTitle", () => {
	it("uses the Japanese title, then the English title, then a placeholder", () => {
		expect(chipAnimeTitle({ title: "葬送のフリーレン", title_en: "Frieren" })).toBe("葬送のフリーレン");
		expect(chipAnimeTitle({ title: " ", title_en: "Frieren" })).toBe("Frieren");
		expect(chipAnimeTitle({ title: "", title_en: null })).toBe("作品名不明");
	});
});
