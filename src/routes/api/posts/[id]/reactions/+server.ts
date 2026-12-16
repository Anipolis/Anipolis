import { json, type RequestHandler } from "@sveltejs/kit";
import { getPostReactionUsers } from "#lib/server/queries.ts";
import { attachBios, attachFollowStates } from "#lib/server/user-rows.ts";
import type { ReactionType } from "#lib/types.ts";

export const GET: RequestHandler = async ({ params, url, locals: { supabase, safeGetSession } }) => {
	const postId = params.id;
	if (!postId) {
		return json({ message: "投稿が見つかりません" }, { status: 404 });
	}

	const type = url.searchParams.get("type");
	if (type !== "like" && type !== "repost") {
		return json({ message: "リアクション種別が不正です" }, { status: 400 });
	}

	try {
		const [reactionUsers, { user }] = await Promise.all([
			getPostReactionUsers(supabase, postId, type as ReactionType),
			safeGetSession(),
		]);
		// 一覧の行に出す自己紹介と、「フォローする」ボタンの状態を足す
		const users = await attachFollowStates(
			supabase,
			user?.id ?? null,
			await attachBios(supabase, reactionUsers, (row) => row.user_id),
			(row) => row.user_id,
		);
		return json({ users });
	} catch {
		return json({ message: "リアクションしたユーザーの取得に失敗しました" }, { status: 500 });
	}
};
