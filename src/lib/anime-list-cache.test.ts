import { describe, expect, it, vi } from "vitest";

vi.mock("$app/env", () => ({ browser: false }));

import { animeListCacheToken, clearAnimeListCache, peekAnimeList, storeAnimeList } from "./anime-list-cache.ts";
import type { AnimeListPageData } from "./server/anime-list-page.ts";

describe("作品一覧のキャッシュ（サーバー）", () => {
	it("サーバーではモジュールの変数が全員で共有されるので、何も覚えない", () => {
		const data = { userId: "user-a", animes: [], total: 0 } as unknown as AnimeListPageData;
		const token = animeListCacheToken();
		storeAnimeList("", data, token);
		clearAnimeListCache();

		expect(peekAnimeList("user-a", "")).toBeNull();
		expect(animeListCacheToken()).toBe(token);
	});
});
