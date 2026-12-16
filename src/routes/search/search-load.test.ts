import { describe, expect, it, vi } from "vitest";
import { chainableRpc } from "../../test/chainable-rpc.ts";

vi.mock("#lib/server/queries.ts", async (importOriginal) => {
	const original = await importOriginal<typeof import("#lib/server/queries.ts")>();
	return {
		...original,
		// 件数・ミュートの付与はこのテストの対象外。取得した行をそのまま返す
		enrichPostsWithCounts: vi.fn(async (_supabase: unknown, rows: unknown[]) => rows),
		getAnimeRankingTrending: vi.fn(async () => []),
	};
});

import { load } from "./+page.server";

type Call = { table: string; method: string; args: unknown[] };
type TableResult = { data: unknown; error: { message: string } | null };

function fakeSupabase(anime: TableResult, overrides: Record<string, TableResult> = {}) {
	const calls: Call[] = [];
	const results: Record<string, TableResult> = {
		anime,
		posts: { data: [{ id: "p1", content: "", anime_id: 17644 }], error: null },
		profiles: { data: [], error: null },
		// ユーザーの行の「フォローする」ボタンの状態
		follows: { data: [], error: null },
		follow_requests: { data: [], error: null },
		...overrides,
	};
	const from = vi.fn((table: string) => {
		const result = results[table];
		if (!result) throw new Error(`unexpected table: ${table}`);
		const chain = Object.assign(Promise.resolve(result), {}) as Promise<unknown> & Record<string, unknown>;
		for (const method of ["select", "or", "ilike", "eq", "in", "order", "limit", "range"]) {
			chain[method] = (...args: unknown[]) => {
				calls.push({ table, method, args });
				return chain;
			};
		}
		return chain;
	});
	const rpc = vi.fn(chainableRpc(async () => ({ data: [], error: null })));
	return { client: { from, rpc }, calls };
}

async function runLoad(
	q: string,
	anime: TableResult,
	overrides: Record<string, TableResult> = {},
	user: { id: string } | null = { id: "viewer" },
) {
	const { client, calls } = fakeSupabase(anime, overrides);
	const url = new URL(`http://localhost/search?q=${encodeURIComponent(q)}`);
	const event = {
		url,
		locals: { supabase: client, safeGetSession: async () => ({ user, session: null }) },
	} as unknown as Parameters<typeof load>[0];
	const data = (await load(event)) as { posts: unknown[] } & Record<string, unknown>;
	const postsFilter = calls.find((c) => c.table === "posts" && c.method === "or")?.args[0] as string | undefined;
	const animeQueried = calls.some((c) => c.table === "anime");
	return { data, postsFilter, animeQueried };
}

const ids = (...values: number[]) => ({ data: values.map((id) => ({ id })), error: null });

describe("search page load: posts quoting the matched anime", () => {
	it("finds quoted posts of 魔法騎士レイアース when searching レイアース", async () => {
		const { data, postsFilter } = await runLoad("レイアース", ids(17644));

		expect(postsFilter).toBe(
			'content.ilike."%レイアース%",and(anime_id.in.(17644),broadcast_room_session_id.is.null,episode_room_id.is.null,event_id.is.null,cw_anime_id.is.null)',
		);
		expect(data.posts).toHaveLength(1);
		// 作品欄にも出す
		expect(data["animeMatches"]).toEqual([{ id: 17644 }]);
		expect(data["hasMoreAnime"]).toBe(false);
	});

	it("searches body text only for one-character queries and skips the anime lookup", async () => {
		const { postsFilter, animeQueried } = await runLoad("の", ids(1));

		expect(animeQueried).toBe(false);
		expect(postsFilter).toBe('content.ilike."%の%"');
	});

	it("falls back to body text when too many anime match", async () => {
		const many = ids(...Array.from({ length: 51 }, (_, i) => i + 1));
		const { data, postsFilter } = await runLoad("ぼっち", many);

		expect(postsFilter).toBe('content.ilike."%ぼっち%"');
		// 作品欄は5件まで出し、続きはアニメの一覧へ案内する
		expect(data["animeMatches"]).toHaveLength(5);
		expect(data["hasMoreAnime"]).toBe(true);
	});

	it("falls back to body text when the anime lookup fails", async () => {
		const { data, postsFilter } = await runLoad("レイアース", { data: null, error: { message: "boom" } });

		expect(postsFilter).toBe('content.ilike."%レイアース%"');
		expect(data.posts).toHaveLength(1);
		expect(data["animeMatches"]).toEqual([]);
	});
});

describe("search page load: failures are not shown as empty results（#262）", () => {
	const failed = { data: null, error: { message: "statement timeout" } };

	it("投稿の検索だけ失敗したら、投稿は失敗として返し、ユーザーは出す", async () => {
		const users = { data: [{ id: "u1", username: "alice", display_name: null, avatar_url: null }], error: null };
		const { data } = await runLoad("alice", ids(), { posts: failed, profiles: users });
		expect(data["postsFailed"]).toBe(true);
		expect(data["usersFailed"]).toBe(false);
		expect(data.posts).toEqual([]);
		// 行には「フォローする」ボタンの状態が付く（フォローしていない相手は none）
		expect(data["users"]).toEqual([expect.objectContaining({ id: "u1", follow_state: "none" })]);
	});

	it("ユーザーの検索だけ失敗したら、投稿は出し、ユーザーは失敗として返す", async () => {
		const { data } = await runLoad("alice", ids(), { profiles: failed });
		expect(data["postsFailed"]).toBe(false);
		expect(data["usersFailed"]).toBe(true);
		expect(data.posts).toHaveLength(1);
	});
});

describe("search page load: 未ログイン", () => {
	it("投稿は検索せず、作品とアカウントを返す", async () => {
		const users = { data: [{ id: "u1", username: "alice", display_name: null, avatar_url: null }], error: null };
		const { data, postsFilter } = await runLoad("レイアース", ids(17644), { profiles: users }, null);
		expect(postsFilter).toBeUndefined();
		expect(data["animeMatches"]).toEqual([{ id: 17644 }]);
		expect(data.posts).toEqual([]);
		expect(data["postsFailed"]).toBe(false);
		expect(data["users"]).toHaveLength(1);
	});
});
