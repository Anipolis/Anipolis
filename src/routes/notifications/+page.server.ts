import { getNotificationsPage } from "#lib/server/notification-feed.ts";
import { getAnimeRankingTrending, getUnreadNotificationCount } from "#lib/server/queries.ts";
import { redirectToLogin } from "#lib/server/require-login.ts";
import { parseTimelineCursor } from "#lib/timeline-cursor.ts";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals: { supabase, safeGetSession }, url, parent }) => {
	const { user } = await safeGetSession();
	if (!user) redirectToLogin(url);

	await parent();

	// 既読化はここでは行わない。load は hover プリロードやブラウザの先読みでも走るため、
	// ここで書き込むとページを開いていなくても未読が消える（#242）。
	// 既読化は、描画後にページが POST /api/notifications/read を呼んで行う。
	// 50件ずつ。アクティビティへのいいねは記録ごとに1件へまとめる（ページをまたいで数える。#664）。
	// 続きは、画面が /api/notifications から読んで下に足す（#249）。?before=…&before_id=… の付いた前のリンクは、そこから先を出す。
	// 形の違うカーソルは捨てて先頭のページを出す（PostgREST のフィルタに埋め込むので）
	const cursor = parseTimelineCursor(url.searchParams);
	const [notificationPage, unreadCount, trendingResult, animeTrending] = await Promise.all([
		getNotificationsPage(supabase, user.id, cursor),
		getUnreadNotificationCount(supabase, user.id),
		supabase.rpc("get_trending_hashtags", { limit_count: 10 }),
		getAnimeRankingTrending(supabase, 5),
	]);

	return {
		notifications: notificationPage.notifications,
		nextCursor: notificationPage.nextCursor,
		isContinuation: cursor != null,
		unreadCount,
		trending: trendingResult.data ?? [],
		animeTrending,
	};
};
