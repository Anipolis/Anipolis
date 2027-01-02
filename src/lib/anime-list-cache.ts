import type { AnimeListPageData } from "#lib/server/anime-list-page.ts";
import { browser } from "$app/env";

/**
 * 作品一覧（/anime）の結果を、タブ・ページ・絞り込みの行き来や作品ページからの「戻る」で取り直さないためのキャッシュ。
 *
 * - 置き場所はブラウザのメモリだけ。サーバーではモジュールの変数が全員で共有されるので何も覚えない
 * - 結果にはマイリストの状態（話数も）が入り、ランキングの数え方もブロック関係で変わる。アカウント切替は
 *   ページを読み込み直さないので、結果はサーバーが返したユーザー ID と組にして持ち、同じ人にだけ返す
 * - マイリストやブロックが変わりうるときは捨てる。フォームを送信したとき（clearAnimeListCacheOnSubmit）、
 *   /anime の外へ移ったとき（実況で話数が進む・ブロックする等、外では変わりうる）、別のタブやアプリから
 *   戻ってきたとき（clearAnimeListCacheOnReturn。そちらでマイリストが変わりうる）。クイック編集は今の話数・スコアも
 *   一緒に送るので、古いまま残すと新しい値を上書きしてしまう
 */

/** タブを行き来する間だけ使えればよいので短め */
export const ANIME_LIST_CACHE_TTL_MS = 5 * 60_000;
/** 覚えておくページの数。超えたら古いものから捨てる */
const MAX_ENTRIES = 30;

const entries = new Map<string, { data: AnimeListPageData; fetchedAt: number }>();
let generation = 0;

function keyOf(userId: string | null, search: string): string {
	return `${userId ?? ""}\n${search}`;
}

/** 同じ人・同じ URL のクエリ（`?tab=trending&page=2` など）の結果を、期限内なら返す */
export function peekAnimeList(
	userId: string | null,
	search: string,
	now: number = Date.now(),
): AnimeListPageData | null {
	if (!browser) return null;
	const key = keyOf(userId, search);
	const entry = entries.get(key);
	if (!entry) return null;
	if (now - entry.fetchedAt >= ANIME_LIST_CACHE_TTL_MS) {
		entries.delete(key);
		return null;
	}
	return entry.data;
}

/** 取得を始める前に受け取り、storeAnimeList に渡す。取得中に捨てられた結果を覚えないための印 */
export function animeListCacheToken(): number {
	return generation;
}

/** 取得した結果を、サーバーが返したユーザー ID と組にして覚える。token の後に捨てられていたら覚えない */
export function storeAnimeList(search: string, data: AnimeListPageData, token: number, now: number = Date.now()): void {
	if (!browser || token !== generation) return;
	const key = keyOf(data.userId, search);
	entries.delete(key);
	entries.set(key, { data, fetchedAt: now });
	while (entries.size > MAX_ENTRIES) {
		const oldest = entries.keys().next().value;
		if (oldest === undefined) break;
		entries.delete(oldest);
	}
}

export function clearAnimeListCache(): void {
	// サーバーではモジュールの状態が全員で共有されるので触らない
	if (!browser) return;
	entries.clear();
	generation += 1;
}

/** 別のタブやアプリから戻ってきたら捨てる（そちらで話数が進んだり、マイリストが変わったりしうる） */
export function clearAnimeListCacheOnReturn(): void {
	if (document.visibilityState === "visible") clearAnimeListCache();
}

/** 作品一覧と作品ページ。ここを行き来する間は覚えたままにする（変更はフォームの送信で捨てる） */
export function isAnimeListCacheArea(pathname: string): boolean {
	return pathname === "/anime" || pathname.startsWith("/anime/");
}

/**
 * フォームの送信（POST）を見たら捨てる。マイリストの保存・ブロック・管理者の作品編集などはフォームで送る。
 * 送信の前に捨てるので、送信に失敗しても次の表示で取り直すだけ
 */
export function clearAnimeListCacheOnSubmit(event: SubmitEvent): void {
	const form = event.target;
	if (!(form instanceof HTMLFormElement)) return;
	const method = event.submitter?.getAttribute("formmethod") ?? form.getAttribute("method") ?? "get";
	if (method.toLowerCase() === "post") clearAnimeListCache();
}
