import { describe, expect, it } from "vitest";
import { GUEST_BOTTLE_SEEN_LIMIT } from "#lib/exchange-guest.ts";
import { parseGuestBottleForm } from "#lib/server/guest-bottle.ts";

function form(fields: [string, string][]) {
	const data = new FormData();
	for (const [key, value] of fields) data.append(key, value);
	return data;
}

describe("parseGuestBottleForm", () => {
	it("作品と主観タグを受け取る", () => {
		expect(
			parseGuestBottleForm(
				form([
					["anime_id", "714"],
					["subjective_tags", "泣ける"],
					["subjective_tags", "美しい"],
				]),
			),
		).toEqual({ ok: true, animeId: 714, tags: ["泣ける", "美しい"], seen: [] });
	});

	it("メッセージが送られてきても、受け取らない", () => {
		const parsed = parseGuestBottleForm(
			form([
				["anime_id", "714"],
				["comment", "荒らしの文"],
			]),
		);
		expect(parsed).toEqual({ ok: true, animeId: 714, tags: [], seen: [] });
		expect(JSON.stringify(parsed)).not.toContain("荒らし");
	});

	it("作品の ID が数字でなければ断る", () => {
		for (const animeId of ["", "abc", "-1", "0", "1.5", "1e3", "99999999999999999999"]) {
			expect(parseGuestBottleForm(form([["anime_id", animeId]]))).toMatchObject({ ok: false, status: 400 });
		}
		expect(parseGuestBottleForm(form([]))).toMatchObject({ ok: false, status: 400 });
	});

	it("主観タグは3つまで・決まった語彙だけ", () => {
		expect(
			parseGuestBottleForm(
				form([
					["anime_id", "1"],
					["subjective_tags", "泣ける"],
					["subjective_tags", "笑える"],
					["subjective_tags", "燃える"],
					["subjective_tags", "尊い"],
				]),
			),
		).toMatchObject({ ok: false, status: 400 });
		expect(
			parseGuestBottleForm(
				form([
					["anime_id", "1"],
					["subjective_tags", "<script>alert(1)</script>"],
				]),
			),
		).toMatchObject({ ok: false, status: 400 });
	});

	it("前に届いた作品は、数字のものだけを、重複を除いて上限まで受け取る", () => {
		const many = Array.from({ length: GUEST_BOTTLE_SEEN_LIMIT + 10 }, (_, index): [string, string] => [
			"seen",
			String(index + 1),
		]);
		const parsed = parseGuestBottleForm(
			form([["anime_id", "1"], ["seen", "5"], ["seen", "5"], ["seen", "x"], ["seen", "1;drop"], ...many]),
		);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.seen).toHaveLength(GUEST_BOTTLE_SEEN_LIMIT);
		expect(parsed.seen.every((id) => Number.isSafeInteger(id) && id > 0)).toBe(true);
		expect(new Set(parsed.seen).size).toBe(parsed.seen.length);
	});
});
