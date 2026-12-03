import { error, fail } from "@sveltejs/kit";
import {
	cancelEventAction,
	deletePostAction,
	insertPostWithHashtags,
	toggleBookmarkAction,
	toggleLikeAction,
	toggleRepostAction,
	updateEventAction,
} from "#lib/server/actions.ts";
import {
	countRoomPosts,
	getAnime,
	getAnimeRankingTrending,
	getEvent,
	getLatestRoomPosts,
	isAdminUser,
} from "#lib/server/queries.ts";
import { eventBroadcastDateKey } from "#lib/utils/event-time.ts";
import type { Actions, PageServerLoad } from "./$types";

const DEFAULT_EVENT_DURATION_MINUTES = 6 * 60;

export const load: PageServerLoad = async ({ params, locals: { supabase, safeGetSession } }) => {
	// イベントルームはリアルタイムルームの放送日ウィンドウ制限（animeIsScheduledForDate 相当）の対象外。
	// アニメに紐づいていないイベントや、放送スケジュールと無関係な単発イベントも成立させるため意図的に外している。
	const { user } = await safeGetSession();

	const event = await getEvent(supabase, params.id);
	if (!event) throw error(404, "イベントが見つかりません");

	const roomRef = { kind: "event", id: event.id } as const;
	const [anime, postPage, postCount, trending, animeTrending, canManage] = await Promise.all([
		event.anime_id ? getAnime(supabase, event.anime_id, user?.id ?? null) : Promise.resolve(null),
		getLatestRoomPosts(supabase, roomRef, user?.id ?? null),
		countRoomPosts(supabase, roomRef),
		supabase.rpc("get_trending_hashtags", { limit_count: 10 }),
		getAnimeRankingTrending(supabase, 5),
		user ? isAdminUser(supabase, user.id) : Promise.resolve(false),
	]);

	const scheduledMs = new Date(event.scheduled_at).getTime();
	const durationMinutes = event.duration_minutes ?? DEFAULT_EVENT_DURATION_MINUTES;
	const postingClosesAt = new Date(scheduledMs + durationMinutes * 60 * 1000).toISOString();
	const roomDate = eventBroadcastDateKey(event.scheduled_at) ?? event.scheduled_at.slice(0, 10);

	return {
		event,
		canManageEvent: canManage,
		anime,
		room: {
			session_id: event.id,
			date: roomDate,
			kind: "event" as const,
			hashtag: event.hashtag,
			scheduled_at: event.scheduled_at,
			posting_opens_at: event.scheduled_at,
			posting_closes_at: postingClosesAt,
			duration_minutes: event.duration_minutes,
			title: event.title,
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
	// イベントルームへの投稿
	createPost: async ({ request, params, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });

		const form = await request.formData();
		const content = (form.get("content") as string | null)?.trim() ?? "";
		if (!content) return fail(400, { message: "投稿内容を入力してください" });
		const event = await getEvent(supabase, params.id);
		if (!event) return fail(404, { message: "イベントが見つかりません" });
		if (event.is_cancelled) return fail(404, { message: "イベントが見つかりません" });

		const scheduledMs = new Date(event.scheduled_at).getTime();
		const durationMinutes = event.duration_minutes ?? DEFAULT_EVENT_DURATION_MINUTES;
		const postingClosesAtMs = scheduledMs + durationMinutes * 60 * 1000;
		const now = Date.now();
		if (now < scheduledMs) return fail(403, { message: "このイベントはまだ投稿を受け付けていません" });
		if (now > postingClosesAtMs) return fail(403, { message: "このイベントの投稿受付は終了しました" });

		const animeId = event.anime_id;

		return insertPostWithHashtags(
			supabase,
			user.id,
			content,
			null,
			[],
			animeId,
			null,
			null,
			null,
			null,
			[event.hashtag],
			event.id,
		);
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

	repost: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return toggleRepostAction(request, supabase, user.id);
	},
	bookmark: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return toggleBookmarkAction(request, supabase, user.id);
	},

	updateEvent: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return updateEventAction(request, supabase, user.id);
	},

	cancelEvent: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return cancelEventAction(request, supabase, user.id);
	},
};
