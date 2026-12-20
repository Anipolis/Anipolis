import type { SupabaseClient } from "@supabase/supabase-js";
import { fail } from "@sveltejs/kit";
import { deletePostAction, toggleBookmarkAction, toggleLikeAction, toggleRepostAction } from "#lib/server/actions.ts";
import {
	buildPriorityPostSearchFilter,
	buildRoomPostSearchFilter,
	MAX_ANIME_MATCHES,
	mergePrioritizedPosts,
	POST_SEARCH_LIMIT,
	quotedAnimeIdsForSearch,
	shouldMatchQuotedAnime,
} from "#lib/server/post-search.ts";
import { buildPostCardSelect } from "#lib/server/post-selects.ts";
import {
	buildTimelineNextCursor,
	buildTitleSearchFilter,
	enrichPostsWithCounts,
	fillTimelinePage,
	getAnimeRankingTrending,
	getBlockedUserIds,
	quoteOrFilterValue,
} from "#lib/server/queries.ts";
import { logQueryFailure } from "#lib/server/query-failure.ts";
import { attachFollowStates } from "#lib/server/user-rows.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import { type TimelineCursor, timelineCursorFilter } from "#lib/timeline-cursor.ts";
import type { Post, RawPost } from "#lib/types.ts";
import { buildIlikeContainsPattern, normalizeAccountQuery } from "#lib/utils/search.ts";
import type { Actions, PageServerLoad } from "./$types";

const POSTS_SELECT = buildPostCardSelect();
/** 検索結果の「作品」欄に出す数。超えたらアニメタブの検索へ案内する */
const ANIME_RESULT_LIMIT = 5;

type AnimeMatch = Pick<
	Database["public"]["Tables"]["anime"]["Row"],
	"id" | "title" | "cover_url" | "type" | "aired_from"
>;

export const load: PageServerLoad = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	const query = url.searchParams.get("q")?.trim() ?? "";
	const trendingPromise = supabase.rpc("get_trending_hashtags", { limit_count: 10 });
	const animeTrendingPromise = getAnimeRankingTrending(supabase, 5);

	if (!query) {
		const [trendingResult, animeTrending] = await Promise.all([trendingPromise, animeTrendingPromise]);
		return {
			query: "",
			animeMatches: [] as AnimeMatch[],
			hasMoreAnime: false,
			posts: [],
			users: [],
			postsFailed: false,
			usersFailed: false,
			user,
			trending: trendingResult.data ?? [],
			animeTrending,
		};
	}

	// ユーザー検索は "@name" の @ を外して照合する（投稿検索は入力どおり: メンションを含む本文が引ける）
	const accountQuery = normalizeAccountQuery(query);
	const accountPattern = accountQuery ? buildIlikeContainsPattern(accountQuery) : null;

	// 検索語に一致する作品を引く。「作品」欄に出し（未ログインでも）、本文一致に「その作品の引用投稿・ルームへの投稿」を加えて投稿を検索する
	const animePromise = shouldMatchQuotedAnime(query) ? fetchMatchingAnime(supabase, query) : Promise.resolve([]);
	const animeIdsPromise = animePromise.then((anime) => quotedAnimeIdsForSearch(anime.map((row) => row.id)));
	// 投稿の一覧は登録した人だけに見せる。未ログインはアカウントだけ検索する
	const postsPromise: Promise<PostSearchResult> = user
		? animeIdsPromise.then((animeIds) => searchPosts(supabase, query, animeIds, user.id))
		: Promise.resolve({ posts: [], error: null });

	const [animeFound, postsResult, usersResult, trendingResult, animeTrending] = await Promise.all([
		animePromise,
		postsPromise,
		accountPattern
			? supabase
					.from("profiles")
					.select("id, username, display_name, avatar_url, bio")
					.or(
						`username.ilike.${quoteOrFilterValue(accountPattern)},display_name.ilike.${quoteOrFilterValue(accountPattern)}`,
					)
					.limit(10)
			: Promise.resolve({ data: [], error: null }),
		trendingPromise,
		animeTrendingPromise,
	]);

	// 投稿・ユーザーの片方だけ読めなかったときは、読めた方を出しつつ、失敗した方を「見つからない」と見せない（#262）
	if (postsResult.error) logQueryFailure("searchPosts", postsResult.error);
	if (usersResult.error) logQueryFailure("searchUsers", usersResult.error);

	const posts = postsResult.posts;

	// ブロック相手は検索結果にも出さない（投稿側は enrichPostsWithCounts が除外する）
	const blockedUserIds = await getBlockedUserIds(supabase, user?.id ?? null);
	// 行の「フォローする」ボタンの状態も足す
	const users = await attachFollowStates(
		supabase,
		user?.id ?? null,
		(usersResult.data ?? []).filter((candidate) => !blockedUserIds.has(candidate.id)),
		(row) => row.id,
	);

	return {
		query,
		animeMatches: animeFound.slice(0, ANIME_RESULT_LIMIT),
		hasMoreAnime: animeFound.length > ANIME_RESULT_LIMIT,
		posts,
		users,
		postsFailed: Boolean(postsResult.error),
		usersFailed: Boolean(usersResult.error),
		user,
		trending: trendingResult.data ?? [],
		animeTrending,
	};
};

type PostSearchResult = { posts: Post[]; error: unknown | null };
type PostPage = { posts: Post[]; error: unknown | null; nextCursor: TimelineCursor | null };

/**
 * 投稿を検索する。先に「本文一致と、一致した作品の引用投稿」を新しい順に出し、
 * 枠が余ったときだけ、一致した作品のルームへの投稿で埋める（post-search.ts）。
 *
 * 余った枠は、見せない投稿（ミュート・ブロック・まだ見ていない話数の実況）を除いた後の数で決める。
 * 除く前の数で決めると、先に出す投稿がすべて隠れたとき、見せられるルームへの投稿があっても0件になる。
 * 除いて足りなくなった分は、どちらの段も続きを取り足して埋める（fillTimelinePage）。
 * 作品が一致しないときは本文一致だけなので、問い合わせは1回。
 */
async function searchPosts(
	supabase: SupabaseClient<Database>,
	query: string,
	animeIds: readonly number[],
	viewerId: string,
): Promise<PostSearchResult> {
	const fetchPage = async (filter: string, cursor: TimelineCursor | undefined): Promise<PostPage> => {
		let request = supabase
			.from("posts")
			.select(POSTS_SELECT)
			.or(filter)
			.order("created_at", { ascending: false })
			.order("id", { ascending: false })
			.limit(POST_SEARCH_LIMIT);
		if (cursor) request = request.or(timelineCursorFilter(cursor, "id"));
		const { data, error } = await request;
		if (error) return { posts: [], error, nextCursor: null };
		const rows = (data ?? []) as unknown as RawPost[];
		return {
			posts: await enrichPostsWithCounts(supabase, rows, viewerId),
			error: null,
			// 続きの目印は、除く前の行から作る（除いた後で作ると、隠れた投稿の分を読み飛ばせない）
			nextCursor: buildTimelineNextCursor(rows, POST_SEARCH_LIMIT, (row) => ({
				createdAt: row.created_at,
				id: row.id,
			})),
		};
	};

	const priorityFilter = buildPriorityPostSearchFilter(query, animeIds);
	const roomFilter = buildRoomPostSearchFilter(animeIds);
	// ルームへの投稿の1ページ目は、先に出す投稿と並べて取りにいく（待ち時間を増やさない）
	const firstRoomPage = roomFilter ? fetchPage(roomFilter, undefined) : null;
	const [priority] = await Promise.all([
		fillTimelinePage((cursor) => fetchPage(priorityFilter, cursor), undefined, { minVisible: POST_SEARCH_LIMIT }),
		firstRoomPage,
	]);
	if (priority.error) return { posts: [], error: priority.error };

	const open = POST_SEARCH_LIMIT - priority.posts.length;
	if (!roomFilter || !firstRoomPage || open <= 0) {
		return { posts: priority.posts.slice(0, POST_SEARCH_LIMIT), error: null };
	}

	// 本文も一致するルームへの投稿は、先に出した分と重なる。重なりを除いた数で、枠が埋まったかを見る
	const shown = new Set(priority.posts.map((post) => post.id));
	const rooms = await fillTimelinePage(
		async (cursor) => {
			const page = await (cursor ? fetchPage(roomFilter, cursor) : firstRoomPage);
			return { ...page, posts: page.posts.filter((post) => !shown.has(post.id)) };
		},
		undefined,
		{ minVisible: open },
	);
	if (rooms.error) {
		// ルームへの投稿だけ読めなかったときは、読めた分を出す。1件も無ければ「見つからない」と見せず失敗にする
		if (priority.posts.length > 0) logQueryFailure("searchRoomPosts", rooms.error);
		return { posts: priority.posts, error: priority.posts.length > 0 ? null : rooms.error };
	}
	return { posts: mergePrioritizedPosts(priority.posts, rooms.posts, POST_SEARCH_LIMIT), error: null };
}

/**
 * 検索語に一致する作品（既存のアニメ検索と同じ条件: 日本語題・英題・読み）を、放送時期の新しい順に。
 * 引用投稿の判定で多すぎるかを見るため上限 + 1 件まで取る（上限を超えたら引用投稿は本文一致だけで検索する）。
 * 取得に失敗したときは作品欄を出さず、投稿も本文一致だけにする。
 */
async function fetchMatchingAnime(supabase: SupabaseClient<Database>, query: string): Promise<AnimeMatch[]> {
	const { data, error } = await supabase
		.from("anime")
		.select("id, title, cover_url, type, aired_from")
		.or(buildTitleSearchFilter(query))
		.order("aired_from", { ascending: false, nullsFirst: false })
		.order("id", { ascending: false })
		.limit(MAX_ANIME_MATCHES + 1);
	if (error) {
		logQueryFailure("searchAnime", error);
		return [];
	}
	return data ?? [];
}

export const actions: Actions = {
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
};
