import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "#lib/supabase/database.types.ts";

const page = (id: string) => ({ posts: [{ id }], error: null, nextCursor: null });

vi.mock("#lib/server/queries.ts", () => ({
	fillTimelinePage: vi.fn((fetchPage: (cursor: unknown) => unknown, cursor: unknown) => fetchPage(cursor)),
	getProfileTimelinePage: vi.fn(async () => page("timeline")),
	getProfileImagePostsPage: vi.fn(async () => page("image")),
	getLikedPostsPage: vi.fn(async () => page("liked")),
	getBookmarkedPostsPage: vi.fn(async () => page("bookmarked")),
	getUserActivityPage: vi.fn(async () => page("activity")),
}));

import {
	getBookmarkedPostsPage,
	getLikedPostsPage,
	getProfileImagePostsPage,
	getProfileTimelinePage,
	getUserActivityPage,
} from "#lib/server/queries.ts";
import { getProfileActivityPage, getProfilePostsPage, isProfilePostsTab } from "./profile-lists";

const supabase = {} as SupabaseClient<Database>;
const CURSOR = { createdAt: "2026-12-24T03:00:00.123456+00:00", id: "22222222-2222-4222-8222-222222222222" };
const OWNER = { id: "owner", username: "owner", display_name: "持ち主", avatar_url: null, list_is_public: true };
const FOLLOWER = { id: "viewer", isOwn: false, canViewContent: true };
const SELF = { id: "owner", isOwn: true, canViewContent: true };
const EMPTY = { items: [], error: null, nextCursor: null };

beforeEach(() => {
	vi.clearAllMocks();
});

describe("getProfilePostsPage（プロフィールの投稿・画像・いいね・ブックマーク）", () => {
	it("投稿タブは、リポストの行に出す持ち主の名前を渡して、目印より前を読む", async () => {
		const result = await getProfilePostsPage(supabase, OWNER, FOLLOWER, "posts", CURSOR);
		expect(result).toEqual({ items: [{ id: "timeline" }], error: null, nextCursor: null });
		expect(getProfileTimelinePage).toHaveBeenCalledWith(
			supabase,
			{ id: "owner", username: "owner", display_name: "持ち主", avatar_url: null },
			"viewer",
			{ cursor: CURSOR },
		);
	});

	it("画像タブは画像付きの投稿を読む", async () => {
		const result = await getProfilePostsPage(supabase, OWNER, FOLLOWER, "images", undefined);
		expect(result.items).toEqual([{ id: "image" }]);
		expect(getProfileImagePostsPage).toHaveBeenCalledWith(supabase, "owner", "viewer", { cursor: undefined });
	});

	it("いいね・ブックマークは本人だけに返す", async () => {
		expect(await getProfilePostsPage(supabase, OWNER, FOLLOWER, "likes", CURSOR)).toEqual(EMPTY);
		expect(await getProfilePostsPage(supabase, OWNER, FOLLOWER, "bookmarks", CURSOR)).toEqual(EMPTY);
		expect(getLikedPostsPage).not.toHaveBeenCalled();
		expect(getBookmarkedPostsPage).not.toHaveBeenCalled();

		expect((await getProfilePostsPage(supabase, OWNER, SELF, "likes", CURSOR)).items).toEqual([{ id: "liked" }]);
		expect((await getProfilePostsPage(supabase, OWNER, SELF, "bookmarks", CURSOR)).items).toEqual([
			{ id: "bookmarked" },
		]);
		expect(getLikedPostsPage).toHaveBeenCalledWith(supabase, "owner", "owner", CURSOR);
		expect(getBookmarkedPostsPage).toHaveBeenCalledWith(supabase, "owner", CURSOR);
	});

	it("鍵アカウントのフォロワーでない人と、ログインしていない人には読まずに空を返す", async () => {
		const stranger = { id: "viewer", isOwn: false, canViewContent: false };
		const guest = { id: null, isOwn: false, canViewContent: true };
		expect(await getProfilePostsPage(supabase, OWNER, stranger, "posts", CURSOR)).toEqual(EMPTY);
		expect(await getProfilePostsPage(supabase, OWNER, guest, "posts", CURSOR)).toEqual(EMPTY);
		expect(await getProfilePostsPage(supabase, OWNER, guest, "images", CURSOR)).toEqual(EMPTY);
		expect(getProfileTimelinePage).not.toHaveBeenCalled();
		expect(getProfileImagePostsPage).not.toHaveBeenCalled();
	});

	it("取得の失敗は、空の一覧にせず失敗として返す", async () => {
		vi.mocked(getProfileTimelinePage).mockResolvedValueOnce({
			posts: [],
			error: { code: "57014" },
			nextCursor: null,
		});
		const result = await getProfilePostsPage(supabase, OWNER, FOLLOWER, "posts", CURSOR);
		expect(result.error).toEqual({ code: "57014" });
	});

	it("投稿が並ぶタブの名前だけを通す", () => {
		expect(["posts", "images", "likes", "bookmarks"].every(isProfilePostsTab)).toBe(true);
		expect(isProfilePostsTab("activity")).toBe(false);
		expect(isProfilePostsTab("list")).toBe(false);
		expect(isProfilePostsTab(null)).toBe(false);
	});
});

describe("getProfileActivityPage（プロフィールのアクティビティ）", () => {
	it("マイリストを見せる相手には、ログインしていなくても返す", async () => {
		const guest = { id: null, isOwn: false, canViewContent: true };
		const result = await getProfileActivityPage(supabase, OWNER, guest, CURSOR);
		expect(result.items).toEqual([{ id: "activity" }]);
		expect(getUserActivityPage).toHaveBeenCalledWith(supabase, "owner", null, { before: CURSOR });
	});

	it("マイリストが非公開なら本人だけ、鍵アカウントはフォロワーだけに返す", async () => {
		const hidden = { ...OWNER, list_is_public: false };
		expect(await getProfileActivityPage(supabase, hidden, FOLLOWER, CURSOR)).toEqual(EMPTY);
		expect(
			await getProfileActivityPage(
				supabase,
				OWNER,
				{ id: "viewer", isOwn: false, canViewContent: false },
				CURSOR,
			),
		).toEqual(EMPTY);
		expect(getUserActivityPage).not.toHaveBeenCalled();

		expect((await getProfileActivityPage(supabase, hidden, SELF, undefined)).items).toEqual([{ id: "activity" }]);
		expect(getUserActivityPage).toHaveBeenCalledWith(supabase, "owner", "owner", {});
	});
});
