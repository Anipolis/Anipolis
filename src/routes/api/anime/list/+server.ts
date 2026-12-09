import { json } from "@sveltejs/kit";
import { loadAnimeListPage } from "#lib/server/anime-list-page.ts";
import type { RequestHandler } from "./$types";

/**
 * 作品一覧（/anime）の 1 ページ分。ページの load が呼び、画面は結果をしばらく覚えて使い回す。
 * マイリストの状態やブロック関係で中身が人ごとに変わるので、共有のキャッシュには載せない
 */
export const GET: RequestHandler = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	const data = await loadAnimeListPage(supabase, user?.id ?? null, url.searchParams);
	return json(data, { headers: { "cache-control": "private, no-store" } });
};
