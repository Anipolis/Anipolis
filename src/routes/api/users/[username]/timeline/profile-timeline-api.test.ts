import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/server/queries.ts", () => ({ checkIsFollowing: vi.fn(async () => false) }));
vi.mock("#lib/server/profile-lists.ts", async (importOriginal) => ({
	isProfilePostsTab: (await importOriginal<typeof import("#lib/server/profile-lists.ts")>()).isProfilePostsTab,
	getProfilePostsPage: vi.fn(async () => ({ items: [{ id: "p1" }], error: null, nextCursor: null })),
	getProfileActivityPage: vi.fn(async () => ({ items: [{ id: "a1" }], error: null, nextCursor: null })),
}));

import { getProfileActivityPage, getProfilePostsPage } from "#lib/server/profile-lists.ts";
import { checkIsFollowing } from "#lib/server/queries.ts";
import { GET } from "./+server";

const CURSOR = { createdAt: "2026-12-24T03:00:00.123456+00:00", id: "22222222-2222-4222-8222-222222222222" };
const CURSOR_QUERY = `before=${encodeURIComponent(CURSOR.createdAt)}&before_id=${CURSOR.id}`;
const OWNER = {
	id: "owner",
	username: "alice",
	display_name: "ありす",
	avatar_url: null,
	is_private: false,
	list_is_public: true,
};

function get(query: string, options: { userId?: string | null; owner?: typeof OWNER | null } = {}) {
	const { userId = "viewer", owner = OWNER } = options;
	const lookup = { select: () => lookup, eq: () => lookup, maybeSingle: async () => ({ data: owner }) };
	const event = {
		params: { username: "alice" },
		url: new URL(`http://localhost/api/users/alice/timeline?${query}`),
		locals: {
			supabase: { from: () => lookup },
			safeGetSession: async () => ({ user: userId ? { id: userId } : null, session: null }),
		},
	};
	return GET(event as unknown as Parameters<typeof GET>[0]);
}

/** 入口が決めた「見ている人」（一覧を見せる相手の判定に使う） */
const viewerOf = (mock: typeof getProfilePostsPage | typeof getProfileActivityPage) =>
	vi.mocked(mock).mock.calls[0]?.[2];

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(checkIsFollowing).mockResolvedValue(false);
	vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/users/[username]/timeline（プロフィールのタブの続きの1ページ）", () => {
	it("開いているタブの続きを返し、見る人ごとの内容なので共有のキャッシュに載せない", async () => {
		const response = await get(`tab=images&${CURSOR_QUERY}`);
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(await response.json()).toEqual({ items: [{ id: "p1" }], nextCursor: null });
		expect(vi.mocked(getProfilePostsPage).mock.calls[0]?.slice(3)).toEqual(["images", CURSOR]);
		expect(viewerOf(getProfilePostsPage)).toEqual({ id: "viewer", isOwn: false, canViewContent: true });
	});

	it("tab を省くと投稿、activity はアクティビティを返す", async () => {
		await get(CURSOR_QUERY);
		expect(vi.mocked(getProfilePostsPage).mock.calls[0]?.[3]).toBe("posts");
		const response = await get(`tab=activity&${CURSOR_QUERY}`);
		expect(await response.json()).toEqual({ items: [{ id: "a1" }], nextCursor: null });
	});

	it("鍵アカウントは、フォローしている人と本人だけを「見せてよい相手」にする", async () => {
		const locked = { ...OWNER, is_private: true };
		await get(`tab=posts&${CURSOR_QUERY}`, { owner: locked });
		expect(viewerOf(getProfilePostsPage)).toEqual({ id: "viewer", isOwn: false, canViewContent: false });

		vi.mocked(getProfilePostsPage).mockClear();
		vi.mocked(checkIsFollowing).mockResolvedValue(true);
		await get(`tab=posts&${CURSOR_QUERY}`, { owner: locked });
		expect(viewerOf(getProfilePostsPage)).toEqual({ id: "viewer", isOwn: false, canViewContent: true });

		vi.mocked(getProfilePostsPage).mockClear();
		await get(`tab=likes&${CURSOR_QUERY}`, { owner: locked, userId: "owner" });
		expect(viewerOf(getProfilePostsPage)).toEqual({ id: "owner", isOwn: true, canViewContent: true });
	});

	it("ログインしていない人は、鍵アカウントを見せてよい相手にしない", async () => {
		await get(`tab=activity&${CURSOR_QUERY}`, { owner: { ...OWNER, is_private: true }, userId: null });
		expect(viewerOf(getProfileActivityPage)).toEqual({ id: null, isOwn: false, canViewContent: false });
		expect(checkIsFollowing).not.toHaveBeenCalled();
	});

	it("知らない tab・目印の不備と、いない人は断る", async () => {
		expect((await get(`tab=list&${CURSOR_QUERY}`)).status).toBe(400);
		expect((await get("tab=posts")).status).toBe(400);
		expect((await get(`tab=posts&${CURSOR_QUERY}`, { owner: null })).status).toBe(404);
		expect(getProfilePostsPage).not.toHaveBeenCalled();
	});

	it("取得に失敗したら 503 にする（「続きなし」と見せない）", async () => {
		vi.mocked(getProfilePostsPage).mockResolvedValueOnce({ items: [], error: { code: "57014" }, nextCursor: null });
		expect((await get(`tab=posts&${CURSOR_QUERY}`)).status).toBe(503);
	});
});
