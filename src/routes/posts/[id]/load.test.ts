import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Post, RawPost } from "#lib/types.ts";

const enrichPostsWithCounts = vi.hoisted(() => vi.fn());

vi.mock("#lib/server/queries.ts", () => ({
	enrichPostsWithCounts,
}));

import { load } from "./+page.server";

const POST_UUID = "123e4567-e89b-12d3-a456-426614174000";
const SHORT_ID = "aB3dE5fG7h";

function makeRawPost(overrides: Partial<RawPost> = {}): RawPost {
	return {
		id: POST_UUID,
		short_id: SHORT_ID,
		user_id: "user-1",
		parent_id: null,
		quoted_post_id: null,
		content: "テスト投稿",
		created_at: "2026-10-14T00:00:00Z",
		image_urls: [],
		anime_id: null,
		event_id: null,
		broadcast_room_session_id: null,
		episode_room_id: null,
		cw_anime_id: null,
		profiles: { username: "alice", display_name: "Alice", avatar_url: null },
		post_hashtags: [],
		...overrides,
	};
}

function makeSupabase(row: RawPost | null) {
	const eq = vi.fn(() => ({
		maybeSingle: vi.fn().mockResolvedValue({ data: row }),
	}));
	const select = vi.fn(() => ({ eq }));
	const from = vi.fn(() => ({ select }));
	return { from, select, eq };
}

function runLoad(paramId: string, supabase: ReturnType<typeof makeSupabase>) {
	return load({
		params: { id: paramId },
		url: new URL(`https://anipolis.net/posts/${paramId}`),
		locals: {
			supabase: supabase as never,
			safeGetSession: vi.fn().mockResolvedValue({ user: null }),
		},
	} as never);
}

describe("posts/[id] load（#6 NanoID & 旧 UUID 互換）", () => {
	beforeEach(() => {
		enrichPostsWithCounts.mockReset();
	});

	it("10文字の short_id で short_id 列を検索して投稿を返す", async () => {
		const raw = makeRawPost();
		const supabase = makeSupabase(raw);
		enrichPostsWithCounts.mockResolvedValue([{ id: POST_UUID, short_id: SHORT_ID, content: raw.content } as Post]);

		const result = await runLoad(SHORT_ID, supabase);
		expect(supabase.eq).toHaveBeenCalledWith("short_id", SHORT_ID);
		expect(result).toBeTruthy();
		if (!result) throw new Error("expected load result");
		const resolved = await (result["enrichedData"] as Promise<{ post: Post; parentPost: Post | null }>);
		expect(resolved.post.id).toBe(POST_UUID);
		expect(resolved.post.short_id).toBe(SHORT_ID);
	});

	it("旧 UUID URL で通常投稿を開いたときは short_id の正規 URL へ 308 リダイレクトする", async () => {
		const supabase = makeSupabase(makeRawPost());
		await expect(runLoad(POST_UUID, supabase)).rejects.toMatchObject({
			status: 308,
			location: `/posts/${SHORT_ID}`,
		});
		expect(supabase.eq).toHaveBeenCalledWith("id", POST_UUID);
	});

	it("話数ルームの投稿はルームの ?post=<short_id> へ 307 リダイレクトする", async () => {
		const raw = makeRawPost({ episode_room_id: "room-15" });
		const supabase = makeSupabase(raw);
		enrichPostsWithCounts.mockResolvedValue([
			{
				id: POST_UUID,
				short_id: SHORT_ID,
				parent_id: null,
				episode_room_id: "room-15",
				anime_quote: {
					id: "1129",
					title: "作品A",
					cover_url: null,
					official_hashtag: null,
					room_href: "/rooms/anime/1129/ep/15",
					episode_number: 15,
					episode_room: true,
					meta: "",
					avg_score: null,
				},
			} as Post,
		]);

		await expect(runLoad(POST_UUID, supabase)).rejects.toMatchObject({
			status: 307,
			location: `/rooms/anime/1129/ep/15?post=${SHORT_ID}`,
		});
	});

	it("short_id でも UUID でもない不正な ID は DB を呼ばずに 404 を返す", async () => {
		const supabase = makeSupabase(null);
		await expect(runLoad("invalid!", supabase)).rejects.toMatchObject({ status: 404 });
		expect(supabase.from).not.toHaveBeenCalled();
	});

	it("存在しない・RLS で見えない UUID はリダイレクトせず 404 を返す", async () => {
		const supabase = makeSupabase(null);
		await expect(runLoad(POST_UUID, supabase)).rejects.toMatchObject({ status: 404 });
		expect(supabase.eq).toHaveBeenCalledWith("id", POST_UUID);
	});
});
