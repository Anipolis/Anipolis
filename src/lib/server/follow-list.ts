import type { SupabaseClient } from "@supabase/supabase-js";
import { checkIsFollowing, type FollowListPage, getFollowListPage } from "#lib/server/queries.ts";
import { attachFollowStates } from "#lib/server/user-rows.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import type { TimelineCursor } from "#lib/timeline-cursor.ts";

export type FollowDirection = "followers" | "following";

/**
 * フォロワー・フォロー中の一覧の1ページ（50人ずつ、#244）に、行の「フォローする」ボタンの状態を付けて返す。
 * 画面の load（先頭のページ）と、続きを下に足す入口（/api/users/[username]/follows）で同じものを使う。
 * 読めなかったときは例外にする（「まだいません」と見せない）
 */
export async function getFollowListWithStates(
	supabase: SupabaseClient<Database>,
	direction: FollowDirection,
	profileId: string,
	viewerId: string | null,
	cursor?: TimelineCursor,
): Promise<FollowListPage> {
	const page = await getFollowListPage(supabase, direction, profileId, viewerId, cursor);
	return { ...page, users: await attachFollowStates(supabase, viewerId, page.users, (row) => row.id) };
}

/**
 * フォロワー・フォロー中の一覧を見せてよい相手か。鍵アカウントの一覧は、本人と、承認されたフォロワーだけに見せる
 * （人数はプロフィールに出す。X・Instagram と同じ）。フォローしているかを読めなかったときは見せない
 */
export async function canViewFollowLists(
	supabase: SupabaseClient<Database>,
	profile: { id: string; is_private: boolean },
	viewerId: string | null,
): Promise<boolean> {
	if (!profile.is_private || viewerId === profile.id) return true;
	if (!viewerId) return false;
	return checkIsFollowing(supabase, viewerId, profile.id);
}
