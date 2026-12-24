import { LIST_CURSOR_INVALID_MESSAGE, listPageRefusal, listPageResponse } from "#lib/server/list-page-response.ts";
import { getProfileActivityPage, getProfilePostsPage, isProfilePostsTab } from "#lib/server/profile-lists.ts";
import { checkIsFollowing } from "#lib/server/queries.ts";
import { parseTimelineCursor } from "#lib/timeline-cursor.ts";
import type { RequestHandler } from "./$types";

/**
 * プロフィールのタブの続き（「さらに読み込む」で下に足す1ページ）。
 * tab は posts（投稿）・images（画像）・likes（いいね）・bookmarks（ブックマーク）・activity（アクティビティ）。
 * 先頭のページはプロフィールの load が返す。見せる相手の決め方は load と同じ（profile-lists.ts）：
 * 鍵アカウントはフォロワーだけ、投稿の一覧は登録した人だけ、いいね・ブックマークは本人だけ。見せない相手には空を返す
 */
export const GET: RequestHandler = async ({ params, url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	const tab = url.searchParams.get("tab") ?? "posts";
	if (tab !== "activity" && !isProfilePostsTab(tab)) return listPageRefusal(400, "tab が不正です");
	const cursor = parseTimelineCursor(url.searchParams);
	if (!cursor) return listPageRefusal(400, LIST_CURSOR_INVALID_MESSAGE);

	const { data: owner } = await supabase
		.from("profiles")
		.select("id, username, display_name, avatar_url, is_private, list_is_public")
		.eq("username", params.username)
		.maybeSingle();
	if (!owner) return listPageRefusal(404, "ユーザーが見つかりません");

	const viewerId = user?.id ?? null;
	const isOwn = viewerId === owner.id;
	const isFollowing = viewerId && !isOwn ? await checkIsFollowing(supabase, viewerId, owner.id) : false;
	const viewer = { id: viewerId, isOwn, canViewContent: isOwn || !owner.is_private || isFollowing };

	const page =
		tab === "activity"
			? await getProfileActivityPage(supabase, owner, viewer, cursor)
			: await getProfilePostsPage(supabase, owner, viewer, tab, cursor);
	return listPageResponse(`profileMore:${tab}`, page);
};
