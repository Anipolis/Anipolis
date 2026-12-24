import { LIST_CURSOR_INVALID_MESSAGE, listPageRefusal, listPageResponse } from "#lib/server/list-page-response.ts";
import { getNotificationsPage } from "#lib/server/notification-feed.ts";
import { parseTimelineCursor } from "#lib/timeline-cursor.ts";
import type { RequestHandler } from "./$types";

/**
 * 通知の続き（「さらに読み込む」で下に足す1ページ）。先頭のページは通知の画面の load が返す。
 * 読むだけで、既読にはしない（既読化は POST /api/notifications/read）
 */
export const GET: RequestHandler = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) return listPageRefusal(401, "ログインが必要です");
	const cursor = parseTimelineCursor(url.searchParams);
	if (!cursor) return listPageRefusal(400, LIST_CURSOR_INVALID_MESSAGE);

	try {
		const page = await getNotificationsPage(supabase, user.id, cursor);
		return listPageResponse("notificationsMore", { items: page.notifications, nextCursor: page.nextCursor });
	} catch (error) {
		return listPageResponse("notificationsMore", { items: [], error, nextCursor: null });
	}
};
