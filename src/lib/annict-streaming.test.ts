import { describe, expect, it } from "vitest";
import { isAnnictWorkInfoPage, parseAnnictStreamingLinks } from "./annict-streaming.ts";

const button = (href: string, label: string) =>
	`<li class="list-inline-item mt-2"><a class="btn btn-outline-primary btn-sm rounded-pill" href="${href}" target="_blank" rel="noopener">${label}<i class="fa-solid"></i></a></li>`;

describe("parseAnnictStreamingLinks", () => {
	it("見出しの下のボタンから、対象の配信サービスのリンクだけを読む", () => {
		const html = [
			button("https://www.b-ch.com/ttl/index.php?ttl_c=9957", "バンダイチャンネル"),
			button("https://ch.nicovideo.jp/psyren", "ニコニコチャンネル"),
			button("https://animestore.docomo.ne.jp/animestore/ci_pc?workId=29263&amp;ref=x", "dアニメストア"),
			button("https://www.amazon.co.jp/gp/video/detail/B0HJG19FDD", "Amazon プライム・ビデオ"),
			button("https://abema.tv/video/title/675-14", "ABEMAビデオ"),
			button("https://www.nicovideo.jp/series/580646", "dアニメストア ニコニコ支店"),
		].join("");
		expect(parseAnnictStreamingLinks(html)).toEqual({
			bandai_channel: "https://www.b-ch.com/ttl/index.php?ttl_c=9957",
			niconico_channel: "https://ch.nicovideo.jp/psyren",
			danime: "https://animestore.docomo.ne.jp/animestore/ci_pc?workId=29263",
			prime_video: "https://www.amazon.co.jp/gp/video/detail/B0HJG19FDD",
			abema: "https://abema.tv/video/title/675-14",
		});
	});

	it("ボタンでないリンク（利用者の感想の中など）は読まない", () => {
		expect(
			parseAnnictStreamingLinks('<p><a href="https://abema.tv/video/title/675-14">https://abema.tv/</a></p>'),
		).toEqual({});
	});

	it("同じサービスが2つあれば先の方を使う", () => {
		const html =
			button("https://abema.tv/video/title/1-1", "ABEMAビデオ") +
			button("https://abema.tv/video/title/2-2", "ABEMA");
		expect(parseAnnictStreamingLinks(html)).toEqual({ abema: "https://abema.tv/video/title/1-1" });
	});
});

describe("isAnnictWorkInfoPage", () => {
	const page = '<div class="btn-group c-work-button-group "></div><a href="/works/16852/info">情報</a>';

	it("その作品の情報ページだけを通す", () => {
		expect(isAnnictWorkInfoPage(page, 16852)).toBe(true);
		expect(isAnnictWorkInfoPage(page, 1685)).toBe(false);
		expect(isAnnictWorkInfoPage("<h1>メンテナンス中</h1>", 16852)).toBe(false);
	});
});
