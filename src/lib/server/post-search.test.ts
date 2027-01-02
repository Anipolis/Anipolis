import { describe, expect, it } from "vitest";
import {
	buildPostSearchFilter,
	buildPriorityPostSearchFilter,
	buildRoomPostSearchFilter,
	MAX_ANIME_MATCHES,
	mergePrioritizedPosts,
	quotedAnimeIdsForSearch,
	shouldMatchQuotedAnime,
} from "./post-search";

describe("shouldMatchQuotedAnime", () => {
	it("uses anime matching only for queries of two or more characters", () => {
		expect(shouldMatchQuotedAnime("の")).toBe(false);
		expect(shouldMatchQuotedAnime(" の ")).toBe(false);
		expect(shouldMatchQuotedAnime("レイ")).toBe(true);
		expect(shouldMatchQuotedAnime("レイアース")).toBe(true);
	});

	it("counts code points, so a single emoji is still one character", () => {
		expect(shouldMatchQuotedAnime("🌸")).toBe(false);
	});
});

describe("buildPriorityPostSearchFilter", () => {
	it("falls back to body text only when no anime matched", () => {
		expect(buildPriorityPostSearchFilter("レイアース", [])).toBe('content.ilike."%レイアース%"');
	});

	it("escapes LIKE wildcards and filter syntax in the query", () => {
		expect(buildPriorityPostSearchFilter('100%_"x",y', [])).toBe(String.raw`content.ilike."%100\\%\\_\"x\",y%"`);
	});

	it("drops invalid and duplicate ids", () => {
		expect(buildPriorityPostSearchFilter("x", [3, 3, Number.NaN, -1, 1.5])).toContain("anime_id.in.(3)");
	});

	it("adds quoted posts of the matched anime only, excluding room, event and spoiler posts", () => {
		expect(buildPriorityPostSearchFilter("レイアース", [42, 7])).toBe(
			'content.ilike."%レイアース%",and(anime_id.in.(42,7),broadcast_room_session_id.is.null,episode_room_id.is.null,event_id.is.null,cw_anime_id.is.null)',
		);
	});
});

describe("buildPostSearchFilter", () => {
	it("falls back to body text only when no anime matched", () => {
		expect(buildPostSearchFilter("レイアース", [])).toBe('content.ilike."%レイアース%"');
		expect(buildPostSearchFilter("x", [Number.NaN, -1])).toBe('content.ilike."%x%"');
	});

	it("adds quoted posts and room posts of the matched anime, excluding event and spoiler posts", () => {
		expect(buildPostSearchFilter("レイアース", [42, 7, 42])).toBe(
			'content.ilike."%レイアース%",and(anime_id.in.(42,7),event_id.is.null,cw_anime_id.is.null)',
		);
	});
});

describe("buildRoomPostSearchFilter", () => {
	it("has nothing to add when no anime matched", () => {
		expect(buildRoomPostSearchFilter([])).toBeNull();
		expect(buildRoomPostSearchFilter([Number.NaN, -1])).toBeNull();
	});

	it("takes room posts of the matched anime, excluding event and spoiler posts", () => {
		expect(buildRoomPostSearchFilter([42, 7, 42])).toBe(
			"and(anime_id.in.(42,7),event_id.is.null,or(broadcast_room_session_id.not.is.null,episode_room_id.not.is.null),cw_anime_id.is.null)",
		);
	});

	it("「ネタバレあり」では、ネタバレの対象の作品が一致する投稿も拾う", () => {
		expect(buildRoomPostSearchFilter([42], { includeSpoilers: true })).toBe(
			"and(or(anime_id.in.(42),cw_anime_id.in.(42)),event_id.is.null,or(broadcast_room_session_id.not.is.null,episode_room_id.not.is.null))",
		);
	});
});

describe("mergePrioritizedPosts", () => {
	const rows = (...ids: string[]) => ids.map((id) => ({ id }));

	it("keeps the priority posts first and appends the rest without duplicates", () => {
		expect(mergePrioritizedPosts(rows("a", "b"), rows("x", "a", "y", "b"), 30)).toEqual(rows("a", "b", "x", "y"));
	});

	it("cuts at the limit, dropping the appended posts first", () => {
		expect(mergePrioritizedPosts(rows("a", "b"), rows("x", "y", "z"), 3)).toEqual(rows("a", "b", "x"));
		expect(mergePrioritizedPosts(rows("a", "b", "c"), rows("x"), 2)).toEqual(rows("a", "b"));
	});
});

describe("quotedAnimeIdsForSearch", () => {
	it("uses every id up to the cap and none beyond it", () => {
		const within = Array.from({ length: MAX_ANIME_MATCHES }, (_, i) => i + 1);
		expect(quotedAnimeIdsForSearch(within)).toHaveLength(MAX_ANIME_MATCHES);
		expect(quotedAnimeIdsForSearch([...within, 999])).toEqual([]);
	});
});
