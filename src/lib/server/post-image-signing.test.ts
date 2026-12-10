import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "#lib/supabase/database.types.ts";

// リクエストの中かどうか。null の間は「リクエストの外」として getRequestEvent が投げる
const request = vi.hoisted(() => ({ event: null as { url: URL; platform?: unknown } | null }));
vi.mock("$app/server", () => ({
	getRequestEvent: () => {
		if (!request.event) throw new Error("getRequestEvent called outside a request");
		return request.event;
	},
}));

import {
	clearPostImageSignatureCache,
	POST_IMAGE_SIGNED_URL_TTL_SECONDS,
	signPostImageUrls,
} from "./post-image-signing";

const stored = (name: string) => `https://project.supabase.co/storage/v1/object/public/post-images/user-1/${name}`;

function fakeClient(fail = false) {
	const createSignedUrls = vi.fn(async (paths: string[], expiresIn: number) =>
		fail
			? { data: null, error: { message: "unavailable" } }
			: {
					data: paths.map((path) => ({
						path,
						signedUrl: `https://signed/${path}?exp=${expiresIn}`,
						error: null,
					})),
					error: null,
				},
	);
	const client = { storage: { from: () => ({ createSignedUrls }) } } as unknown as SupabaseClient<Database>;
	return { client, createSignedUrls };
}

beforeEach(() => clearPostImageSignatureCache());
afterEach(() => {
	request.event = null;
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("signPostImageUrls（#316）", () => {
	it("まとめて1時間の期限付き URL を発行する", async () => {
		const { client, createSignedUrls } = fakeClient();
		const result = await signPostImageUrls([stored("a.png"), stored("b.png"), stored("a.png")], client);
		expect(createSignedUrls).toHaveBeenCalledWith(
			["user-1/a.png", "user-1/b.png"],
			POST_IMAGE_SIGNED_URL_TTL_SECONDS,
		);
		expect(result.get(stored("a.png"))).toBe(
			`https://signed/user-1/a.png?exp=${POST_IMAGE_SIGNED_URL_TTL_SECONDS}`,
		);
	});

	it("期限まで十分残っている URL は使い回し、ブラウザのキャッシュが効くようにする", async () => {
		const { client, createSignedUrls } = fakeClient();
		const now = Date.now();
		const first = await signPostImageUrls([stored("a.png")], client, now);
		const again = await signPostImageUrls([stored("a.png")], client, now + 29 * 60 * 1000);
		expect(again.get(stored("a.png"))).toBe(first.get(stored("a.png")));
		expect(createSignedUrls).toHaveBeenCalledTimes(1);
	});

	it("残りが30分を切った URL は渡さず、発行し直す（開いている間に切れないように、#721）", async () => {
		const { client, createSignedUrls } = fakeClient();
		const now = Date.now();
		await signPostImageUrls([stored("a.png")], client, now);
		await signPostImageUrls([stored("a.png")], client, now + 31 * 60 * 1000);
		expect(createSignedUrls).toHaveBeenCalledTimes(2);
	});

	it("発行に失敗したら、閲覧権限を確かめて転送する固定リンクにする", async () => {
		const { client } = fakeClient(true);
		const result = await signPostImageUrls([stored("a.png")], client);
		expect(result.get(stored("a.png"))).toBe("/api/media/post-images/user-1/a.png");
	});

	it("投稿画像の形式でない URL はそのまま", async () => {
		const { client, createSignedUrls } = fakeClient();
		const result = await signPostImageUrls(["/anipolis-logo-light.png"], client);
		expect(result.get("/anipolis-logo-light.png")).toBe("/anipolis-logo-light.png");
		expect(createSignedUrls).not.toHaveBeenCalled();
	});
});

describe("isolate をまたいだ使い回し（#724）", () => {
	const KEY = "https://anipolis.example/__cache/post-image-signatures";

	/** データセンターの共有キャッシュ。メモリを空にしても残る */
	function fakeEdgeCache() {
		const bodies = new Map<string, { body: string; cacheControl: string | null }>();
		const edge = {
			match: vi.fn(async (key: Request) => {
				const entry = bodies.get(key.url);
				return entry ? new Response(entry.body) : undefined;
			}),
			put: vi.fn(async (key: Request, response: Response) => {
				bodies.set(key.url, {
					body: await response.text(),
					cacheControl: response.headers.get("cache-control"),
				});
			}),
		};
		vi.stubGlobal("caches", { default: edge });
		return { edge, bodies };
	}

	function inRequest(waitUntil?: (promise: Promise<unknown>) => void) {
		request.event = {
			url: new URL("https://anipolis.example/rooms/anime/1"),
			platform: waitUntil ? { ctx: { waitUntil } } : undefined,
		};
	}

	it("別の isolate が発行した URL を、発行し直さずに返す", async () => {
		const { edge, bodies } = fakeEdgeCache();
		inRequest();
		const now = Date.now();
		const first = fakeClient();
		const issued = await signPostImageUrls([stored("a.png")], first.client, now);
		expect(edge.put).toHaveBeenCalledTimes(1);
		expect([...bodies.keys()]).toEqual([KEY]);

		// 別の isolate（メモリは空）に当たる
		clearPostImageSignatureCache();
		const second = fakeClient();
		const reused = await signPostImageUrls([stored("a.png")], second.client, now + 10 * 60 * 1000);
		expect(reused.get(stored("a.png"))).toBe(issued.get(stored("a.png")));
		expect(second.createSignedUrls).not.toHaveBeenCalled();
		// 新しく発行していないので、書き直しもしない
		expect(edge.put).toHaveBeenCalledTimes(1);
	});

	it("共有キャッシュに無い画像だけを発行し、まとめて書き戻す", async () => {
		const { bodies } = fakeEdgeCache();
		inRequest();
		const now = Date.now();
		await signPostImageUrls([stored("a.png")], fakeClient().client, now);

		clearPostImageSignatureCache();
		const second = fakeClient();
		await signPostImageUrls([stored("a.png"), stored("b.png")], second.client, now + 60 * 1000);
		expect(second.createSignedUrls).toHaveBeenCalledWith(["user-1/b.png"], POST_IMAGE_SIGNED_URL_TTL_SECONDS);
		const paths = (JSON.parse(bodies.get(KEY)?.body ?? "[]") as [string, string, number][]).map(([path]) => path);
		expect(paths.sort()).toEqual(["user-1/a.png", "user-1/b.png"]);
	});

	it("共有キャッシュの URL も、残りが30分を切っていたら使わない", async () => {
		fakeEdgeCache();
		inRequest();
		const now = Date.now();
		await signPostImageUrls([stored("a.png")], fakeClient().client, now);

		clearPostImageSignatureCache();
		const second = fakeClient();
		await signPostImageUrls([stored("a.png")], second.client, now + 31 * 60 * 1000);
		expect(second.createSignedUrls).toHaveBeenCalledTimes(1);
	});

	it("共有キャッシュには、いちばん新しい URL が使い回せなくなるまで置く", async () => {
		const { bodies } = fakeEdgeCache();
		inRequest();
		await signPostImageUrls([stored("a.png")], fakeClient().client);
		// 期限 60 分 − 使い回さない 30 分
		expect(bodies.get(KEY)?.cacheControl).toBe("max-age=1800");
	});

	it("書き込みは Workers に待ってもらい、応答を待たせない", async () => {
		const { edge } = fakeEdgeCache();
		const waited: Promise<unknown>[] = [];
		inRequest((promise) => waited.push(promise));
		await signPostImageUrls([stored("a.png")], fakeClient().client);
		expect(waited).toHaveLength(1);
		await waited[0];
		expect(edge.put).toHaveBeenCalledTimes(1);
	});

	it("共有キャッシュの中身が壊れていたら無視して発行する", async () => {
		const { bodies } = fakeEdgeCache();
		inRequest();
		bodies.set(KEY, { body: JSON.stringify([["user-1/a.png", 42, "soon"], "junk", null]), cacheControl: null });
		const { client, createSignedUrls } = fakeClient();
		const result = await signPostImageUrls([stored("a.png")], client);
		expect(createSignedUrls).toHaveBeenCalledTimes(1);
		expect(result.get(stored("a.png"))).toContain("https://signed/user-1/a.png");
	});

	it("共有キャッシュの読み書きに失敗しても、発行した URL を返す", async () => {
		const { edge } = fakeEdgeCache();
		edge.match.mockRejectedValue(new Error("match down"));
		edge.put.mockRejectedValue(new Error("put down"));
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		inRequest();
		const { client } = fakeClient();
		const result = await signPostImageUrls([stored("a.png")], client);
		expect(result.get(stored("a.png"))).toContain("https://signed/user-1/a.png");
		expect(logged).toHaveBeenCalledTimes(2);
	});

	it("リクエストの外では共有キャッシュに触らない", async () => {
		const { edge } = fakeEdgeCache();
		const { client } = fakeClient();
		const result = await signPostImageUrls([stored("a.png")], client);
		expect(result.get(stored("a.png"))).toContain("https://signed/user-1/a.png");
		expect(edge.match).not.toHaveBeenCalled();
		expect(edge.put).not.toHaveBeenCalled();
	});
});
