import { describe, expect, it } from "vitest";
import { streamingLinkUrl, toStreamingLinks } from "./streaming-services.ts";

describe("streamingLinkUrl", () => {
	it.each([
		[
			"https://animestore.docomo.ne.jp/animestore/ci?workId=1",
			"https://animestore.docomo.ne.jp/animestore/ci_pc?workId=1",
		],
		["https://www.amazon.co.jp/dp/B0HJG19FDD?tag=x-22", "https://www.amazon.co.jp/gp/video/detail/B0HJG19FDD"],
		["https://www.netflix.com/jp/title/81032481", "https://www.netflix.com/title/81032481"],
		["http://www.b-ch.com/titles/9957/", "https://www.b-ch.com/ttl/index.php?ttl_c=9957"],
		["https://ch.nicovideo.jp/ch2632337", "https://ch.nicovideo.jp/ch2632337"],
	])("%s を作品ページの URL に整える", (input, expected) => {
		expect(streamingLinkUrl(input)?.url).toBe(expected);
	});

	it.each([
		"javascript:alert(1)",
		"https://abema.tv.example.com/video/title/1-1",
		"https://abema.tv/",
		"https://ch.nicovideo.jp/",
		"https://animestore.docomo.ne.jp/animestore/ci_pc",
		"https://animestore.docomo.ne.jp/animestore/ci_pc?workId=abc",
		"https://www.nicovideo.jp/series/580646",
		"not a url",
		null,
	])("%s は作品ページとして扱わない", (input) => {
		expect(streamingLinkUrl(input)).toBeNull();
	});
});

describe("toStreamingLinks", () => {
	it("決まった順に並べ、形の合わないものを落とす", () => {
		const links = toStreamingLinks({
			netflix: "https://www.netflix.com/title/81032481",
			danime: "https://animestore.docomo.ne.jp/animestore/ci_pc?workId=10848",
			abema: "https://example.com/",
			prime_video: "https://abema.tv/video/title/1-1",
			unknown: "https://example.com/",
		});
		expect(links.map((link) => link.label)).toEqual(["dアニメストア", "Netflix"]);
	});

	it.each([null, undefined, [], "x"])("%s は空にする", (value) => {
		expect(toStreamingLinks(value)).toEqual([]);
	});
});
