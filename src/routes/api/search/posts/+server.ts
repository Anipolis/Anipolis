import { parseSearchFilters } from "#lib/search-tabs.ts";
import { LIST_CURSOR_INVALID_MESSAGE, listPageRefusal, listPageResponse } from "#lib/server/list-page-response.ts";
import { getLatestSearchPostsPage, matchedAnimeIdsForPosts } from "#lib/server/search-posts.ts";
import { parseTimelineCursor } from "#lib/timeline-cursor.ts";
import type { RequestHandler } from "./$types";

/**
 * 全体検索の「最新」「画像」の続き（「さらに読み込む」で下に足す1ページ）。
 * q は検索語、tab は latest（最新）・images（画像）、
 * period と spoiler は絞り込み（検索の画面の URL と同じ）。先頭のページは検索の画面の load が返す。
 * 「関連度順」は上限までで止めるので、続きは無い
 */
export const GET: RequestHandler = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	// 投稿の一覧は登録した人だけに見せる（検索の画面の load と同じ）
	if (!user) return listPageRefusal(401, "ログインが必要です");

	const query = url.searchParams.get("q")?.trim() ?? "";
	if (!query) return listPageRefusal(400, "q が必要です");
	const tab = url.searchParams.get("tab") ?? "latest";
	if (tab !== "latest" && tab !== "images") return listPageRefusal(400, "tab が不正です");
	const cursor = parseTimelineCursor(url.searchParams);
	if (!cursor) return listPageRefusal(400, LIST_CURSOR_INVALID_MESSAGE);

	const animeIds = await matchedAnimeIdsForPosts(supabase, query);
	const page = await getLatestSearchPostsPage(supabase, query, animeIds, user.id, cursor, {
		imagesOnly: tab === "images",
		filters: parseSearchFilters(url.searchParams),
	});
	return listPageResponse(`searchPostsMore:${tab}`, {
		items: page.posts,
		error: page.error,
		nextCursor: page.nextCursor,
	});
};
