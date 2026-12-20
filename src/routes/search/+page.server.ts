import type { SupabaseClient } from "@supabase/supabase-js";
import { fail } from "@sveltejs/kit";
import { deletePostAction, toggleBookmarkAction, toggleLikeAction, toggleRepostAction } from "#lib/server/actions.ts";
import {
	buildPostSearchFilter,
	buildPriorityPostSearchFilter,
	MAX_ANIME_MATCHES,
	mergePrioritizedPosts,
	POST_SEARCH_LIMIT,
	quotedAnimeIdsForSearch,
	shouldMatchQuotedAnime,
} from "#lib/server/post-search.ts";
import { buildPostCardSelect } from "#lib/server/post-selects.ts";
import {
	buildTitleSearchFilter,
	enrichPostsWithCounts,
	getAnimeRankingTrending,
	getBlockedUserIds,
	quoteOrFilterValue,
} from "#lib/server/queries.ts";
import { logQueryFailure } from "#lib/server/query-failure.ts";
import { attachFollowStates } from "#lib/server/user-rows.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import type { RawPost } from "#lib/types.ts";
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
		? animeIdsPromise.then((animeIds) => searchPosts(supabase, query, animeIds))
		: Promise.resolve({ data: [], error: null });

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

	const posts = await enrichPostsWithCounts(supabase, postsResult.data, user?.id ?? null);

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

type PostSearchResult = { data: RawPost[]; error: unknown | null };

/**
 * 投稿を検索する。先に「本文一致と、一致した作品の引用投稿」を新しい順に出し、
 * 枠が余ったときだけ、一致した作品のルームへの投稿で埋める（post-search.ts）。
 * 作品が一致しないときは本文一致だけなので、問い合わせは1回。
 */
async function searchPosts(
	supabase: SupabaseClient<Database>,
	query: string,
	animeIds: readonly number[],
): Promise<PostSearchResult> {
	const run = async (filter: string): Promise<PostSearchResult> => {
		const { data, error } = await supabase
			.from("posts")
			.select(POSTS_SELECT)
			.or(filter)
			.order("created_at", { ascending: false })
			.limit(POST_SEARCH_LIMIT);
		return { data: (data ?? []) as unknown as RawPost[], error };
	};
	const priorityFilter = buildPriorityPostSearchFilter(query, animeIds);
	const allFilter = buildPostSearchFilter(query, animeIds);
	if (allFilter === priorityFilter) return run(priorityFilter);

	const [priority, all] = await Promise.all([run(priorityFilter), run(allFilter)]);
	if (priority.error) return { data: [], error: priority.error };
	if (all.error) {
		// ルームへの投稿だけ読めなかったときは、読めた分を出す。1件も無ければ「見つからない」と見せず失敗にする
		if (priority.data.length > 0) logQueryFailure("searchRoomPosts", all.error);
		return { data: priority.data, error: priority.data.length > 0 ? null : all.error };
	}
	return { data: mergePrioritizedPosts(priority.data, all.data, POST_SEARCH_LIMIT), error: null };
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
