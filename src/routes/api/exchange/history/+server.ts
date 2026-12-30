import { LIST_CURSOR_INVALID_MESSAGE, listPageRefusal, listPageResponse } from "#lib/server/list-page-response.ts";
import { getAnimeExchangeHistoryPage } from "#lib/server/queries.ts";
import { parseTimelineCursor } from "#lib/timeline-cursor.ts";
import type { RequestHandler } from "./$types";

/**
 * ボトルの履歴の続き（「さらに読み込む」で下に足す1ページ）。先頭のページは履歴の画面の load が返す。
 * 読めるのは自分の履歴だけ
 */
export const GET: RequestHandler = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) return listPageRefusal(401, "ログインが必要です");
	const cursor = parseTimelineCursor(url.searchParams);
	if (!cursor) return listPageRefusal(400, LIST_CURSOR_INVALID_MESSAGE);

	return listPageResponse("exchangeHistoryMore", await getAnimeExchangeHistoryPage(supabase, user.id, cursor));
};
