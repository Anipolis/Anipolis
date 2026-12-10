import { afterEach, describe, expect, it, vi } from "vitest";
import { isViewerIndependentRoute, serveShared } from "./shared-cache.ts";

type Event = Parameters<typeof serveShared>[0];

function makeCache() {
	const store = new Map<string, Response>();
	const cache = {
		match: vi.fn(async (request: Request) => store.get(request.url)?.clone()),
		put: vi.fn(async (request: Request, response: Response) => {
			store.set(request.url, response);
		}),
	};
	vi.stubGlobal("caches", { default: cache });
	return { cache, store };
}

function makeEvent(waitUntil?: (promise: Promise<unknown>) => void): Event {
	return {
		url: new URL("https://anipolis.example/api/anime/search?q=a&utm=x"),
		platform: waitUntil ? { ctx: { waitUntil } } : undefined,
	} as Event;
}

const publicResponse = (body = "fresh") =>
	new Response(body, { headers: { "Cache-Control": "public, max-age=60, s-maxage=300" } });

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("isViewerIndependentRoute", () => {
	it("作品検索・カタログ・共有用カードだけを対象にする", () => {
		expect(isViewerIndependentRoute("/api/anime/search")).toBe(true);
		expect(isViewerIndependentRoute("/api/data/anime-catalog")).toBe(true);
		expect(isViewerIndependentRoute("/og/anime/[id]")).toBe(true);
		expect(isViewerIndependentRoute("/api/users/search")).toBe(false);
		expect(isViewerIndependentRoute("/anime/[id]")).toBe(false);
		expect(isViewerIndependentRoute(null)).toBe(false);
	});
});

describe("serveShared", () => {
	it("キャッシュが無い環境（dev・テスト）では、そのまま作って返す", async () => {
		const produce = vi.fn(async () => publicResponse());
		const response = await serveShared(makeEvent(), "/api/anime/search?q=a", produce);
		expect(await response.text()).toBe("fresh");
		expect(produce).toHaveBeenCalledTimes(1);
	});

	it("無ければ作って入れ、次からは作らずに返す", async () => {
		const { cache } = makeCache();
		const produce = vi.fn(async () => publicResponse());

		const first = await serveShared(makeEvent(), "/api/anime/search?q=a", produce);
		expect(await first.text()).toBe("fresh");
		expect(cache.put).toHaveBeenCalledTimes(1);

		const second = await serveShared(makeEvent(), "/api/anime/search?q=a", produce);
		expect(await second.text()).toBe("fresh");
		expect(second.headers.get("cache-control")).toBe("public, max-age=60, s-maxage=300");
		expect(produce).toHaveBeenCalledTimes(1);
	});

	it("保存先は渡したキーで決まり、リクエストの余計なクエリでは変わらない", async () => {
		const { cache } = makeCache();
		await serveShared(makeEvent(), "/api/anime/search?q=a", async () => publicResponse());
		const request = cache.put.mock.calls[0]?.[0];
		expect(request?.url).toBe("https://anipolis.example/api/anime/search?q=a");
		expect(request?.method).toBe("GET");
	});

	it("キャッシュから返した応答は、あとからヘッダーを書き足せる", async () => {
		const { cache } = makeCache();
		// 取り出した応答はヘッダーを書き換えられない（転送の応答で同じ状態を作る）
		const immutable = Response.redirect("https://anipolis.example/elsewhere", 302);
		expect(() => immutable.headers.set("x-test", "1")).toThrow();
		cache.match.mockResolvedValue(immutable);

		const produce = vi.fn(async () => publicResponse());
		const response = await serveShared(makeEvent(), "/og/anime/1", produce);
		expect(produce).not.toHaveBeenCalled();
		expect(response.status).toBe(302);
		response.headers.set("x-test", "1");
		expect(response.headers.get("x-test")).toBe("1");
	});

	it.each([
		["失敗の応答", () => new Response("x", { status: 503, headers: { "Cache-Control": "public, max-age=60" } })],
		["no-store", () => new Response("x", { headers: { "Cache-Control": "no-store" } })],
		["private", () => new Response("x", { headers: { "Cache-Control": "private, max-age=60" } })],
		["Cache-Control なし", () => new Response("x")],
		[
			"Set-Cookie つき",
			() => new Response("x", { headers: { "Cache-Control": "public, max-age=60", "Set-Cookie": "a=b" } }),
		],
	])("%s は入れない", async (_label, make) => {
		const { cache } = makeCache();
		const response = await serveShared(makeEvent(), "/api/anime/search?q=a", async () => make());
		expect(await response.text()).toBe("x");
		expect(cache.put).not.toHaveBeenCalled();
	});

	it("保存は Workers に待ってもらい、応答は先に返す", async () => {
		const { cache } = makeCache();
		const waited: Promise<unknown>[] = [];
		const response = await serveShared(
			makeEvent((promise) => waited.push(promise)),
			"/api/anime/search?q=a",
			async () => publicResponse(),
		);
		expect(await response.text()).toBe("fresh");
		expect(waited).toHaveLength(1);
		await waited[0];
		expect(cache.put).toHaveBeenCalledTimes(1);
	});

	it("キャッシュの読み書きに失敗しても、作った応答を返す", async () => {
		const { cache } = makeCache();
		cache.match.mockRejectedValue(new Error("match down"));
		cache.put.mockRejectedValue(new Error("put down"));
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});

		const response = await serveShared(makeEvent(), "/api/anime/search?q=a", async () => publicResponse());
		expect(await response.text()).toBe("fresh");
		expect(logged).toHaveBeenCalledTimes(2);
	});
});
