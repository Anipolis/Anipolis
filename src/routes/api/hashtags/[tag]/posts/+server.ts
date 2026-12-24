import { LIST_CURSOR_INVALID_MESSAGE, listPageRefusal, listPageResponse } from "#lib/server/list-page-response.ts";
import { fillTimelinePage, getHashtagPostsPage } from "#lib/server/queries.ts";
import { parseTimelineCursor } from "#lib/timeline-cursor.ts";
import type { RequestHandler } from "./$types";

/** ハッシュタグの画面の続き（「さらに読み込む」で下に足す1ページ）。先頭のページは画面の load が返す */
export const GET: RequestHandler = async ({ params, url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	// 投稿の一覧は登録した人だけに見せる（画面の load と同じ）
	if (!user) return listPageRefusal(401, "ログインが必要です");
	const cursor = parseTimelineCursor(url.searchParams);
	if (!cursor) return listPageRefusal(400, LIST_CURSOR_INVALID_MESSAGE);

	const tag = params.tag.toLowerCase();
	// ミュートで間引かれて少ないときは、画面の load と同じく続きを取り足す
	const page = await fillTimelinePage((next) => getHashtagPostsPage(supabase, tag, user.id, next), cursor);
	return listPageResponse("hashtagMore", { items: page.posts, error: page.error, nextCursor: page.nextCursor });
};
