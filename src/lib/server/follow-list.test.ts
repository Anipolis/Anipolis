import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "#lib/supabase/database.types.ts";
import { canViewFollowLists } from "./follow-list.ts";

/** follows を読んだ結果（見ている人がその人をフォローしているか）だけを返す */
function fakeSupabase(follow: { data: unknown; error: unknown }) {
	const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => follow };
	const from = vi.fn(() => chain);
	return { client: { from } as unknown as SupabaseClient<Database>, from };
}

const PRIVATE = { id: "owner", is_private: true };

describe("canViewFollowLists（フォロワー・フォロー中の一覧を見せてよい相手）", () => {
	it("公開アカウントの一覧は誰にでも見せ、フォローの関係は読まない", async () => {
		const { client, from } = fakeSupabase({ data: null, error: null });
		expect(await canViewFollowLists(client, { id: "owner", is_private: false }, null)).toBe(true);
		expect(from).not.toHaveBeenCalled();
	});

	it("鍵アカウントの一覧は、本人と承認されたフォロワーだけに見せる", async () => {
		const follower = fakeSupabase({ data: { follower_id: "viewer" }, error: null });
		expect(await canViewFollowLists(follower.client, PRIVATE, "viewer")).toBe(true);
		expect(await canViewFollowLists(follower.client, PRIVATE, "owner")).toBe(true);

		const stranger = fakeSupabase({ data: null, error: null });
		expect(await canViewFollowLists(stranger.client, PRIVATE, "viewer")).toBe(false);
		expect(await canViewFollowLists(stranger.client, PRIVATE, null)).toBe(false);
	});

	it("フォローしているかを読めなかったときは見せない", async () => {
		const { client } = fakeSupabase({ data: null, error: { message: "boom" } });
		expect(await canViewFollowLists(client, PRIVATE, "viewer")).toBe(false);
	});
});
