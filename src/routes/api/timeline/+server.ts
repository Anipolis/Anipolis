import { json } from "@sveltejs/kit";
import { getHomeActivityPage, getHomePostsPage } from "#lib/server/home-timeline.ts";
import { logQueryFailure, QUERY_FAILED_MESSAGE } from "#lib/server/query-failure.ts";
import { parseTimelineCursor } from "#lib/timeline-cursor.ts";
import type { RequestHandler } from "./$types";

// 見る人によって中身が変わるので、共有のキャッシュに載せない（#722）
const HEADERS = { "Cache-Control": "private, no-store" };

/**
 * ホームのタイムラインの続き（「さらに読み込む」で下に足す1ページ）。
 * tab は all（すべて）・following（フォロー中）・activity（アクティビティ）。
 * before と before_id（いま出ている一覧の続きの目印）は必須。先頭のページはホームの load が返す。
 * 右の列や投稿欄の分は返さない（続きを読むのに要るのは一覧だけ）。
 */
export const GET: RequestHandler = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	// 投稿の一覧は登録した人だけに見せる（ホームの load と同じ）
	if (!user) return json({ message: "ログインが必要です" }, { status: 401, headers: HEADERS });

	const tab = url.searchParams.get("tab") ?? "all";
	if (tab !== "all" && tab !== "following" && tab !== "activity") {
		return json({ message: "tab が不正です" }, { status: 400, headers: HEADERS });
	}
	// before / before_id は PostgREST のフィルタに埋め込むので、形を厳密に確かめる（#243）
	const cursor = parseTimelineCursor(url.searchParams);
	if (!cursor) return json({ message: "before / before_id が不正です" }, { status: 400, headers: HEADERS });

	const page =
		tab === "activity"
			? await getHomeActivityPage(supabase, user.id, cursor)
			: await getHomePostsPage(supabase, user.id, tab, cursor);
	if (page.error) {
		// 失敗を「続きはありません」と見せない。画面は「読み込めませんでした」を出して、押し直せるようにする
		logQueryFailure(`homeTimelineMore:${tab}`, page.error);
		return json({ message: QUERY_FAILED_MESSAGE }, { status: 503, headers: HEADERS });
	}
	return json({ items: page.items, nextCursor: page.nextCursor }, { headers: HEADERS });
};
