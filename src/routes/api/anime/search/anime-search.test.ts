import { afterEach, describe, expect, it, vi } from "vitest";

const anon = vi.hoisted(() => ({
	result: { data: [{ id: 1, title: "魔法騎士レイアース" }] as unknown, error: null as unknown },
	// .or() の条件ごとに結果を変えたいとき。返さなければ result を使う
	resultFor: null as ((filter: string) => { data: unknown; error: unknown } | undefined) | null,
	calls: [] as { method: string; args: unknown[] }[],
}));

vi.mock("#lib/server/supabase-anon.ts", () => ({
	createAnonClient: () => {
		const chain: Record<string, unknown> = {};
		let filter = "";
		for (const method of ["from", "select", "or", "order"]) {
			chain[method] = (...args: unknown[]) => {
				anon.calls.push({ method, args });
				if (method === "or") filter = String(args[0]);
				return chain;
			};
		}
		chain["limit"] = async (...args: unknown[]) => {
			anon.calls.push({ method: "limit", args });
			return anon.resultFor?.(filter) ?? anon.result;
		};
		return chain;
	},
}));

import { GET } from "./+server";

function makeEvent(search: string) {
	// locals.supabase（閲覧者のクライアント）に触ったら、その場で落とす
	const locals = new Proxy(
		{},
		{
			get(_target, property) {
				throw new Error(`locals.${String(property)} を読んではいけない`);
			},
		},
	);
	return {
		url: new URL(`http://localhost/api/anime/search${search}`),
		platform: undefined,
		locals,
	} as unknown as Parameters<typeof GET>[0];
}

afterEach(() => {
	anon.result = { data: [{ id: 1, title: "魔法騎士レイアース" }], error: null };
	anon.resultFor = null;
	anon.calls.length = 0;
	vi.restoreAllMocks();
});

describe("GET /api/anime/search", () => {
	it("閲覧者のクライアントを使わずに検索し、共有キャッシュに入れてよい応答を返す", async () => {
		const response = await GET(makeEvent("?q=%E3%83%AC%E3%82%A4%E3%82%A2%E3%83%BC%E3%82%B9"));
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual([{ id: 1, title: "魔法騎士レイアース" }]);
		expect(response.headers.get("cache-control")).toBe("public, max-age=60, s-maxage=300");
		expect(anon.calls[0]).toEqual({ method: "from", args: ["anime"] });
	});

	it("題名が検索語と同じ → 検索語で始まる → 検索語を含む、の順に 10 件。同じ作品は一度だけ", async () => {
		const row = (id: number, title: string) => ({ id, title });
		anon.resultFor = (filter) => {
			// 同じ: 引用符の中に % が無い
			if (filter.startsWith('title.ilike."幻想"')) return { data: [row(1, "幻想")], error: null };
			// 始まる: 「幻想%」。新しい順なので「幻想」より前に「幻想水滸伝」が来る
			if (filter.startsWith('title.ilike."幻想%"')) {
				return { data: [row(2, "幻想水滸伝"), row(1, "幻想"), row(3, "幻想魔伝 最遊記")], error: null };
			}
			// 含む: 「%幻想%」
			return {
				data: [row(2, "幻想水滸伝"), ...Array.from({ length: 9 }, (_, i) => row(10 + i, `精霊幻想記${i}`))],
				error: null,
			};
		};

		const response = await GET(makeEvent(`?q=${encodeURIComponent("幻想")}`));
		const titles = ((await response.json()) as { title: string }[]).map((anime) => anime.title);
		expect(titles).toEqual([
			"幻想",
			"幻想水滸伝",
			"幻想魔伝 最遊記",
			...Array.from({ length: 7 }, (_, i) => `精霊幻想記${i}`),
		]);
	});

	it("どの問い合わせも、放送時期の新しい順に 10 件まで読む", async () => {
		await GET(makeEvent("?q=a"));
		const orders = anon.calls.filter((call) => call.method === "order").map((call) => call.args[0]);
		expect(orders).toEqual(Array.from({ length: 3 }, () => ["aired_from", "title", "id"]).flat());
		expect(anon.calls.filter((call) => call.method === "limit").map((call) => call.args[0])).toEqual([10, 10, 10]);
	});

	it("原作の名前だけに検索語がある作品は、「同じ」「始まる」に入れない", async () => {
		await GET(makeEvent("?q=a"));
		const filters = anon.calls.filter((call) => call.method === "or").map((call) => String(call.args[0]));
		expect(filters.map((filter) => filter.includes("source."))).toEqual([false, false, true]);
	});

	it("検索語が空なら DB を読まない", async () => {
		const response = await GET(makeEvent("?q=%20"));
		expect(await response.json()).toEqual([]);
		expect(anon.calls).toEqual([]);
	});

	it("DB の失敗は「該当なし」にせず、キャッシュさせない 503 で返す", async () => {
		anon.result = { data: null, error: { code: "57014", message: "statement timeout" } };
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});

		const response = await GET(makeEvent("?q=a"));
		expect(response.status).toBe(503);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(logged).toHaveBeenCalledTimes(1);
	});

	it("3 つの問い合わせのうち 1 つでも失敗したら、欠けた並びを返さず 503 にする", async () => {
		anon.resultFor = (filter) =>
			filter.includes("source.")
				? { data: null, error: { code: "57014", message: "statement timeout" } }
				: undefined;
		vi.spyOn(console, "error").mockImplementation(() => {});

		const response = await GET(makeEvent("?q=a"));
		expect(response.status).toBe(503);
		expect(response.headers.get("cache-control")).toBe("no-store");
	});
});
