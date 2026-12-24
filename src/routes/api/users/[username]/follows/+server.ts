import { getFollowListWithStates } from "#lib/server/follow-list.ts";
import { LIST_CURSOR_INVALID_MESSAGE, listPageRefusal, listPageResponse } from "#lib/server/list-page-response.ts";
import { parseTimelineCursor } from "#lib/timeline-cursor.ts";
import type { RequestHandler } from "./$types";

/**
 * フォロワー・フォロー中の一覧の続き（「さらに読み込む」で下に足す1ページ）。
 * direction は followers（フォロワー）・following（フォロー中）。先頭のページは画面の load が返す。
 * 見える範囲は画面の load と同じ（follows の RLS と、見ている人とのブロックの関係）
 */
export const GET: RequestHandler = async ({ params, url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	const direction = url.searchParams.get("direction");
	if (direction !== "followers" && direction !== "following") return listPageRefusal(400, "direction が不正です");
	const cursor = parseTimelineCursor(url.searchParams);
	if (!cursor) return listPageRefusal(400, LIST_CURSOR_INVALID_MESSAGE);

	const { data: profile } = await supabase
		.from("profiles")
		.select("id")
		.eq("username", params.username)
		.maybeSingle();
	if (!profile) return listPageRefusal(404, "ユーザーが見つかりません");

	try {
		const page = await getFollowListWithStates(supabase, direction, profile.id, user?.id ?? null, cursor);
		return listPageResponse(`followListMore:${direction}`, { items: page.users, nextCursor: page.nextCursor });
	} catch (error) {
		return listPageResponse(`followListMore:${direction}`, { items: [], error, nextCursor: null });
	}
};
