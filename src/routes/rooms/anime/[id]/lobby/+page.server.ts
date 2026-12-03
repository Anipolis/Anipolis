import { error, fail } from "@sveltejs/kit";
import {
	deletePostAction,
	insertPostWithHashtags,
	toggleBookmarkAction,
	toggleLikeAction,
	toggleRepostAction,
} from "#lib/server/actions.ts";
import {
	countRoomPosts,
	getAnime,
	getAnimeRankingTrending,
	getGlobalAnimeLobbySession,
	getLatestRoomPosts,
} from "#lib/server/queries.ts";
import { roomHashtag, stripTrailingRoomHashtag } from "#lib/server/room-hashtag.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ params, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	const anime = await getAnime(supabase, params.id, user?.id ?? null);
	if (anime?.room_type !== "global") throw error(404, "作品ルームが見つかりません");

	const session = await getGlobalAnimeLobbySession(supabase, anime.id);
	if (!session) throw error(404, "作品ルームが見つかりません");

	const hashtag = roomHashtag(anime);
	const roomRef = { kind: "broadcast", id: session.id } as const;
	const [postPage, postCount, trending, animeTrending] = await Promise.all([
		getLatestRoomPosts(supabase, roomRef, user?.id ?? null),
		countRoomPosts(supabase, roomRef),
		supabase.rpc("get_trending_hashtags", { limit_count: 10 }),
		getAnimeRankingTrending(supabase, 5),
	]);

	return {
		anime,
		room: {
			session_id: session.id,
			date: "lobby",
			kind: "global" as const,
			hashtag,
			scheduled_at: session.scheduled_at,
			posting_opens_at: session.posting_opens_at,
			posting_closes_at: session.posting_closes_at,
			duration_minutes: session.duration_minutes,
			title: `${anime.title} 作品ルーム`,
			has_older_posts: postPage.hasMore,
			older_cursor: postPage.oldestCursor,
			post_count: postCount?.count ?? null,
			post_count_at: postCount?.countedAt ?? null,
		},
		posts: postPage.posts,
		trending: trending.data ?? [],
		animeTrending,
		user,
	};
};

export const actions: Actions = {
	createPost: async ({ request, params, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });

		const anime = await getAnime(supabase, params.id, user.id);
		if (anime?.room_type !== "global") return fail(404, { message: "作品ルームが見つかりません" });

		const session = await getGlobalAnimeLobbySession(supabase, anime.id);
		if (!session) return fail(404, { message: "作品ルームが見つかりません" });

		const form = await request.formData();
		const rawContent = (form.get("content") as string | null) ?? "";
		const hashtag = roomHashtag(anime);
		const content = stripTrailingRoomHashtag(rawContent, hashtag);
		if (!content) return fail(400, { message: "投稿内容を入力してください" });

		return insertPostWithHashtags(supabase, user.id, content, null, [], anime.id, null, null, session.id, null, [
			hashtag,
		]);
	},

	deletePost: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return deletePostAction(request, supabase, user.id);
	},

	like: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return toggleLikeAction(request, supabase, user.id);
	},

	bookmark: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return toggleBookmarkAction(request, supabase, user.id);
	},

	repost: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return toggleRepostAction(request, supabase, user.id);
	},
};
