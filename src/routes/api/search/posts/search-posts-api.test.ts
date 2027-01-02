import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/server/search-posts.ts", () => ({
	matchedAnimeIdsForPosts: vi.fn(async () => [7]),
	getLatestSearchPostsPage: vi.fn(async () => ({ posts: [{ id: "p1" }], error: null, nextCursor: null })),
}));

import { getLatestSearchPostsPage, matchedAnimeIdsForPosts } from "#lib/server/search-posts.ts";
import { GET } from "./+server";

const CURSOR = { createdAt: "2026-12-24T03:00:00.123456+00:00", id: "22222222-2222-4222-8222-222222222222" };
const CURSOR_QUERY = `before=${encodeURIComponent(CURSOR.createdAt)}&before_id=${CURSOR.id}`;

function get(query: string, userId: string | null = "viewer") {
	const event = {
		url: new URL(`http://localhost/api/search/posts?${query}`),
		locals: { supabase: {}, safeGetSession: async () => ({ user: userId ? { id: userId } : null, session: null }) },
	};
	return GET(event as unknown as Parameters<typeof GET>[0]);
}

beforeEach(() => {
	vi.mocked(getLatestSearchPostsPage).mockClear();
	vi.mocked(matchedAnimeIdsForPosts).mockClear();
	vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/search/posts（検索の「最新」「画像」の続きの1ページ）", () => {
	it("未ログインには返さない（投稿の一覧は登録した人だけ）", async () => {
		expect((await get(`q=フリーレン&${CURSOR_QUERY}`, null)).status).toBe(401);
		expect(getLatestSearchPostsPage).not.toHaveBeenCalled();
	});

	it("検索語に一致した作品も合わせて、目印より前の1ページを返す", async () => {
		const response = await get(`q=${encodeURIComponent(" フリーレン ")}&tab=latest&${CURSOR_QUERY}`);
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(await response.json()).toEqual({ items: [{ id: "p1" }], nextCursor: null });
		expect(matchedAnimeIdsForPosts).toHaveBeenCalledWith({}, "フリーレン");
		expect(getLatestSearchPostsPage).toHaveBeenCalledWith({}, "フリーレン", [7], "viewer", CURSOR, {
			imagesOnly: false,
			filters: { period: "all", spoilers: false },
		});
	});

	it("images は画像付きの投稿だけに絞る", async () => {
		await get(`q=フリーレン&tab=images&${CURSOR_QUERY}`);
		expect(vi.mocked(getLatestSearchPostsPage).mock.calls[0]?.[5]).toMatchObject({ imagesOnly: true });
	});

	it("続きにも、画面と同じ絞り込みを掛ける", async () => {
		await get(`q=フリーレン&tab=latest&period=month&spoiler=1&${CURSOR_QUERY}`);
		expect(vi.mocked(getLatestSearchPostsPage).mock.calls[0]?.[5]).toEqual({
			imagesOnly: false,
			filters: { period: "month", spoilers: true },
		});
	});

	it("検索語が無い・続きの無いタブ（関連度順など）・目印の不備は断る", async () => {
		expect((await get(CURSOR_QUERY)).status).toBe(400);
		expect((await get(`q=フリーレン&tab=top&${CURSOR_QUERY}`)).status).toBe(400);
		expect((await get("q=フリーレン&tab=latest")).status).toBe(400);
		expect(getLatestSearchPostsPage).not.toHaveBeenCalled();
	});

	it("取得に失敗したら 503 にする（「続きなし」と見せない）", async () => {
		vi.mocked(getLatestSearchPostsPage).mockResolvedValueOnce({
			posts: [],
			error: { code: "57014" },
			nextCursor: null,
		});
		expect((await get(`q=フリーレン&${CURSOR_QUERY}`)).status).toBe(503);
	});
});
