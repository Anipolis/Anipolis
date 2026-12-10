import type { RequestEvent } from "@sveltejs/kit";

/**
 * 閲覧者によらない応答を、Cloudflare の Cache API（caches.default）で使い回す（#722・#723）。
 *
 * Workers が自分で作った応答は、`Cache-Control: public, s-maxage=…` を付けても CDN には保存されない。
 * 保存するには Cache API へ自分で入れる必要がある。保存先はデータセンターごとで、全体には複製されない。
 * `stale-while-revalidate` は Cache API では効かないので、鮮度は `s-maxage`（無ければ `max-age`）で決める。
 *
 * ここへ入れてよいのは、誰が開いても同じ中身になる応答だけ。そのために、対象のルートは
 * - cookie を持たないクライアント（createAnonClient）で読む
 * - hooks でログインの確認をしない（トークンの更新で `Set-Cookie` が付かないようにする）
 * の両方を守る。ルートを足すときは、この一覧と読み込み側の両方を直すこと。
 *
 * wrangler の `cache.enabled`（Workers Caching。Worker を動かさずに応答を返す仕組み）は使わない。
 * Cookie を保存先の区別に使わず、`Cache-Control` の無い 200 も既定で保存するため、
 * ログイン中の画面がほかの人に配られる。
 */
const VIEWER_INDEPENDENT_ROUTE_IDS = new Set(["/api/anime/search", "/api/data/anime-catalog", "/og/anime/[id]"]);

/** 閲覧者によらない応答を返すルートか。hooks はこのルートでログインの確認（β・二段階認証）をしない */
export function isViewerIndependentRoute(routeId: string | null): boolean {
	return routeId !== null && VIEWER_INDEPENDENT_ROUTE_IDS.has(routeId);
}

interface EdgeCache {
	match(request: Request): Promise<Response | undefined>;
	put(request: Request, response: Response): Promise<void>;
}

/** Workers の既定のキャッシュ。dev（Node）とテストには無い */
function edgeCache(): EdgeCache | null {
	const storage = (globalThis as { caches?: { default?: EdgeCache } }).caches;
	return storage?.default ?? null;
}

/** 共有キャッシュへ入れてよい応答か。失敗の応答や、入れるなと言っている応答は入れない */
function isStorable(response: Response): boolean {
	if (response.status !== 200) return false;
	if (response.headers.has("set-cookie")) return false;
	const cacheControl = response.headers.get("cache-control")?.toLowerCase() ?? "";
	return cacheControl.includes("public") && !/\b(?:private|no-store|no-cache)\b/.test(cacheControl);
}

function logCacheFailure(operation: "match" | "put", cause: unknown): void {
	const message = cause instanceof Error ? cause.message.slice(0, 300) : null;
	console.error("[shared_cache_failed]", JSON.stringify({ operation, message }));
}

/**
 * `key`（パスと、そろえたクエリ）で共有キャッシュを引き、無ければ `produce` で作って入れる。
 * キーは呼び出し側で決める。リクエストの URL をそのまま使うと、関係ないクエリを足すだけで
 * 別の保存先になり、キャッシュを素通りできるため。
 * キャッシュが無い環境と、キャッシュの読み書きに失敗したときは、そのまま `produce` の応答を返す。
 */
export async function serveShared(
	event: Pick<RequestEvent, "url" | "platform">,
	key: string,
	produce: () => Promise<Response>,
): Promise<Response> {
	const cache = edgeCache();
	if (!cache) return produce();

	const cacheKey = new Request(new URL(key, event.url.origin), { method: "GET" });
	try {
		const hit = await cache.match(cacheKey);
		// SvelteKit がこのあとヘッダーを書き足すので、書き換えられる応答に作り直す
		if (hit) return new Response(hit.body, hit);
	} catch (error) {
		logCacheFailure("match", error);
	}

	const response = await produce();
	if (isStorable(response)) {
		const stored = cache.put(cacheKey, response.clone()).catch((error: unknown) => logCacheFailure("put", error));
		// 応答を返したあとも保存を続けられるよう、Workers に待ってもらう
		const ctx = event.platform?.ctx;
		if (ctx) ctx.waitUntil(stored);
		else await stored;
	}
	return response;
}
