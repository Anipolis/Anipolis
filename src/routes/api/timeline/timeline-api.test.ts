import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/server/home-timeline.ts", () => ({
	getHomePostsPage: vi.fn(async () => ({ items: [{ id: "p1" }], error: null, nextCursor: null })),
	getHomeActivityPage: vi.fn(async () => ({ items: [{ id: "a1" }], error: null, nextCursor: null })),
}));

import { getHomeActivityPage, getHomePostsPage } from "#lib/server/home-timeline.ts";
import { GET } from "./+server";

const CURSOR = { createdAt: "2026-12-24T03:00:00.123456+00:00", id: "22222222-2222-4222-8222-222222222222" };
const CURSOR_QUERY = `before=${encodeURIComponent(CURSOR.createdAt)}&before_id=${CURSOR.id}`;

function get(query: string, userId: string | null = "viewer") {
	const event = {
		url: new URL(`http://localhost/api/timeline?${query}`),
		locals: { supabase: {}, safeGetSession: async () => ({ user: userId ? { id: userId } : null, session: null }) },
	};
	return GET(event as unknown as Parameters<typeof GET>[0]);
}

beforeEach(() => {
	vi.mocked(getHomePostsPage).mockClear();
	vi.mocked(getHomeActivityPage).mockClear();
	vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/timeline（ホームの続きの1ページ）", () => {
	it("未ログインには返さない（投稿の一覧は登録した人だけ）", async () => {
		const response = await get(`tab=all&${CURSOR_QUERY}`, null);
		expect(response.status).toBe(401);
		expect(getHomePostsPage).not.toHaveBeenCalled();
	});

	it("目印より前の1ページを返し、見る人ごとの内容なので共有のキャッシュに載せない", async () => {
		const response = await get(`tab=following&${CURSOR_QUERY}`);
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(await response.json()).toEqual({ items: [{ id: "p1" }], nextCursor: null });
		expect(getHomePostsPage).toHaveBeenCalledWith({}, "viewer", "following", CURSOR);
	});

	it("tab を省くと「すべて」、activity はアクティビティを返す", async () => {
		await get(CURSOR_QUERY);
		expect(getHomePostsPage).toHaveBeenCalledWith({}, "viewer", "all", CURSOR);

		const response = await get(`tab=activity&${CURSOR_QUERY}`);
		expect(await response.json()).toEqual({ items: [{ id: "a1" }], nextCursor: null });
		expect(getHomeActivityPage).toHaveBeenCalledWith({}, "viewer", CURSOR);
	});

	it("目印が無い・形が違う・知らない tab は断る（先頭のページはホームの load が返す）", async () => {
		expect((await get("tab=all")).status).toBe(400);
		expect((await get(`tab=all&before=yesterday&before_id=${CURSOR.id}`)).status).toBe(400);
		expect((await get(`tab=all&before=${encodeURIComponent(CURSOR.createdAt)}&before_id=1)or(1`)).status).toBe(400);
		expect((await get(`tab=liked&${CURSOR_QUERY}`)).status).toBe(400);
		expect(getHomePostsPage).not.toHaveBeenCalled();
	});

	it("取得に失敗したら 503 にする（「続きなし」と見せない）", async () => {
		vi.mocked(getHomePostsPage).mockResolvedValueOnce({ items: [], error: { code: "57014" }, nextCursor: null });
		const response = await get(`tab=all&${CURSOR_QUERY}`);
		expect(response.status).toBe(503);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
	});
});
