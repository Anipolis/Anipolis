import type { SupabaseClient } from "@supabase/supabase-js";
import { postImageMediaUrl, postImagePathFromUrl } from "#lib/post-image-url.ts";
import { createServiceRoleClient } from "#lib/server/supabase-admin.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import { getRequestEvent } from "$app/server";

/**
 * 投稿画像の期限付き URL を発行する（#316）。
 *
 * post-images は非公開（166）。呼び出し側は、閲覧できると確かめた投稿の、投稿者自身の画像だけを
 * 渡すこと（enrichPostsWithCounts は RLS で読めた投稿の本人の画像だけを扱う）。発行は service role で行う。
 *
 * 期限は1時間。鍵化・非表示の後も、既に開いているページでは最大1時間は見えるが、
 * 以前の公開 URL のように無期限には残らない。
 * 同じ画像を何度も表示するたびに別の URL になるとブラウザのキャッシュが効かないので、
 * 期限まで十分残っている URL は使い回す。使い回しの対応表は2段:
 *   1. Workers の isolate ごとのメモリ
 *   2. データセンターごとの共有キャッシュ（Cache API）。リクエストは複数の isolate に振り分けられるので、
 *      メモリだけだと同じ画像が isolate ごとに別の URL になる（#724）
 * どちらも、呼び出し側が閲覧できると確かめた画像について、発行済みの URL を返すだけ。
 * 確かめていない画像の URL がここから出ることはない。
 */
export const POST_IMAGE_SIGNED_URL_TTL_SECONDS = 60 * 60;
/**
 * 残りがこれより短い URL は使い回さない（ページを開いている間に切れないように、#721）。
 * 画像は画面に入るまで読み込まないので、開いた時点で少なくとも30分は使える URL を渡す。
 * それでも切れた画像は、画面側が固定リンクへ切り替える（postImageFallback）。
 */
const REUSE_MIN_REMAINING_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 5000;
/** 共有キャッシュに置く件数の上限（新しい順）。1件のキャッシュにまとめて置くので、大きくしすぎない */
const SHARED_MAX_ENTRIES = 500;
/** 共有キャッシュの保存先の名前。この URL へのリクエストは Worker が受けて 404 を返すので、外からは読めない */
const SHARED_CACHE_PATH = "/__cache/post-image-signatures";

interface Signature {
	signedUrl: string;
	expiresAt: number;
}

const cache = new Map<string, Signature>();

function isReusable(entry: Signature, now: number): boolean {
	return entry.expiresAt - now >= REUSE_MIN_REMAINING_MS;
}

function cached(path: string, now: number): string | null {
	const entry = cache.get(path);
	if (!entry) return null;
	if (!isReusable(entry, now)) {
		cache.delete(path);
		return null;
	}
	return entry.signedUrl;
}

function remember(path: string, entry: Signature, now: number) {
	if (cache.size >= MAX_CACHE_ENTRIES) {
		for (const [key, existing] of cache) {
			if (!isReusable(existing, now)) cache.delete(key);
		}
		// それでも多ければ古い順に捨てる（Map は挿入順）
		for (const key of cache.keys()) {
			if (cache.size < MAX_CACHE_ENTRIES) break;
			cache.delete(key);
		}
	}
	cache.set(path, entry);
}

interface SharedStore {
	cache: {
		match(request: Request): Promise<Response | undefined>;
		put(request: Request, response: Response): Promise<void>;
	};
	key: Request;
	waitUntil: ((promise: Promise<unknown>) => void) | null;
}

/** いまのリクエストで使える共有キャッシュ。dev・テスト・リクエストの外では null（メモリだけで動く） */
function sharedStore(): SharedStore | null {
	const edge = (globalThis as { caches?: { default?: SharedStore["cache"] } }).caches?.default;
	if (!edge) return null;
	try {
		const event = getRequestEvent();
		const ctx = event.platform?.ctx;
		return {
			cache: edge,
			key: new Request(new URL(SHARED_CACHE_PATH, event.url.origin), { method: "GET" }),
			waitUntil: ctx ? (promise) => ctx.waitUntil(promise) : null,
		};
	} catch {
		return null;
	}
}

function logSharedFailure(operation: "read" | "write", cause: unknown) {
	const message = cause instanceof Error ? cause.message.slice(0, 300) : null;
	console.error("[post_image_signature_cache_failed]", JSON.stringify({ operation, message }));
}

/** ほかの isolate が発行した URL をメモリへ取り込む。同じ画像を両方が発行していたら、期限の長い方にそろえる */
async function importShared(store: SharedStore, now: number) {
	try {
		const hit = await store.cache.match(store.key);
		if (!hit) return;
		const entries: unknown = await hit.json();
		if (!Array.isArray(entries)) return;
		for (const item of entries) {
			if (!Array.isArray(item)) continue;
			const [path, signedUrl, expiresAt] = item as unknown[];
			if (typeof path !== "string" || typeof signedUrl !== "string" || typeof expiresAt !== "number") continue;
			const entry = { signedUrl, expiresAt };
			if (!isReusable(entry, now)) continue;
			const mine = cache.get(path);
			if (!mine || mine.expiresAt < expiresAt) remember(path, entry, now);
		}
	} catch (error) {
		logSharedFailure("read", error);
	}
}

/**
 * メモリの対応表（取り込んだ分を含む）を共有キャッシュへ書く。同時に書かれたら後の方が残り、
 * 落ちた分は次に発行し直されるだけ（使い回しが減るだけで、間違った URL にはならない）。
 */
async function publishShared(store: SharedStore, now: number) {
	const entries = [...cache]
		.filter(([, entry]) => isReusable(entry, now))
		.sort(([, a], [, b]) => b.expiresAt - a.expiresAt)
		.slice(0, SHARED_MAX_ENTRIES);
	const newest = entries[0]?.[1];
	if (!newest) return;
	// いちばん新しい URL が使い回せなくなるまで置く。1件ごとの期限は読むときに確かめる
	const maxAge = Math.max(1, Math.ceil((newest.expiresAt - now - REUSE_MIN_REMAINING_MS) / 1000));
	const body = JSON.stringify(entries.map(([path, entry]) => [path, entry.signedUrl, entry.expiresAt]));
	const written = store.cache
		.put(
			store.key,
			new Response(body, {
				headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${maxAge}` },
			}),
		)
		.catch((error: unknown) => logSharedFailure("write", error));
	// 応答を返したあとも保存を続けられるよう、Workers に待ってもらう
	if (store.waitUntil) store.waitUntil(written);
	else await written;
}

/**
 * 保存している画像の URL → ページに出す URL の対応を返す。
 * 発行できなかった画像は固定リンク（/api/media/…、アクセス時に権限を確かめて転送する）にする。
 */
export async function signPostImageUrls(
	urls: readonly string[],
	client?: SupabaseClient<Database>,
	now = Date.now(),
): Promise<Map<string, string>> {
	const result = new Map<string, string>();
	const pending = new Map<string, string>(); // path → 保存している URL
	for (const url of new Set(urls)) {
		const path = postImagePathFromUrl(url);
		if (!path) {
			result.set(url, url);
			continue;
		}
		const reuse = cached(path, now);
		if (reuse) result.set(url, reuse);
		else pending.set(path, url);
	}
	if (pending.size === 0) return result;

	// メモリに無い分は、ほかの isolate が発行した URL を先に探す（#724）
	const shared = sharedStore();
	if (shared) {
		await importShared(shared, now);
		for (const [path, url] of pending) {
			const reuse = cached(path, now);
			if (!reuse) continue;
			result.set(url, reuse);
			pending.delete(path);
		}
		if (pending.size === 0) return result;
	}

	let issued = false;
	try {
		const { data, error } = await (client ?? createServiceRoleClient()).storage
			.from("post-images")
			.createSignedUrls([...pending.keys()], POST_IMAGE_SIGNED_URL_TTL_SECONDS);
		if (error) throw error;
		for (const item of data ?? []) {
			const url = item.path ? pending.get(item.path) : undefined;
			if (!url || !item.path || item.error || !item.signedUrl) continue;
			remember(
				item.path,
				{ signedUrl: item.signedUrl, expiresAt: now + POST_IMAGE_SIGNED_URL_TTL_SECONDS * 1000 },
				now,
			);
			result.set(url, item.signedUrl);
			issued = true;
		}
	} catch (error) {
		console.error("signPostImageUrls failed:", error);
	}
	if (shared && issued) await publishShared(shared, now);
	for (const url of pending.values()) {
		if (!result.has(url)) result.set(url, postImageMediaUrl(url));
	}
	return result;
}

/** テスト用: メモリの対応表を空にする（共有キャッシュは消さない。別の isolate に当たった状態になる） */
export function clearPostImageSignatureCache() {
	cache.clear();
}
