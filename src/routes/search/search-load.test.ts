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
/** 投稿は、.or() に渡したフィルターごとに結果を変えられる */
type TableSource = TableResult | ((orFilter: string | undefined) => TableResult);

const QUOTES_ONLY = "broadcast_room_session_id.is.null";

function fakeSupabase(anime: TableResult, overrides: Record<string, TableSource> = {}) {
	const calls: Call[] = [];
	const results: Record<string, TableSource> = {
		anime,
		posts: { data: [{ id: "p1", content: "", anime_id: 17644 }], error: null },
		profiles: { data: [], error: null },
		// ユーザーの行の「フォローする」ボタンの状態
		follows: { data: [], error: null },
		follow_requests: { data: [], error: null },
		...overrides,
	};
	const from = vi.fn((table: string) => {
		const source = results[table];
		if (!source) throw new Error(`unexpected table: ${table}`);
		let orFilter: string | undefined;
		const chain: Record<string, unknown> = {
			// biome-ignore lint/suspicious/noThenProperty: supabase のクエリと同じく await できる形にする
			then: (resolve: (value: TableResult) => unknown) =>
				resolve(typeof source === "function" ? source(orFilter) : source),
		};
		for (const method of ["select", "or", "ilike", "eq", "in", "order", "limit", "range"]) {
			chain[method] = (...args: unknown[]) => {
				calls.push({ table, method, args });
				if (method === "or") orFilter = args[0] as string;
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
	overrides: Record<string, TableSource> = {},
	user: { id: string } | null = { id: "viewer" },
) {
	const { client, calls } = fakeSupabase(anime, overrides);
	const url = new URL(`http://localhost/search?q=${encodeURIComponent(q)}`);
	const event = {
		url,
		locals: { supabase: client, safeGetSession: async () => ({ user, session: null }) },
	} as unknown as Parameters<typeof load>[0];
	const data = (await load(event)) as { posts: unknown[] } & Record<string, unknown>;
	const postsFilters = calls.filter((c) => c.table === "posts" && c.method === "or").map((c) => c.args[0] as string);
	const postsFilter = postsFilters[0];
	const animeQueried = calls.some((c) => c.table === "anime");
	return { data, postsFilter, postsFilters, animeQueried };
}

const ids = (...values: number[]) => ({ data: values.map((id) => ({ id })), error: null });

describe("search page load: posts quoting the matched anime", () => {
	it("finds quoted posts of 魔法騎士レイアース when searching レイアース", async () => {
		const { data, postsFilters } = await runLoad("レイアース", ids(17644));

		// 先に出す分（本文一致と引用）と、全体（ルームへの投稿も含む）の2回
		expect(postsFilters).toEqual([
			'content.ilike."%レイアース%",and(anime_id.in.(17644),broadcast_room_session_id.is.null,episode_room_id.is.null,event_id.is.null,cw_anime_id.is.null)',
			'content.ilike."%レイアース%",and(anime_id.in.(17644),event_id.is.null,cw_anime_id.is.null)',
		]);
		// 両方に出てくる投稿は1回だけ
		expect(data.posts).toHaveLength(1);
		// 作品欄にも出す
		expect(data["animeMatches"]).toEqual([{ id: 17644 }]);
		expect(data["hasMoreAnime"]).toBe(false);
	});

	it("searches body text only for one-character queries and skips the anime lookup", async () => {
		const { postsFilters, animeQueried } = await runLoad("の", ids(1));

		expect(animeQueried).toBe(false);
		// 作品一致が無いときは、問い合わせは1回
		expect(postsFilters).toEqual(['content.ilike."%の%"']);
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

describe("search page load: 本文一致と引用を先に、ルームへの投稿は残りの枠に", () => {
	const post = (id: string) => ({ id, content: "", anime_id: 17644 });
	const posts = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => post(`${prefix}${i + 1}`));
	const byFilter =
		(priority: TableResult, all: TableResult) =>
		(orFilter: string | undefined): TableResult =>
			orFilter?.includes(QUOTES_ONLY) ? priority : all;
	const postIds = (data: { posts: unknown[] }) => (data.posts as { id: string }[]).map((row) => row.id);

	it("先に本文一致と引用を出し、その後ろをルームへの投稿で埋める", async () => {
		// 全体は新しい順で、ルームへの投稿（r1・r2）の間に引用（q1）が挟まっている
		const source = byFilter(
			{ data: [post("q1"), post("q2")], error: null },
			{ data: [post("r1"), post("q1"), post("r2"), post("q2")], error: null },
		);
		const { data } = await runLoad("レイアース", ids(17644), { posts: source });
		expect(postIds(data)).toEqual(["q1", "q2", "r1", "r2"]);
	});

	it("本文一致と引用だけで30件あれば、ルームへの投稿は出さない", async () => {
		const source = byFilter({ data: posts("q", 30), error: null }, { data: posts("r", 30), error: null });
		const { data } = await runLoad("レイアース", ids(17644), { posts: source });
		expect(postIds(data)).toEqual(posts("q", 30).map((row) => row.id));
	});

	it("合わせて30件を超えたら、ルームへの投稿の側を切る", async () => {
		const source = byFilter({ data: posts("q", 5), error: null }, { data: posts("r", 30), error: null });
		const { data } = await runLoad("レイアース", ids(17644), { posts: source });
		expect(postIds(data)).toEqual([...posts("q", 5), ...posts("r", 25)].map((row) => row.id));
	});

	it("ルームへの投稿だけ読めなかったときは、読めた分を出す", async () => {
		const source = byFilter({ data: [post("q1")], error: null }, { data: null, error: { message: "timeout" } });
		const { data } = await runLoad("レイアース", ids(17644), { posts: source });
		expect(postIds(data)).toEqual(["q1"]);
		expect(data["postsFailed"]).toBe(false);
	});

	it("ルームへの投稿が読めず、ほかに1件も無いときは、見つからないと見せず失敗にする", async () => {
		const source = byFilter({ data: [], error: null }, { data: null, error: { message: "timeout" } });
		const { data } = await runLoad("レイアース", ids(17644), { posts: source });
		expect(data.posts).toEqual([]);
		expect(data["postsFailed"]).toBe(true);
	});

	it("本文一致と引用が読めなかったときは失敗にする", async () => {
		const source = byFilter({ data: null, error: { message: "timeout" } }, { data: [post("r1")], error: null });
		const { data } = await runLoad("レイアース", ids(17644), { posts: source });
		expect(data.posts).toEqual([]);
		expect(data["postsFailed"]).toBe(true);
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
