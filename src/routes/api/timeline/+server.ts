import { getHomeActivityPage, getHomePostsPage } from "#lib/server/home-timeline.ts";
import { LIST_CURSOR_INVALID_MESSAGE, listPageRefusal, listPageResponse } from "#lib/server/list-page-response.ts";
import { parseTimelineCursor } from "#lib/timeline-cursor.ts";
import type { RequestHandler } from "./$types";

/**
 * ホームのタイムラインの続き（「さらに読み込む」で下に足す1ページ）。
 * tab は all（すべて）・following（フォロー中）・activity（アクティビティ）。
 * before と before_id（いま出ている一覧の続きの目印）は必須。先頭のページはホームの load が返す。
 * 右の列や投稿欄の分は返さない（続きを読むのに要るのは一覧だけ）。
 */
export const GET: RequestHandler = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	// 投稿の一覧は登録した人だけに見せる（ホームの load と同じ）
	if (!user) return listPageRefusal(401, "ログインが必要です");

	const tab = url.searchParams.get("tab") ?? "all";
	if (tab !== "all" && tab !== "following" && tab !== "activity") return listPageRefusal(400, "tab が不正です");
	const cursor = parseTimelineCursor(url.searchParams);
	if (!cursor) return listPageRefusal(400, LIST_CURSOR_INVALID_MESSAGE);

	const page =
		tab === "activity"
			? await getHomeActivityPage(supabase, user.id, cursor)
			: await getHomePostsPage(supabase, user.id, tab, cursor);
	return listPageResponse(`homeTimelineMore:${tab}`, page);
};
