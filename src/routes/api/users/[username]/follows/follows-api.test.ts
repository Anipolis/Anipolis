import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/server/follow-list.ts", () => ({
	canViewFollowLists: vi.fn(async () => true),
	getFollowListWithStates: vi.fn(async () => ({ users: [{ id: "u1", follow_state: "none" }], nextCursor: null })),
}));

import { canViewFollowLists, getFollowListWithStates } from "#lib/server/follow-list.ts";
import { GET } from "./+server";

const CURSOR = { createdAt: "2026-12-24T03:00:00.123456+00:00", id: "22222222-2222-4222-8222-222222222222" };
const CURSOR_QUERY = `before=${encodeURIComponent(CURSOR.createdAt)}&before_id=${CURSOR.id}`;

function get(
	query: string,
	options: { userId?: string | null; profile?: { id: string; is_private: boolean } | null } = {},
) {
	const { userId = "viewer", profile = { id: "owner", is_private: false } } = options;
	const lookup = {
		select: () => lookup,
		eq: vi.fn(() => lookup),
		maybeSingle: async () => ({ data: profile }),
	};
	const supabase = { from: vi.fn(() => lookup) };
	const event = {
		params: { username: "alice" },
		url: new URL(`http://localhost/api/users/alice/follows?${query}`),
		locals: { supabase, safeGetSession: async () => ({ user: userId ? { id: userId } : null, session: null }) },
	};
	return { response: GET(event as unknown as Parameters<typeof GET>[0]), supabase, lookup };
}

beforeEach(() => {
	vi.mocked(getFollowListWithStates).mockClear();
	vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/users/[username]/follows（フォロワー・フォロー中の続きの1ページ）", () => {
	it("その人の一覧を、見ている人から見たフォローの状態つきで返す", async () => {
		const { response, supabase, lookup } = get(`direction=followers&${CURSOR_QUERY}`);
		const result = await response;
		expect(result.status).toBe(200);
		expect(result.headers.get("cache-control")).toBe("private, no-store");
		expect(await result.json()).toEqual({ items: [{ id: "u1", follow_state: "none" }], nextCursor: null });
		expect(lookup.eq).toHaveBeenCalledWith("username", "alice");
		expect(getFollowListWithStates).toHaveBeenCalledWith(supabase, "followers", "owner", "viewer", CURSOR);
	});

	it("ログインしていなくても読める（画面の load と同じ）", async () => {
		const { response, supabase } = get(`direction=following&${CURSOR_QUERY}`, { userId: null });
		expect((await response).status).toBe(200);
		expect(getFollowListWithStates).toHaveBeenCalledWith(supabase, "following", "owner", null, CURSOR);
	});

	it("向き・目印の不備と、いない人は断る", async () => {
		expect((await get(`direction=mutuals&${CURSOR_QUERY}`).response).status).toBe(400);
		expect((await get("direction=followers").response).status).toBe(400);
		expect((await get(`direction=followers&${CURSOR_QUERY}`, { profile: null }).response).status).toBe(404);
		expect(getFollowListWithStates).not.toHaveBeenCalled();
	});

	it("鍵アカウントの一覧は、見せてよい相手でなければ断る", async () => {
		vi.mocked(canViewFollowLists).mockResolvedValueOnce(false);
		const profile = { id: "owner", is_private: true };
		const { response, supabase } = get(`direction=followers&${CURSOR_QUERY}`, { userId: null, profile });
		expect((await response).status).toBe(403);
		expect(canViewFollowLists).toHaveBeenCalledWith(supabase, profile, null);
		expect(getFollowListWithStates).not.toHaveBeenCalled();
	});

	it("取得に失敗したら 503 にする（「続きなし」と見せない）", async () => {
		vi.mocked(getFollowListWithStates).mockRejectedValueOnce(new Error("boom"));
		expect((await get(`direction=followers&${CURSOR_QUERY}`).response).status).toBe(503);
	});
});
