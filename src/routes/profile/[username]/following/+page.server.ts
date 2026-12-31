import { error } from "@sveltejs/kit";
import { canViewFollowLists, getFollowListWithStates } from "#lib/server/follow-list.ts";
import { type FollowListPage, getFollowCounts } from "#lib/server/queries.ts";
import { parseTimelineCursor } from "#lib/timeline-cursor.ts";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ params, url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();

	const { data: profile } = await supabase
		.from("profiles")
		.select("id, username, display_name, avatar_url, is_private")
		.eq("username", params.username)
		.maybeSingle();

	if (!profile) {
		error(404, "ユーザーが見つかりません");
	}

	const [followCounts, canView] = await Promise.all([
		getFollowCounts(supabase, profile.id),
		canViewFollowLists(supabase, profile, user?.id ?? null),
	]);
	const cursor = parseTimelineCursor(url.searchParams);
	// 鍵アカウントの一覧は、本人と承認されたフォロワーだけに見せる（人数は出す）
	if (!canView) {
		const hidden: FollowListPage & { failed: boolean } = { users: [], nextCursor: null, failed: false };
		return { profile, list: Promise.resolve(hidden), listHidden: true, followCounts, isContinuation: false, user };
	}

	// 50人ずつ（#244）。取得の失敗を「まだいません」と見せない
	const listPromise: Promise<FollowListPage & { failed: boolean }> = getFollowListWithStates(
		supabase,
		"following",
		profile.id,
		user?.id ?? null,
		cursor,
	).then(
		(page) => ({ ...page, failed: false }),
		(err) => {
			console.error("[profile/following] error:", err);
			return { users: [], nextCursor: null, failed: true };
		},
	);

	return { profile, list: listPromise, listHidden: false, followCounts, isContinuation: cursor != null, user };
};
