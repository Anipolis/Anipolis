import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/server/queries.ts", () => ({
	getNotificationFeedPage: vi.fn(async () => ({ notifications: [{ id: "n1" }], nextCursor: null })),
}));

import { getNotificationFeedPage } from "#lib/server/queries.ts";
import { GET } from "./+server";

const CURSOR = { createdAt: "2026-12-24T03:00:00.123456+00:00", id: "22222222-2222-4222-8222-222222222222" };
const CURSOR_QUERY = `before=${encodeURIComponent(CURSOR.createdAt)}&before_id=${CURSOR.id}`;

function get(query: string, userId: string | null = "viewer") {
	const event = {
		url: new URL(`http://localhost/api/notifications?${query}`),
		locals: { supabase: {}, safeGetSession: async () => ({ user: userId ? { id: userId } : null, session: null }) },
	};
	return GET(event as unknown as Parameters<typeof GET>[0]);
}

beforeEach(() => {
	vi.mocked(getNotificationFeedPage).mockClear();
	vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/notifications（通知の続きの1ページ）", () => {
	it("未ログインには返さない", async () => {
		expect((await get(CURSOR_QUERY, null)).status).toBe(401);
		expect(getNotificationFeedPage).not.toHaveBeenCalled();
	});

	it("通知の画面と同じ種類だけを、目印より前から返す（放送前のお知らせは入れない）", async () => {
		const response = await get(CURSOR_QUERY);
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(await response.json()).toEqual({ items: [{ id: "n1" }], nextCursor: null });
		const [, userId, options] = vi.mocked(getNotificationFeedPage).mock.calls[0] ?? [];
		expect(userId).toBe("viewer");
		expect(options?.cursor).toEqual(CURSOR);
		expect(options?.types).toContain("activity_like");
		expect(options?.types).not.toContain("broadcast");
		expect(options?.types).not.toContain("mylist_status");
	});

	it("目印が無い・形が違うときは断る（先頭のページは画面の load が返す）", async () => {
		expect((await get("")).status).toBe(400);
		expect((await get(`before=${encodeURIComponent(CURSOR.createdAt)}&before_id=1)or(1`)).status).toBe(400);
		expect(getNotificationFeedPage).not.toHaveBeenCalled();
	});

	it("取得に失敗したら 503 にする（「これより前の通知はありません」と見せない）", async () => {
		vi.mocked(getNotificationFeedPage).mockRejectedValueOnce(new Error("boom"));
		expect((await get(CURSOR_QUERY)).status).toBe(503);
	});
});
