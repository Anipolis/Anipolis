import type { SupabaseClient } from "@supabase/supabase-js";
import { getNotificationFeedPage, type NotificationPage } from "#lib/server/queries.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import type { TimelineCursor } from "#lib/timeline-cursor.ts";

// 放送前のお知らせ（broadcast）は通知ではなくカレンダーに出す。
// 181 より前のマイリスト通知（mylist_status）も、もう出さない
const NOTIFICATION_TYPES = [
	"like",
	"repost",
	"reply",
	"mention",
	"follow",
	"follow_request",
	"anime_recommendation",
	"exchange_matched",
	"activity_like",
] as const;

/**
 * 通知の画面の1ページ（50件ずつ、#249）。アクティビティへのいいねは記録ごとに1件へまとめる（ページをまたいで数える。#664）。
 * 画面の load（先頭のページ）と、続きを下に足す入口（/api/notifications）で同じものを使う。
 * 読めなかったときは例外にする（「通知はありません」と見せない、#262）
 */
export function getNotificationsPage(
	supabase: SupabaseClient<Database>,
	userId: string,
	cursor?: TimelineCursor,
): Promise<NotificationPage> {
	return getNotificationFeedPage(supabase, userId, { types: NOTIFICATION_TYPES, cursor });
}
