import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("$app/env", () => ({ browser: true }));

import {
	clearTrendingCache,
	loadTrending,
	peekTrending,
	TRENDING_CACHE_TTL_MS,
	trendingCacheGeneration,
} from "./trending-cache.svelte.ts";

function snapshotBody(userId: string | null, tag = "anipolis") {
	return { userId, trending: [{ name: tag, post_count: 3 }], animeTrending: [], complete: true };
}

function respondWith(body: unknown, status = 200) {
	return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

function asFetch(mock: ReturnType<typeof vi.fn>): typeof fetch {
	return mock as unknown as typeof fetch;
}

beforeEach(() => {
	clearTrendingCache();
});

describe("トレンドのキャッシュ", () => {
	it("同じユーザーなら期限内は取り直さない", async () => {
		const fetcher = respondWith(snapshotBody("user-a"));

		const first = await loadTrending("user-a", asFetch(fetcher));
		const second = await loadTrending("user-a", asFetch(fetcher));

		expect(first?.trending).toEqual([{ name: "anipolis", post_count: 3 }]);
		expect(second).toBe(first);
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(fetcher).toHaveBeenCalledWith("/api/trending");
	});

	it("別のユーザーには前のユーザーの結果を返さず、取り直す", async () => {
		await loadTrending("user-a", asFetch(respondWith(snapshotBody("user-a", "a-tag"))));

		expect(peekTrending("user-b")).toBeNull();
		expect(peekTrending(null)).toBeNull();

		const fetcher = respondWith(snapshotBody("user-b", "b-tag"));
		const result = await loadTrending("user-b", asFetch(fetcher));
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(result?.trending[0]?.name).toBe("b-tag");
		expect(peekTrending("user-a")).toBeNull();
	});

	it("期限が切れた結果は使わない（取り直すまでの表示用には返す）", async () => {
		await loadTrending("user-a", asFetch(respondWith(snapshotBody("user-a"))));
		const later = Date.now() + TRENDING_CACHE_TTL_MS;

		expect(peekTrending("user-a")).not.toBeNull();
		expect(peekTrending("user-a", { now: later })).toBeNull();
		expect(peekTrending("user-a", { now: later, allowStale: true })).not.toBeNull();
		// 期限切れでも別のユーザーには返さない
		expect(peekTrending("user-b", { now: later, allowStale: true })).toBeNull();
	});

	it("捨てた結果は、取り直すまでの表示用にも返さない", async () => {
		await loadTrending("user-a", asFetch(respondWith(snapshotBody("user-a"))));

		clearTrendingCache();

		expect(peekTrending("user-a", { allowStale: true })).toBeNull();
	});

	it("同じユーザーの取得が進行中なら相乗りする", async () => {
		const fetcher = respondWith(snapshotBody("user-a"));

		const [first, second] = await Promise.all([
			loadTrending("user-a", asFetch(fetcher)),
			loadTrending("user-a", asFetch(fetcher)),
		]);

		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(second).toBe(first);
	});

	it("取得中に捨てられた結果は覚えも返しもしない", async () => {
		let resolveResponse: (response: Response) => void = () => {};
		const fetcher = vi.fn(
			() =>
				new Promise<Response>((resolve) => {
					resolveResponse = resolve;
				}),
		);
		const pending = loadTrending("user-a", asFetch(fetcher));
		const generationBefore = trendingCacheGeneration();

		clearTrendingCache();
		resolveResponse(new Response(JSON.stringify(snapshotBody("user-a"))));

		expect(await pending).toBeNull();
		expect(peekTrending("user-a")).toBeNull();
		expect(trendingCacheGeneration()).toBe(generationBefore + 1);
	});

	it("取得に失敗したら null を返し、覚えない", async () => {
		const failed = await loadTrending("user-a", asFetch(respondWith({ message: "x" }, 503)));
		expect(failed).toBeNull();
		expect(peekTrending("user-a")).toBeNull();

		const fetcher = respondWith(snapshotBody("user-a"));
		await loadTrending("user-a", asFetch(fetcher));
		expect(fetcher).toHaveBeenCalledTimes(1);
	});

	it("片方しか読めなかった結果は返すが、次は取り直す", async () => {
		const partial = await loadTrending(
			"user-a",
			asFetch(respondWith({ ...snapshotBody("user-a", "partial"), animeTrending: [], complete: false })),
		);
		expect(partial?.trending[0]?.name).toBe("partial");
		expect(peekTrending("user-a")).toBeNull();
		// 取り直すまでの表示には使える
		expect(peekTrending("user-a", { allowStale: true })?.trending[0]?.name).toBe("partial");

		const fetcher = respondWith(snapshotBody("user-a", "full"));
		const full = await loadTrending("user-a", asFetch(fetcher));
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(full?.trending[0]?.name).toBe("full");
		expect(peekTrending("user-a")).not.toBeNull();
	});

	it("形の違う応答は使わない", async () => {
		const result = await loadTrending("user-a", asFetch(respondWith({ userId: 1, trending: "x" })));
		expect(result).toBeNull();
		expect(peekTrending("user-a")).toBeNull();
	});
});
