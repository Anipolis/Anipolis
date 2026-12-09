import { error, redirect } from "@sveltejs/kit";
import { animeListCacheToken, peekAnimeList, storeAnimeList } from "#lib/anime-list-cache.ts";
import { MFA_REQUIRED_CODE } from "#lib/mfa-required.ts";
import type { AnimeListPageData } from "#lib/server/anime-list-page.ts";
import type { PageLoad } from "./$types";

/**
 * 作品一覧は /api/anime/list から読む。ブラウザでは結果をしばらく覚えて、タブ・ページ・絞り込みの行き来や
 * 作品ページからの「戻る」では取り直さない（#lib/anime-list-cache.ts）。最初の表示はサーバーで描画する。
 * 覚えている間は invalidateAll() でも取り直さないので、一覧を読み直したいときは先に clearAnimeListCache() を呼ぶ
 */
export const load: PageLoad = async ({ url, fetch, parent }) => {
	const { user } = await parent();
	const cached = peekAnimeList(user?.id ?? null, url.search);
	if (cached) return cached;

	const token = animeListCacheToken();
	const response = await fetch(`/api/anime/list${url.search}`);
	if (!response.ok) {
		// 同じブラウザの別のタブでログインし直すと、このタブもコード待ちのログインになる。画面と同じくコード入力へ回す
		const body: { code?: unknown } | null =
			response.status === 403 ? await response.json().catch(() => null) : null;
		if (body?.code === MFA_REQUIRED_CODE)
			redirect(303, `/auth/mfa?next=${encodeURIComponent(url.pathname + url.search)}`);
		error(Math.min(response.status, 500), "作品一覧を読み込めませんでした");
	}
	const data: AnimeListPageData = await response.json();
	storeAnimeList(url.search, data, token);
	return data;
};
