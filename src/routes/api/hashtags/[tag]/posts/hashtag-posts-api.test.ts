import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/server/queries.ts", () => ({
	fillTimelinePage: vi.fn((fetchPage: (cursor: unknown) => unknown, cursor: unknown) => fetchPage(cursor)),
	getHashtagPostsPage: vi.fn(async () => ({ posts: [{ id: "p1" }], error: null, nextCursor: null })),
}));

import { getHashtagPostsPage } from "#lib/server/queries.ts";
import { GET } from "./+server";

const CURSOR = { createdAt: "2026-12-24T03:00:00.123456+00:00", id: "22222222-2222-4222-8222-222222222222" };
const CURSOR_QUERY = `before=${encodeURIComponent(CURSOR.createdAt)}&before_id=${CURSOR.id}`;

function get(tag: string, query: string, userId: string | null = "viewer") {
	const event = {
		params: { tag },
		url: new URL(`http://localhost/api/hashtags/${encodeURIComponent(tag)}/posts?${query}`),
		locals: { supabase: {}, safeGetSession: async () => ({ user: userId ? { id: userId } : null, session: null }) },
	};
	return GET(event as unknown as Parameters<typeof GET>[0]);
}

beforeEach(() => {
	vi.mocked(getHashtagPostsPage).mockClear();
	vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/hashtags/[tag]/posts（ハッシュタグの続きの1ページ）", () => {
	it("未ログインには返さない（投稿の一覧は登録した人だけ）", async () => {
		expect((await get("アニメ", CURSOR_QUERY, null)).status).toBe(401);
		expect(getHashtagPostsPage).not.toHaveBeenCalled();
	});

	it("タグを小文字にそろえて目印より前の1ページを返し、共有のキャッシュに載せない", async () => {
		const response = await get("Anime", CURSOR_QUERY);
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(await response.json()).toEqual({ items: [{ id: "p1" }], nextCursor: null });
		expect(getHashtagPostsPage).toHaveBeenCalledWith({}, "anime", "viewer", CURSOR);
	});

	it("目印が無い・形が違うときは断る（先頭のページは画面の load が返す）", async () => {
		expect((await get("anime", "")).status).toBe(400);
		expect((await get("anime", `before=yesterday&before_id=${CURSOR.id}`)).status).toBe(400);
		expect(getHashtagPostsPage).not.toHaveBeenCalled();
	});

	it("取得に失敗したら 503 にする（「続きなし」と見せない）", async () => {
		vi.mocked(getHashtagPostsPage).mockResolvedValueOnce({ posts: [], error: { code: "57014" }, nextCursor: null });
		expect((await get("anime", CURSOR_QUERY)).status).toBe(503);
	});
});
