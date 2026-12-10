import { afterEach, describe, expect, it, vi } from "vitest";

const anon = vi.hoisted(() => ({
	result: { data: [{ id: 1, title: "魔法騎士レイアース" }] as unknown, error: null as unknown },
	calls: [] as { method: string; args: unknown[] }[],
}));

vi.mock("#lib/server/supabase-anon.ts", () => ({
	createAnonClient: () => {
		const chain: Record<string, unknown> = {};
		for (const method of ["from", "select", "or", "order"]) {
			chain[method] = (...args: unknown[]) => {
				anon.calls.push({ method, args });
				return chain;
			};
		}
		chain["limit"] = async (...args: unknown[]) => {
			anon.calls.push({ method: "limit", args });
			return anon.result;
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

	it("order=recent は放送時期の新しい順を先に並べる", async () => {
		await GET(makeEvent("?q=a&order=recent"));
		const orders = anon.calls.filter((call) => call.method === "order").map((call) => call.args[0]);
		expect(orders).toEqual(["aired_from", "title"]);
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
});
