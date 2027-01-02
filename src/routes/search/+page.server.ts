import type { SupabaseClient } from "@supabase/supabase-js";
import { fail } from "@sveltejs/kit";
import { parseSearchFilters, parseSearchTab, type SearchFilters } from "#lib/search-tabs.ts";
import { deletePostAction, toggleBookmarkAction, toggleLikeAction, toggleRepostAction } from "#lib/server/actions.ts";
import {
	buildPriorityPostSearchFilter,
	buildRoomPostSearchFilter,
	MAX_ANIME_MATCHES,
	mergePrioritizedPosts,
	POST_SEARCH_LIMIT,
} from "#lib/server/post-search.ts";
import { fillTimelinePage, getBlockedUserIds, quoteOrFilterValue } from "#lib/server/queries.ts";
import { logQueryFailure } from "#lib/server/query-failure.ts";
import {
	type AnimeMatch,
	fetchMatchingAnime,
	fetchSearchPostPage,
	getLatestSearchPostsPage,
	matchedAnimeIdsForPosts,
	type SearchPostPage,
} from "#lib/server/search-posts.ts";
import { attachFollowStates } from "#lib/server/user-rows.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import { parseTimelineCursor, type TimelineCursor } from "#lib/timeline-cursor.ts";
import type { Post } from "#lib/types.ts";
import { buildIlikeContainsPattern, normalizeAccountQuery } from "#lib/utils/search.ts";
import type { Actions, PageServerLoad } from "./$types";

/** 「アカウント」タブに出す数 */
const ACCOUNT_RESULT_LIMIT = 30;

type AccountMatch = Awaited<ReturnType<typeof searchAccounts>>["users"][number];

/** 開いているタブの分だけを埋める。ほかのタブの分は空のまま返す */
type SearchResults = {
	posts: Post[];
	postsFailed: boolean;
	/** 「関連度順」で、上限まで出していて続きがあるかもしれない（「最新」タブへ案内する） */
	postsHasMore: boolean;
	/** 「最新」「画像」の続きの目印 */
	postsNextCursor: TimelineCursor | null;
	animeMatches: AnimeMatch[];
	hasMoreAnime: boolean;
	animeFailed: boolean;
	users: AccountMatch[];
	usersFailed: boolean;
};

function noResults(): SearchResults {
	return {
		posts: [],
		postsFailed: false,
		postsHasMore: false,
		postsNextCursor: null,
		animeMatches: [],
		hasMoreAnime: false,
		animeFailed: false,
		users: [],
		usersFailed: false,
	};
}

export const load: PageServerLoad = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	const query = url.searchParams.get("q")?.trim() ?? "";
	const tab = parseSearchTab(url.searchParams.get("tab"));
	const filters = parseSearchFilters(url.searchParams);
	const viewerId = user?.id ?? null;

	// 開いているタブの一覧だけを読む（プロフィールのタブと同じ）
	const loadResults = async (): Promise<Partial<SearchResults>> => {
		if (!query) return {};
		if (tab === "anime") return searchAnimeTab(supabase, query);
		if (tab === "accounts") return searchAccounts(supabase, query, viewerId);
		// 投稿の一覧は登録した人だけに見せる
		if (!viewerId) return {};
		const animeIds = await matchedAnimeIdsForPosts(supabase, query);
		if (tab === "top") return searchTopPosts(supabase, query, animeIds, viewerId, filters);
		const page = await getLatestSearchPostsPage(
			supabase,
			query,
			animeIds,
			viewerId,
			parseTimelineCursor(url.searchParams),
			{
				imagesOnly: tab === "images",
				filters,
			},
		);
		// 読めなかったときは「見つからない」と見せない（#262）
		if (page.error) logQueryFailure("searchPosts", page.error);
		return { posts: page.posts, postsFailed: Boolean(page.error), postsNextCursor: page.nextCursor };
	};

	const results = await loadResults();

	return {
		query,
		tab,
		filters,
		...noResults(),
		...results,
		user,
	};
};

/** 「アニメ」タブ。上限を超えたら、続きはアニメの一覧の検索へ案内する。読めなかったときは「見つからない」と見せない */
async function searchAnimeTab(supabase: SupabaseClient<Database>, query: string): Promise<Partial<SearchResults>> {
	const { rows, failed } = await fetchMatchingAnime(supabase, query);
	return {
		animeMatches: rows.slice(0, MAX_ANIME_MATCHES),
		hasMoreAnime: rows.length > MAX_ANIME_MATCHES,
		animeFailed: failed,
	};
}

/**
 * 「アカウント」タブ。"@name" の @ を外して、ID と名前を照合する
 * （投稿の検索は入力どおり: メンションを含む本文が引ける）。ブロック相手は出さない。
 */
async function searchAccounts(supabase: SupabaseClient<Database>, query: string, viewerId: string | null) {
	const accountQuery = normalizeAccountQuery(query);
	if (!accountQuery) return { users: [], usersFailed: false };
	const pattern = buildIlikeContainsPattern(accountQuery);
	const { data, error } = await supabase
		.from("profiles")
		.select("id, username, display_name, avatar_url, bio")
		.or(`username.ilike.${quoteOrFilterValue(pattern)},display_name.ilike.${quoteOrFilterValue(pattern)}`)
		.order("username", { ascending: true })
		.limit(ACCOUNT_RESULT_LIMIT);
	if (error) logQueryFailure("searchUsers", error);

	const blockedUserIds = await getBlockedUserIds(supabase, viewerId);
	// 行の「フォローする」ボタンの状態も足す
	const users = await attachFollowStates(
		supabase,
		viewerId,
		(data ?? []).filter((candidate) => !blockedUserIds.has(candidate.id)),
		(row) => row.id,
	);
	return { users, usersFailed: Boolean(error) };
}

type TopPosts = { posts: Post[]; error: unknown | null; hasMore: boolean };

/**
 * 「関連度順」の投稿。先に「本文一致と、一致した作品の引用投稿」を新しい順に出し、
 * 枠が余ったときだけ、一致した作品のルームへの投稿で埋める（post-search.ts）。
 *
 * 余った枠は、見せない投稿（ミュート・ブロック・まだ見ていない話数の実況）を除いた後の数で決める。
 * 除く前の数で決めると、先に出す投稿がすべて隠れたとき、見せられるルームへの投稿があっても0件になる。
 * 除いて足りなくなった分は、どちらの段も続きを取り足して埋める（fillTimelinePage）。
 * 作品が一致しないときは本文一致だけなので、問い合わせは1回。
 *
 * hasMore は、出した分のほかにまだ投稿がありそうか（「最新」タブへ案内する）。
 */
async function findTopPosts(
	supabase: SupabaseClient<Database>,
	query: string,
	animeIds: readonly number[],
	viewerId: string,
	filters: SearchFilters,
): Promise<TopPosts> {
	const spoilers = { includeSpoilers: filters.spoilers };
	const fetchPage = (filter: string, cursor: TimelineCursor | undefined) =>
		fetchSearchPostPage(supabase, viewerId, filter, cursor, { filters });

	const priorityFilter = buildPriorityPostSearchFilter(query, animeIds, spoilers);
	const roomFilter = buildRoomPostSearchFilter(animeIds, spoilers);
	// ルームへの投稿の1ページ目は、先に出す投稿と並べて取りにいく（待ち時間を増やさない）
	const firstRoomPage = roomFilter ? fetchPage(roomFilter, undefined) : null;
	const [priority, firstRooms] = await Promise.all([
		fillTimelinePage((cursor) => fetchPage(priorityFilter, cursor), undefined, { minVisible: POST_SEARCH_LIMIT }),
		firstRoomPage,
	]);
	if (priority.error) return { posts: [], error: priority.error, hasMore: false };

	// 本文も一致するルームへの投稿は、先に出した分と重なる。重なりを除いた数で、枠が埋まったかを見る
	const shown = new Set(priority.posts.map((post) => post.id));
	const notShown = (page: SearchPostPage): SearchPostPage => ({
		...page,
		posts: page.posts.filter((post) => !shown.has(post.id)),
	});
	const priorityHasMore = priority.posts.length > POST_SEARCH_LIMIT || priority.nextCursor !== null;

	const open = POST_SEARCH_LIMIT - priority.posts.length;
	if (!roomFilter || !firstRooms || open <= 0) {
		// 枠は埋まっている。出していないルームへの投稿が1ページ目にあれば、それも続きに数える
		const roomsLeft = firstRooms && !firstRooms.error ? notShown(firstRooms) : null;
		return {
			posts: priority.posts.slice(0, POST_SEARCH_LIMIT),
			error: null,
			hasMore: priorityHasMore || Boolean(roomsLeft && (roomsLeft.posts.length > 0 || roomsLeft.nextCursor)),
		};
	}

	const rooms = await fillTimelinePage(
		async (cursor) => notShown(cursor ? await fetchPage(roomFilter, cursor) : firstRooms),
		undefined,
		{ minVisible: open },
	);
	if (rooms.error) {
		// ルームへの投稿だけ読めなかったときは、読めた分を出す。1件も無ければ「見つからない」と見せず失敗にする
		if (priority.posts.length > 0) logQueryFailure("searchRoomPosts", rooms.error);
		return {
			posts: priority.posts,
			error: priority.posts.length > 0 ? null : rooms.error,
			hasMore: priorityHasMore,
		};
	}
	return {
		posts: mergePrioritizedPosts(priority.posts, rooms.posts, POST_SEARCH_LIMIT),
		error: null,
		hasMore: priorityHasMore || rooms.posts.length > open || rooms.nextCursor !== null,
	};
}

async function searchTopPosts(
	supabase: SupabaseClient<Database>,
	query: string,
	animeIds: readonly number[],
	viewerId: string,
	filters: SearchFilters,
): Promise<Partial<SearchResults>> {
	const result = await findTopPosts(supabase, query, animeIds, viewerId, filters);
	// 読めなかったときは「見つからない」と見せない（#262）
	if (result.error) logQueryFailure("searchPosts", result.error);
	return { posts: result.posts, postsFailed: Boolean(result.error), postsHasMore: result.hasMore };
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
