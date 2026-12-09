import { beforeEach, describe, expect, it, vi } from "vitest";

const queries = vi.hoisted(() => ({
	getTrendingHashtags: vi.fn(),
	findAnimeRankingTrending: vi.fn(),
}));

vi.mock("#lib/server/queries.ts", () => queries);

import { GET } from "./+server";

function makeEvent(user: { id: string } | null) {
	return {
		locals: { supabase: {}, safeGetSession: async () => ({ user, session: null }) },
	} as unknown as Parameters<typeof GET>[0];
}

beforeEach(() => {
	queries.getTrendingHashtags.mockReset();
	queries.findAnimeRankingTrending.mockReset();
	queries.getTrendingHashtags.mockResolvedValue([{ name: "anipolis", post_count: 2 }]);
	queries.findAnimeRankingTrending.mockResolvedValue([]);
});

describe("GET /api/trending", () => {
	it("集計したユーザーの ID を添えて返し、共有キャッシュに載せない", async () => {
		const response = await GET(makeEvent({ id: "user-a" }));

		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(await response.json()).toEqual({
			userId: "user-a",
			trending: [{ name: "anipolis", post_count: 2 }],
			animeTrending: [],
			complete: true,
		});
	});

	it("未ログインなら userId は null", async () => {
		const response = await GET(makeEvent(null));

		expect((await response.json()).userId).toBeNull();
	});

	it("ハッシュタグを読めなかったときは、アニメだけ返して complete: false を付ける", async () => {
		queries.getTrendingHashtags.mockResolvedValue(null);

		const body = await (await GET(makeEvent({ id: "user-a" }))).json();

		expect(body.trending).toEqual([]);
		expect(body.complete).toBe(false);
	});

	it("アニメのランキングを読めなかったときも complete: false を付ける", async () => {
		queries.findAnimeRankingTrending.mockResolvedValue(null);

		const body = await (await GET(makeEvent({ id: "user-a" }))).json();

		expect(body.trending).toEqual([{ name: "anipolis", post_count: 2 }]);
		expect(body.animeTrending).toEqual([]);
		expect(body.complete).toBe(false);
	});
});
