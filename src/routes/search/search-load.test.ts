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
	"and(anime_id.in.(17644),event_id.is.null,or(broadcast_room_session_id.not.is.null,episode_room_id.not.is.null),cw_anime_id.is.null)";
/** 「最新」は分けずに、本文一致・引用・ルームへの投稿を1つの条件で読む */
const ALL_FILTER = 'content.ilike."%レイアース%",and(anime_id.in.(17644),event_id.is.null,cw_anime_id.is.null)';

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
		for (const method of [
			"select",
			"or",
			"not",
			"filter",
			"ilike",
			"eq",
			"in",
			"order",
			"limit",
			"range",
			"is",
			"gte",
		]) {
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
	params: Record<string, string> = {},
) {
	const { client, calls } = fakeSupabase(anime, overrides);
	const url = new URL(`http://localhost/search?${new URLSearchParams({ q, ...params })}`);
	const event = {
		url,
		locals: { supabase: client, safeGetSession: async () => ({ user, session: null }) },
	} as unknown as Parameters<typeof load>[0];
	const data = (await load(event)) as { posts: unknown[] } & Record<string, unknown>;
	const postsFilters = calls.filter((c) => c.table === "posts" && c.method === "or").map((c) => c.args[0] as string);
	const postsFilter = postsFilters[0];
	const queried = (table: string) => calls.some((c) => c.table === table);
	return { data, postsFilter, postsFilters, animeQueried: queried("anime"), queried, calls };
}

const ids = (...values: number[]) => ({ data: values.map((id) => ({ id })), error: null });
const failed = { data: null, error: { message: "statement timeout" } };
const alice = { data: [{ id: "u1", username: "alice", display_name: null, avatar_url: null }], error: null };
const viewer = { id: "viewer" };

type Row = {
	id: string;
	content: string;
	anime_id: number;
	created_at: string;
	hidden?: boolean;
	image_urls?: string[];
};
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
/** 新しい順の行を、続きの目印の条件（created_at.lt.<時刻>,…）に合わせて30件ずつのページに切る */
const pageOf = (rows: Row[], cursorFilter: string | undefined): TableResult => {
	const before = /^created_at\.lt\.([^,]+),/.exec(cursorFilter ?? "")?.[1];
	const start = before ? rows.findIndex((row) => row.created_at < before) : 0;
	return ok(start < 0 ? [] : rows.slice(start, start + 30));
};
const postIds = (data: { posts: unknown[] }) => (data.posts as { id: string }[]).map((row) => row.id);
const idsOf = (rows: Row[]) => rows.map((row) => row.id);

describe("search page load: 関連度順（最初のタブ）", () => {
	it("finds quoted posts of 魔法騎士レイアース when searching レイアース", async () => {
		const { data, postsFilters, queried } = await runLoad("レイアース", ids(17644));

		// 先に出す分（本文一致と引用）と、残りの枠を埋める分（ルームへの投稿）の2回。並べて投げるので順番は見ない
		expect(postsFilters).toHaveLength(2);
		expect(postsFilters).toEqual(expect.arrayContaining([PRIORITY_FILTER, ROOM_FILTER]));
		// 両方に出てくる投稿は1回だけ
		expect(data.posts).toHaveLength(1);
		expect(data["tab"]).toBe("top");
		// 作品とアカウントは混ぜない（それぞれのタブで出す）
		expect(data["animeMatches"]).toEqual([]);
		expect(data["users"]).toEqual([]);
		expect(queried("profiles")).toBe(false);
	});

	it("searches body text only for one-character queries and skips the anime lookup", async () => {
		const { postsFilters, animeQueried } = await runLoad("の", ids(1));

		expect(animeQueried).toBe(false);
		// 作品一致が無いときは、問い合わせは1回
		expect(postsFilters).toEqual(['content.ilike."%の%"']);
	});

	it("falls back to body text when too many anime match", async () => {
		const many = ids(...Array.from({ length: 51 }, (_, i) => i + 1));
		const { postsFilters } = await runLoad("ぼっち", many);

		expect(postsFilters).toEqual(['content.ilike."%ぼっち%"']);
	});

	it("falls back to body text when the anime lookup fails", async () => {
		const { data, postsFilters } = await runLoad("レイアース", { data: null, error: { message: "boom" } });

		expect(postsFilters).toEqual(['content.ilike."%レイアース%"']);
		expect(data.posts).toHaveLength(1);
		expect(data["postsFailed"]).toBe(false);
	});

	it("投稿の検索に失敗したら、見つからないと見せず失敗として返す（#262）", async () => {
		const { data } = await runLoad("alice", ids(), { posts: failed });
		expect(data["postsFailed"]).toBe(true);
		expect(data.posts).toEqual([]);
	});

	it("知らない tab は最初のタブとして読む", async () => {
		const { data, postsFilters } = await runLoad("の", ids(), {}, viewer, { tab: "videos" });
		expect(data["tab"]).toBe("top");
		expect(postsFilters).toHaveLength(1);
	});
});

describe("search page load: 本文一致と引用を先に、ルームへの投稿は残りの枠に", () => {
	/** 先に出す投稿とルームへの投稿を、それぞれ30件ずつのページに切って返す */
	const paged = (priority: Row[] | TableResult, rooms: Row[] | TableResult) => {
		const requests: string[] = [];
		const source = (orFilter: string | undefined, cursorFilter: string | undefined): TableResult => {
			const tier = orFilter?.includes(QUOTES_ONLY) ? "priority" : "rooms";
			requests.push(cursorFilter ? `${tier}:next` : tier);
			const rows = tier === "priority" ? priority : rooms;
			return Array.isArray(rows) ? pageOf(rows, cursorFilter) : rows;
		};
		return { source, requests };
	};
	const search = async (priority: Row[] | TableResult, rooms: Row[] | TableResult) => {
		const { source, requests } = paged(priority, rooms);
		const { data } = await runLoad("レイアース", ids(17644), { posts: source });
		return { data, requests };
	};

	it("先に本文一致と引用を出し、その後ろをルームへの投稿で埋める", async () => {
		const { data, requests } = await search(posts("q", 2), posts("r", 2));
		expect(postIds(data)).toEqual(["q1", "q2", "r1", "r2"]);
		expect(requests.sort()).toEqual(["priority", "rooms"]);
		// 全部出したので、続きの案内は出さない
		expect(data["postsHasMore"]).toBe(false);
	});

	it("本文も一致するルームへの投稿は、先に出した分と重ねない", async () => {
		const both = post("q", 1);
		const { data } = await search([both, post("q", 2)], [post("r", 1), both, post("r", 2)]);
		expect(postIds(data)).toEqual(["q1", "q2", "r1", "r2"]);
		expect(data["postsHasMore"]).toBe(false);
	});

	it("本文一致と引用だけで30件あれば、ルームへの投稿は出さず、続きを「最新」へ案内する", async () => {
		const { data } = await search(posts("q", 30), posts("r", 30));
		expect(postIds(data)).toEqual(idsOf(posts("q", 30)));
		expect(data["postsHasMore"]).toBe(true);
		// 続きの目印は「最新」だけのもの
		expect(data["postsNextCursor"]).toBeNull();
	});

	it("合わせて30件を超えたら、ルームへの投稿の側を切り、続きを「最新」へ案内する", async () => {
		const { data } = await search(posts("q", 5), posts("r", 30));
		expect(postIds(data)).toEqual(idsOf([...posts("q", 5), ...posts("r", 25)]));
		expect(data["postsHasMore"]).toBe(true);
	});

	it("合わせてちょうど30件なら、続きの案内は出さない", async () => {
		const { data } = await search(posts("q", 5), posts("r", 25));
		expect(data.posts).toHaveLength(30);
		expect(data["postsHasMore"]).toBe(false);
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
		expect(data["postsHasMore"]).toBe(true);
	});

	it("ルームへの投稿の1ページ目がすべて見せない投稿なら、続きを取り足して埋める", async () => {
		// 最新話をまだ見ていないと、新しい実況が30件まとめて隠れる。その前の話数の実況は見せられる
		const rooms = [...posts("r", 30, { hidden: true }), ...posts("r", 5, { from: 31 })];
		const { data, requests } = await search(posts("q", 2), rooms);
		expect(postIds(data)).toEqual(idsOf([...posts("q", 2), ...posts("r", 5, { from: 31 })]));
		expect(requests).toContain("rooms:next");
		// 見せない投稿は続きに数えない
		expect(data["postsHasMore"]).toBe(false);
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

describe("search page load: 最新", () => {
	const latest = (overrides: Record<string, TableSource> = {}, params: Record<string, string> = {}) =>
		runLoad("レイアース", ids(17644), overrides, viewer, { tab: "latest", ...params });

	it("ルームへの投稿も混ぜて、新しい順（作成日時, ID）に1回で読む", async () => {
		const { data, postsFilters, calls } = await latest();

		expect(data["tab"]).toBe("latest");
		expect(postsFilters).toEqual([ALL_FILTER]);
		expect(calls.filter((c) => c.table === "posts" && c.method === "order").map((c) => c.args[0])).toEqual([
			"created_at",
			"id",
		]);
		// 30件に満たなければ続きは無い
		expect(data["postsNextCursor"]).toBeNull();
		expect(data["postsHasMore"]).toBe(false);
	});

	it("30件取れたら、最後の行を続きの目印にする", async () => {
		const rows = posts("p", 30);
		const { data } = await latest({ posts: ok(rows) });
		expect(data.posts).toHaveLength(30);
		expect(data["postsNextCursor"]).toEqual({ createdAt: post("p", 30).created_at, id: "p30" });
	});

	it("続きのページは、検索の条件に目印より前の条件を重ねる", async () => {
		const cursor = { createdAt: "2026-12-01T00:00:30.000000+00:00", id: "00000000-0000-4000-8000-000000000030" };
		const { postsFilters } = await latest({}, { before: cursor.createdAt, before_id: cursor.id });
		expect(postsFilters).toEqual([
			ALL_FILTER,
			`created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
		]);
	});

	it("見せない投稿で少なくなったページは、続きを取り足して埋める", async () => {
		// 1ページ目の30件のうち25件が隠れ、2ページ目に見せられる投稿が8件ある
		const rows = [...posts("p", 5), ...posts("p", 25, { from: 6, hidden: true }), ...posts("p", 8, { from: 31 })];
		const { data, postsFilters } = await latest({ posts: (_filter, cursorFilter) => pageOf(rows, cursorFilter) });
		expect(postIds(data)).toEqual(idsOf([...posts("p", 5), ...posts("p", 8, { from: 31 })]));
		// 1ページ目（条件だけ）と、続き（条件 + 目印）
		expect(postsFilters).toHaveLength(3);
		// 2ページ目は30件に満たないので、続きは無い
		expect(data["postsNextCursor"]).toBeNull();
	});

	it("読めなかったときは失敗として返す", async () => {
		const { data } = await latest({ posts: failed });
		expect(data["postsFailed"]).toBe(true);
		expect(data.posts).toEqual([]);
	});
});

describe("search page load: 投稿の絞り込み（期間・ネタバレ、#300）", () => {
	const conditions = (calls: Call[], method: string) =>
		calls.filter((c) => c.table === "posts" && c.method === method).map((c) => c.args);

	it("ふだんは、ネタバレ指定の投稿を本文一致からも除き、期間は絞らない", async () => {
		const { data, calls } = await runLoad("レイアース", ids(17644), {}, viewer, { tab: "latest" });
		expect(data["filters"]).toEqual({ period: "all", spoilers: false });
		expect(conditions(calls, "is")).toEqual([["cw_anime_id", null]]);
		expect(conditions(calls, "gte")).toEqual([]);
	});

	it("「ネタバレあり」では除かず、ネタバレの対象の作品が一致する投稿も拾う", async () => {
		const { postsFilters, calls } = await runLoad("レイアース", ids(17644), {}, viewer, {
			tab: "latest",
			spoiler: "1",
		});
		expect(conditions(calls, "is")).toEqual([]);
		expect(postsFilters).toEqual([
			'content.ilike."%レイアース%",and(or(anime_id.in.(17644),cw_anime_id.in.(17644)),event_id.is.null)',
		]);
	});

	it("期間は、関連度順のどちらの段にも掛ける", async () => {
		const { calls } = await runLoad("レイアース", ids(17644), {}, viewer, { period: "week" });
		const since = conditions(calls, "gte");
		expect(since).toHaveLength(2);
		for (const [column, value] of since) {
			expect(column).toBe("created_at");
			const days = (Date.now() - new Date(value as string).getTime()) / 86_400_000;
			expect(days).toBeCloseTo(7, 2);
		}
	});
});

describe("search page load: ひらがなとカタカナ", () => {
	const animeFilters = (calls: Call[]) =>
		calls.filter((c) => c.table === "anime" && c.method === "or").map((c) => c.args[0] as string);

	it("ひらがなの検索語は、カタカナにもして題名と比べる", async () => {
		const { calls } = await runLoad("れいあーす", ids(17644), {}, viewer, { tab: "anime" });
		expect(animeFilters(calls)[0]).toContain('title.ilike."%レイアース%"');
	});

	it("書き方ちがいを含めると作品が多すぎるときは、入力どおりの一致だけで投稿を探す", async () => {
		const many = Array.from({ length: 51 }, (_, i) => ({ id: i + 1 }));
		const { postsFilters } = await runLoad(
			"らぶ",
			ids(),
			{
				anime: (filter) => ({ data: filter?.includes("ラブ") ? many : [{ id: 7 }], error: null }),
			},
			viewer,
			{ tab: "latest" },
		);
		expect(postsFilters[0]).toContain("anime_id.in.(7)");
	});
});

describe("search page load: 画像", () => {
	const images = (overrides: Record<string, TableSource> = {}, params: Record<string, string> = {}) =>
		runLoad("レイアース", ids(17644), overrides, viewer, { tab: "images", ...params });
	/** 画像付きの投稿（見せる画像が残っている） */
	const withImage = (rows: Row[]): Row[] => rows.map((row) => ({ ...row, image_urls: [`${row.id}.avif`] }));
	const imageFilterCalls = (calls: Call[]) =>
		calls.filter((c) => c.table === "posts" && (c.method === "not" || c.method === "filter")).map((c) => c.args);

	it("「最新」と同じ条件に、画像付きの投稿だけの絞り込みを重ねて、新しい順に読む", async () => {
		const { data, postsFilters, calls } = await images({ posts: ok(withImage(posts("p", 3))) });

		expect(data["tab"]).toBe("images");
		expect(postsFilters).toEqual([ALL_FILTER]);
		// 画像の有無は DB で絞る（プロフィールの画像タブと同じ）
		expect(imageFilterCalls(calls)).toEqual([
			["image_urls", "is", null],
			["image_urls", "neq", "{}"],
		]);
		expect(calls.filter((c) => c.table === "posts" && c.method === "order").map((c) => c.args[0])).toEqual([
			"created_at",
			"id",
		]);
		expect(postIds(data)).toEqual(["p1", "p2", "p3"]);
		expect(data["postsNextCursor"]).toBeNull();
	});

	it("「最新」では画像の絞り込みをしない", async () => {
		const { calls } = await runLoad("レイアース", ids(17644), {}, viewer, { tab: "latest" });
		expect(imageFilterCalls(calls)).toEqual([]);
	});

	it("見せられる画像が1枚も残らない投稿は出さない", async () => {
		// 投稿者自身のものではない画像は出さないので、image_urls が空になる（enrichPostsWithCounts）
		const rows = [...withImage(posts("p", 2)), { ...post("p", 3), image_urls: [] }];
		const { data } = await images({ posts: ok(rows) });
		expect(postIds(data)).toEqual(["p1", "p2"]);
	});

	it("30件取れたら、最後の行を続きの目印にし、続きにも画像の絞り込みを重ねる", async () => {
		const first = await images({ posts: ok(withImage(posts("p", 30))) });
		expect(first.data.posts).toHaveLength(30);
		expect(first.data["postsNextCursor"]).toEqual({ createdAt: post("p", 30).created_at, id: "p30" });

		const cursor = { createdAt: "2026-12-01T00:00:30.000000+00:00", id: "00000000-0000-4000-8000-000000000030" };
		const next = await images(
			{ posts: ok(withImage(posts("p", 1))) },
			{ before: cursor.createdAt, before_id: cursor.id },
		);
		expect(next.postsFilters).toEqual([
			ALL_FILTER,
			`created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
		]);
		expect(imageFilterCalls(next.calls)).toHaveLength(2);
	});

	it("見せない投稿で少なくなったページは、続きを取り足して埋める", async () => {
		const rows = withImage([
			...posts("p", 5),
			...posts("p", 25, { from: 6, hidden: true }),
			...posts("p", 8, { from: 31 }),
		]);
		const { data } = await images({ posts: (_filter, cursorFilter) => pageOf(rows, cursorFilter) });
		expect(postIds(data)).toEqual(idsOf([...posts("p", 5), ...posts("p", 8, { from: 31 })]));
	});

	it("読めなかったときは失敗として返す", async () => {
		const { data } = await images({ posts: failed });
		expect(data["postsFailed"]).toBe(true);
		expect(data.posts).toEqual([]);
	});
});

describe("search page load: アニメ", () => {
	it("一致した作品だけを読み、投稿とアカウントは読まない", async () => {
		const { data, queried } = await runLoad("レイアース", ids(17644), {}, viewer, { tab: "anime" });
		expect(data["animeMatches"]).toEqual([{ id: 17644 }]);
		expect(data["hasMoreAnime"]).toBe(false);
		expect(queried("posts")).toBe(false);
		expect(queried("profiles")).toBe(false);
	});

	it("50件まで出し、超えたらアニメの一覧へ案内する", async () => {
		const many = ids(...Array.from({ length: 51 }, (_, i) => i + 1));
		const { data } = await runLoad("ぼっち", many, {}, viewer, { tab: "anime" });
		expect(data["animeMatches"]).toHaveLength(50);
		expect(data["hasMoreAnime"]).toBe(true);
	});

	it("1文字でも作品は検索する（投稿の作品一致とは別）", async () => {
		const { data, animeQueried } = await runLoad("の", ids(1), {}, viewer, { tab: "anime" });
		expect(animeQueried).toBe(true);
		expect(data["animeMatches"]).toEqual([{ id: 1 }]);
	});

	it("読めなかったときは、見つからないと見せず失敗として返す", async () => {
		const { data } = await runLoad("レイアース", failed, {}, viewer, { tab: "anime" });
		expect(data["animeFailed"]).toBe(true);
		expect(data["animeMatches"]).toEqual([]);
	});
});

describe("search page load: アカウント", () => {
	it("アカウントだけを読み、行にフォローの状態を付ける", async () => {
		const { data, queried } = await runLoad("alice", ids(), { profiles: alice }, viewer, { tab: "accounts" });
		// フォローしていない相手は none
		expect(data["users"]).toEqual([expect.objectContaining({ id: "u1", follow_state: "none" })]);
		expect(data["usersFailed"]).toBe(false);
		expect(queried("posts")).toBe(false);
		expect(queried("anime")).toBe(false);
	});

	it("読めなかったときは、見つからないと見せず失敗として返す（#262）", async () => {
		const { data } = await runLoad("alice", ids(), { profiles: failed }, viewer, { tab: "accounts" });
		expect(data["usersFailed"]).toBe(true);
		expect(data["users"]).toEqual([]);
	});

	it("@ だけの検索語では問い合わせない", async () => {
		const { data, queried } = await runLoad("@", ids(), { profiles: alice }, viewer, { tab: "accounts" });
		expect(queried("profiles")).toBe(false);
		expect(data["users"]).toEqual([]);
	});
});

describe("search page load: 未ログイン", () => {
	it("投稿のタブでは何も検索しない（画面はログインの案内を出す）", async () => {
		for (const tab of ["top", "latest", "images"]) {
			const { data, queried } = await runLoad("レイアース", ids(17644), { profiles: alice }, null, { tab });
			expect(queried("posts")).toBe(false);
			expect(queried("anime")).toBe(false);
			expect(data.posts).toEqual([]);
			expect(data["postsFailed"]).toBe(false);
		}
	});

	it("アニメとアカウントは検索できる", async () => {
		const anime = await runLoad("レイアース", ids(17644), {}, null, { tab: "anime" });
		expect(anime.data["animeMatches"]).toEqual([{ id: 17644 }]);
		const accounts = await runLoad("alice", ids(), { profiles: alice }, null, { tab: "accounts" });
		expect(accounts.data["users"]).toHaveLength(1);
	});
});
