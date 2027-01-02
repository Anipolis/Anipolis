import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPostCardSelect, QUOTED_POST_SELECT } from "./post-selects";

describe("buildPostCardSelect の CW（#317）", () => {
	it("どの組み合わせでも short_id と CW の ID と作品を含める", () => {
		for (const select of [buildPostCardSelect(), buildPostCardSelect({ exchangeShare: false })]) {
			expect(select).toMatch(/^short_id,$/m);
			expect(select).toMatch(/^cw_anime_id,$/m);
			expect(select).toContain("cw_anime:anime!posts_cw_anime_id_fkey ( id, title, cover_url )");
		}
		expect(QUOTED_POST_SELECT).toContain("short_id");
	});

	it("ホームのフォールバックにも CW を外した取得を残さない", () => {
		// ホームの先頭のページ（load）も、続きのページ（/api/timeline）も、取得は home-timeline.ts を通る
		const home = readFileSync(new URL("./home-timeline.ts", import.meta.url), "utf8");
		expect(home).not.toMatch(/cwAnime:/);
		expect(home).toMatch(/POSTS_SELECT_WITH_EXCHANGE = buildPostCardSelect\(\{ exchangeShare: true \}\)/);
		expect(home).toMatch(/POSTS_SELECT_BASE = buildPostCardSelect\(\{ exchangeShare: false \}\)/);
		// load と API に、別の取得を書き足していない
		for (const route of ["../../routes/+page.server.ts", "../../routes/api/timeline/+server.ts"]) {
			const source = readFileSync(new URL(route, import.meta.url), "utf8");
			expect(source).not.toMatch(/buildPostCardSelect|cwAnime:/);
			expect(source).toMatch(/getHomePostsPage/);
		}
	});
});
