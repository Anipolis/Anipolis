import { describe, expect, it, vi } from "vitest";
import { chainableRpc } from "../../test/chainable-rpc.ts";

vi.mock("#lib/server/queries.ts", async (importOriginal) => {
	const original = await importOriginal<typeof import("#lib/server/queries.ts")>();
	return {
		...original,
		// 件数の付与はこのテストの対象外。見せない投稿（ミュート・ブロック・まだ見ていない話数の実況）を
		// 除くところだけをまねる: hidden の行を落とし、残りをそのまま返す
		enrichPostsWithCounts: vi.fn(async (_supabase: unknown, rows: { hidden?: boolean }[]) =>
			rows.filter((row) => !row.hidden),
		),
		getAnimeRankingTrending: vi.fn(async () => []),
	};
});

import { load } from "./+page.server";

type Call = { table: string; method: string; args: unknown[] };
type TableResult = { data: unknown; error: { message: string } | null };
/** 投稿は、.or() に渡した検索の条件と、続きの目印の条件（2つ目の .or()）ごとに結果を変えられる */
type TableSource = TableResult | ((orFilter: string | undefined, cursorFilter: string | undefined) => TableResult);

/** 先に出す投稿（本文一致と引用）の条件にだけ入る文字列 */
const QUOTES_ONLY = "broadcast_room_session_id.is.null";
const PRIORITY_FILTER =
	'content.ilike."%レイアース%",and(anime_id.in.(17644),broadcast_room_session_id.is.null,episode_room_id.is.null,event_id.is.null,cw_anime_id.is.null)';
const ROOM_FILTER =
	"and(anime_id.in.(17644),event_id.is.null,cw_anime_id.is.null,or(broadcast_room_session_id.not.is.null,episode_room_id.not.is.null))";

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
		const orFilters: string[] = [];
		const chain: Record<string, unknown> = {
			// biome-ignore lint/suspicious/noThenProperty: supabase のクエリと同じく await できる形にする
			then: (resolve: (value: TableResult) => unknown) =>
				resolve(typeof source === "function" ? source(orFilters[0], orFilters[1]) : source),
		};
		for (const method of ["select", "or", "ilike", "eq", "in", "order", "limit", "range"]) {
			chain[method] = (...args: unknown[]) => {
				calls.push({ table, method, args });
				if (method === "or") orFilters.push(args[0] as string);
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

		// 先に出す分（本文一致と引用）と、残りの枠を埋める分（ルームへの投稿）の2回。並べて投げるので順番は見ない
		expect(postsFilters).toHaveLength(2);
		expect(postsFilters).toEqual(expect.arrayContaining([PRIORITY_FILTER, ROOM_FILTER]));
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
	type Row = { id: string; content: string; anime_id: number; created_at: string; hidden?: boolean };
	// 新しい順に並んだ行。n が大きいほど古い
	const post = (prefix: string, n: number, hidden = false): Row => ({
		id: `${prefix}${n}`,
		content: "",
		anime_id: 17644,
		created_at: `2026-12-01T00:${String(59 - Math.floor(n / 60)).padStart(2, "0")}:${String(59 - (n % 60)).padStart(2, "0")}+00:00`,
		...(hidden ? { hidden } : {}),
	});
	const posts = (prefix: string, count: number, options: { from?: number; hidden?: boolean } = {}) =>
		Array.from({ length: count }, (_, i) => post(prefix, (options.from ?? 1) + i, options.hidden));
	const ok = (data: Row[]): TableResult => ({ data, error: null });
	const timeout: TableResult = { data: null, error: { message: "timeout" } };
	/** 先に出す投稿とルームへの投稿を、それぞれ30件ずつのページに切って返す */
	const paged = (priority: Row[] | TableResult, rooms: Row[] | TableResult) => {
		const requests: string[] = [];
		const source = (orFilter: string | undefined, cursorFilter: string | undefined): TableResult => {
			const tier = orFilter?.includes(QUOTES_ONLY) ? "priority" : "rooms";
			requests.push(cursorFilter ? `${tier}:next` : tier);
			const rows = tier === "priority" ? priority : rooms;
			if (!Array.isArray(rows)) return rows;
			// 目印の条件（created_at.lt.<時刻>,…）より古い行から30件
			const before = /^created_at\.lt\.([^,]+),/.exec(cursorFilter ?? "")?.[1];
			const start = before ? rows.findIndex((row) => row.created_at < before) : 0;
			return ok(start < 0 ? [] : rows.slice(start, start + 30));
		};
		return { source, requests };
	};
	const postIds = (data: { posts: unknown[] }) => (data.posts as { id: string }[]).map((row) => row.id);
	const idsOf = (rows: Row[]) => rows.map((row) => row.id);
	const search = async (priority: Row[] | TableResult, rooms: Row[] | TableResult) => {
		const { source, requests } = paged(priority, rooms);
		const { data } = await runLoad("レイアース", ids(17644), { posts: source });
		return { data, requests };
	};

	it("先に本文一致と引用を出し、その後ろをルームへの投稿で埋める", async () => {
		const { data, requests } = await search(posts("q", 2), posts("r", 2));
		expect(postIds(data)).toEqual(["q1", "q2", "r1", "r2"]);
		expect(requests.sort()).toEqual(["priority", "rooms"]);
	});

	it("本文も一致するルームへの投稿は、先に出した分と重ねない", async () => {
		const both = post("q", 1);
		const { data } = await search([both, post("q", 2)], [post("r", 1), both, post("r", 2)]);
		expect(postIds(data)).toEqual(["q1", "q2", "r1", "r2"]);
	});

	it("本文一致と引用だけで30件あれば、ルームへの投稿は出さない", async () => {
		const { data } = await search(posts("q", 30), posts("r", 30));
		expect(postIds(data)).toEqual(idsOf(posts("q", 30)));
	});

	it("合わせて30件を超えたら、ルームへの投稿の側を切る", async () => {
		const { data } = await search(posts("q", 5), posts("r", 30));
		expect(postIds(data)).toEqual(idsOf([...posts("q", 5), ...posts("r", 25)]));
	});

	it("先に出す30件がすべて見せない投稿でも、見せられるルームへの投稿を出す（Codex P2）", async () => {
		// 30件とも投稿者をミュートしている。除く前の数で枠を決めると、ルームへの投稿が全部切られて0件になる
		const { data } = await search(posts("q", 30, { hidden: true }), posts("r", 3));
		expect(postIds(data)).toEqual(["r1", "r2", "r3"]);
		expect(data["postsFailed"]).toBe(false);
	});

	it("見せない投稿で空いた枠の数だけ、ルームへの投稿で埋める", async () => {
		const priority = [...posts("q", 4), ...posts("q", 6, { from: 5, hidden: true })];
		const { data } = await search(priority, posts("r", 30));
		expect(postIds(data)).toEqual(idsOf([...posts("q", 4), ...posts("r", 26)]));
	});

	it("先に出す投稿が見せない投稿で減ったら、まず本文一致と引用の続きを取り足す", async () => {
		// 1ページ目の30件のうち10件が隠れ、2ページ目に見せられる引用がまだ15件ある
		const priority = [
			...posts("q", 20),
			...posts("q", 10, { from: 21, hidden: true }),
			...posts("q", 15, { from: 31 }),
		];
		const { data, requests } = await search(priority, posts("r", 30));
		// 引用35件のうち先頭の30件。ルームへの投稿より、作品について書いた投稿を先に出す
		expect(postIds(data)).toEqual(idsOf([...posts("q", 20), ...posts("q", 10, { from: 31 })]));
		expect(requests).toContain("priority:next");
	});

	it("ルームへの投稿の1ページ目がすべて見せない投稿なら、続きを取り足して埋める", async () => {
		// 最新話をまだ見ていないと、新しい実況が30件まとめて隠れる。その前の話数の実況は見せられる
		const rooms = [...posts("r", 30, { hidden: true }), ...posts("r", 5, { from: 31 })];
		const { data, requests } = await search(posts("q", 2), rooms);
		expect(postIds(data)).toEqual(idsOf([...posts("q", 2), ...posts("r", 5, { from: 31 })]));
		expect(requests).toContain("rooms:next");
	});

	it("ルームへの投稿だけ読めなかったときは、読めた分を出す", async () => {
		const { data } = await search(posts("q", 1), timeout);
		expect(postIds(data)).toEqual(["q1"]);
		expect(data["postsFailed"]).toBe(false);
	});

	it("ルームへの投稿が読めず、ほかに1件も無いときは、見つからないと見せず失敗にする", async () => {
		const { data } = await search([], timeout);
		expect(data.posts).toEqual([]);
		expect(data["postsFailed"]).toBe(true);
	});

	it("ルームへの投稿が読めず、先に出す投稿もすべて見せない投稿なら、失敗にする", async () => {
		const { data } = await search(posts("q", 3, { hidden: true }), timeout);
		expect(data.posts).toEqual([]);
		expect(data["postsFailed"]).toBe(true);
	});

	it("本文一致と引用が読めなかったときは失敗にする", async () => {
		const { data } = await search(timeout, posts("r", 1));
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
