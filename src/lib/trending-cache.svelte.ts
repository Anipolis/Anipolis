import type { Anime, TrendingHashtag } from "#lib/types.ts";
import { browser } from "$app/env";

/**
 * 右の列のトレンド（ハッシュタグ・アニメ）を、ページを移動するたびに取り直さないためのキャッシュ。
 *
 * - 置き場所はブラウザのメモリだけ。サーバーではモジュールの変数が全員で共有されるので何も覚えない
 * - ハッシュタグの集計は見ている人とのブロック関係で変わる（migration 211）。アカウント切替は
 *   ページを読み込み直さないので、結果はサーバーが返したユーザー ID と組にして持ち、同じ人にだけ返す
 * - ブロックした直後などは clearTrendingCache() で捨てる。取得中だった結果も覚えない
 */
export interface TrendingSnapshot {
	/** この結果を集計したときのログイン中ユーザー（未ログインは null）。/api/trending が返した値 */
	userId: string | null;
	trending: TrendingHashtag[];
	animeTrending: Anime[];
}

/** ハッシュタグは直近24時間、アニメは直近7日間の集計なので、数分古くても並びはほとんど変わらない */
export const TRENDING_CACHE_TTL_MS = 5 * 60_000;

let cached: { snapshot: TrendingSnapshot; fetchedAt: number } | null = null;
let inflight: { userId: string | null; generation: number; promise: Promise<TrendingSnapshot | null> } | null = null;
let generation = $state(0);

/** clearTrendingCache() のたびに増える。表示側はこれが変わったら取り直す */
export function trendingCacheGeneration(): number {
	return generation;
}

/**
 * 同じユーザーの結果を覚えていればそれを返す。期限切れのものは null。
 * allowStale のときは期限切れでも返す（取り直している間、パネルを消さずに前の並びを出しておく用）。
 * clearTrendingCache() で捨てたものは返さない
 */
export function peekTrending(
	userId: string | null,
	{ now = Date.now(), allowStale = false }: { now?: number; allowStale?: boolean } = {},
): TrendingSnapshot | null {
	if (!browser || !cached) return null;
	if (cached.snapshot.userId !== userId) return null;
	if (!allowStale && now - cached.fetchedAt >= TRENDING_CACHE_TTL_MS) return null;
	return cached.snapshot;
}

/**
 * キャッシュがあればそれを、なければ /api/trending から取って返す。
 * 同じユーザーの取得が進行中なら相乗りする（検索ページはパネルを 2 つ置く）。
 * 失敗したときは null を返し、覚えない（次の表示で取り直す）。
 * 片方だけ読めた結果（complete: false）は返すが、期限切れとして覚える（表示は残し、次の表示で取り直す）。
 * 返した結果の userId が呼び出し側の今のユーザーと同じかは、呼び出し側が確かめる。
 */
export function loadTrending(userId: string | null, fetcher: typeof fetch = fetch): Promise<TrendingSnapshot | null> {
	if (!browser) return Promise.resolve(null);
	const hit = peekTrending(userId);
	if (hit) return Promise.resolve(hit);
	if (inflight && inflight.userId === userId && inflight.generation === generation) return inflight.promise;

	const requestGeneration = generation;
	const promise = fetchSnapshot(fetcher).then((result) => {
		if (inflight?.promise === promise) inflight = null;
		// 取得中に捨てられた（ブロックした等）なら、古い集計を覚えも返しもしない
		if (!result || requestGeneration !== generation) return null;
		cached = { snapshot: result.snapshot, fetchedAt: result.complete ? Date.now() : 0 };
		return result.snapshot;
	});
	inflight = { userId, generation: requestGeneration, promise };
	return promise;
}

/** キャッシュと取得中の結果を捨てる。表示中のパネルは取り直す */
export function clearTrendingCache(): void {
	// サーバーではモジュールの状態が全員で共有されるので触らない
	if (!browser) return;
	cached = null;
	inflight = null;
	generation += 1;
}

type FetchedSnapshot = { snapshot: TrendingSnapshot; complete: boolean };

async function fetchSnapshot(fetcher: typeof fetch): Promise<FetchedSnapshot | null> {
	try {
		const response = await fetcher("/api/trending");
		if (!response.ok) return null;
		return toFetchedSnapshot(await response.json());
	} catch {
		return null;
	}
}

function toFetchedSnapshot(value: unknown): FetchedSnapshot | null {
	if (typeof value !== "object" || value === null) return null;
	const { userId, trending, animeTrending, complete } = value as Record<string, unknown>;
	if (userId !== null && typeof userId !== "string") return null;
	if (!Array.isArray(trending) || !Array.isArray(animeTrending)) return null;
	return {
		snapshot: { userId, trending: trending as TrendingHashtag[], animeTrending: animeTrending as Anime[] },
		complete: complete === true,
	};
}
