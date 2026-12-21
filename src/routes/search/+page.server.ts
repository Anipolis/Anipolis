import type { SupabaseClient } from "@supabase/supabase-js";
import { fail } from "@sveltejs/kit";
import { parseSearchTab } from "#lib/search-tabs.ts";
import { deletePostAction, toggleBookmarkAction, toggleLikeAction, toggleRepostAction } from "#lib/server/actions.ts";
import {
	buildPostSearchFilter,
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
import { parseTimelineCursor, type TimelineCursor, timelineCursorFilter } from "#lib/timeline-cursor.ts";
import type { Post, RawPost } from "#lib/types.ts";
import { buildIlikeContainsPattern, normalizeAccountQuery } from "#lib/utils/search.ts";
import type { Actions, PageServerLoad } from "./$types";

const POSTS_SELECT = buildPostCardSelect();
/** 「アカウント」タブに出す数 */
const ACCOUNT_RESULT_LIMIT = 30;

type AnimeMatch = Pick<
	Database["public"]["Tables"]["anime"]["Row"],
	"id" | "title" | "cover_url" | "type" | "aired_from"
>;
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
	const viewerId = user?.id ?? null;

	// 開いているタブの一覧だけを読む（プロフィールのタブと同じ）
	const loadResults = async (): Promise<Partial<SearchResults>> => {
		if (!query) return {};
		if (tab === "anime") return searchAnimeTab(supabase, query);
		if (tab === "accounts") return searchAccounts(supabase, query, viewerId);
		// 投稿の一覧は登録した人だけに見せる
		if (!viewerId) return {};
		const animeIds = await matchedAnimeIdsForPosts(supabase, query);
		if (tab === "top") return searchTopPosts(supabase, query, animeIds, viewerId);
		return searchLatestPosts(supabase, query, animeIds, viewerId, parseTimelineCursor(url.searchParams), {
			imagesOnly: tab === "images",
		});
	};

	const [results, trendingResult, animeTrending] = await Promise.all([
		loadResults(),
		supabase.rpc("get_trending_hashtags", { limit_count: 10 }),
		getAnimeRankingTrending(supabase, 5),
	]);

	return {
		query,
		tab,
		...noResults(),
		...results,
		user,
		trending: trendingResult.data ?? [],
		animeTrending,
	};
};

/**
 * 検索語に一致する作品（既存のアニメ検索と同じ条件: 日本語題・英題・読み）を、放送時期の新しい順に。
 * 多すぎるかを見るため上限 + 1 件まで取る。
 */
async function fetchMatchingAnime(
	supabase: SupabaseClient<Database>,
	query: string,
): Promise<{ rows: AnimeMatch[]; failed: boolean }> {
	const { data, error } = await supabase
		.from("anime")
		.select("id, title, cover_url, type, aired_from")
		.or(buildTitleSearchFilter(query))
		.order("aired_from", { ascending: false, nullsFirst: false })
		.order("id", { ascending: false })
		.limit(MAX_ANIME_MATCHES + 1);
	if (error) {
		logQueryFailure("searchAnime", error);
		return { rows: [], failed: true };
	}
	return { rows: data ?? [], failed: false };
}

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

/**
 * 投稿の検索で「その作品に結びつく投稿」を拾うための作品 ID。
 * 1 文字の検索語・一致が多すぎるとき・作品を読めなかったときは空（本文一致だけで検索する）。
 */
async function matchedAnimeIdsForPosts(supabase: SupabaseClient<Database>, query: string): Promise<number[]> {
	if (!shouldMatchQuotedAnime(query)) return [];
	const { rows } = await fetchMatchingAnime(supabase, query);
	return quotedAnimeIdsForSearch(rows.map((row) => row.id));
}

type PostPage = { posts: Post[]; error: unknown | null; nextCursor: TimelineCursor | null };

/**
 * 条件に合う投稿を新しい順（作成日時, ID）に1ページ読み、見せない投稿（ミュート・ブロック・まだ見ていない話数の実況）を除く。
 * imagesOnly は画像付きの投稿だけに絞る（プロフィールの画像タブと同じく DB で絞る）。
 */
async function fetchPostPage(
	supabase: SupabaseClient<Database>,
	viewerId: string,
	filter: string,
	cursor: TimelineCursor | undefined,
	options: { imagesOnly?: boolean } = {},
): Promise<PostPage> {
	let request = supabase.from("posts").select(POSTS_SELECT).or(filter);
	if (options.imagesOnly) {
		// 空の配列は image_urls=neq.{} で外す（.neq は配列の値を {} に書き出さないので filter で渡す）
		request = request.not("image_urls", "is", null).filter("image_urls", "neq", "{}");
	}
	request = request
		.order("created_at", { ascending: false })
		.order("id", { ascending: false })
		.limit(POST_SEARCH_LIMIT);
	if (cursor) request = request.or(timelineCursorFilter(cursor, "id"));
	const { data, error } = await request;
	if (error) return { posts: [], error, nextCursor: null };
	const rows = (data ?? []) as unknown as RawPost[];
	const visible = await enrichPostsWithCounts(supabase, rows, viewerId);
	return {
		// 画像は投稿者自身のものだけを出す（enrichPostsWithCounts）。それで1枚も残らない投稿は、画像のタブに出さない
		posts: options.imagesOnly ? visible.filter((post) => post.image_urls.length > 0) : visible,
		error: null,
		// 続きの目印は、除く前の行から作る（除いた後で作ると、隠れた投稿の分を読み飛ばせない）
		nextCursor: buildTimelineNextCursor(rows, POST_SEARCH_LIMIT, (row) => ({
			createdAt: row.created_at,
			id: row.id,
		})),
	};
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
): Promise<TopPosts> {
	const fetchPage = (filter: string, cursor: TimelineCursor | undefined) =>
		fetchPostPage(supabase, viewerId, filter, cursor);

	const priorityFilter = buildPriorityPostSearchFilter(query, animeIds);
	const roomFilter = buildRoomPostSearchFilter(animeIds);
	// ルームへの投稿の1ページ目は、先に出す投稿と並べて取りにいく（待ち時間を増やさない）
	const firstRoomPage = roomFilter ? fetchPage(roomFilter, undefined) : null;
	const [priority, firstRooms] = await Promise.all([
		fillTimelinePage((cursor) => fetchPage(priorityFilter, cursor), undefined, { minVisible: POST_SEARCH_LIMIT }),
		firstRoomPage,
	]);
	if (priority.error) return { posts: [], error: priority.error, hasMore: false };

	// 本文も一致するルームへの投稿は、先に出した分と重なる。重なりを除いた数で、枠が埋まったかを見る
	const shown = new Set(priority.posts.map((post) => post.id));
	const notShown = (page: PostPage): PostPage => ({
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
): Promise<Partial<SearchResults>> {
	const result = await findTopPosts(supabase, query, animeIds, viewerId);
	// 読めなかったときは「見つからない」と見せない（#262）
	if (result.error) logQueryFailure("searchPosts", result.error);
	return { posts: result.posts, postsFailed: Boolean(result.error), postsHasMore: result.hasMore };
}

/**
 * 「最新」と「画像」の投稿。本文一致と、一致した作品に結びつく投稿（引用・ルームへの投稿）を混ぜて新しい順に。
 * 「画像」は、そのうち画像付きの投稿だけ。
 * 続きは（作成日時, ID）の目印で読む。見せない投稿を除いて少なくなったページは取り足して埋める。
 */
async function searchLatestPosts(
	supabase: SupabaseClient<Database>,
	query: string,
	animeIds: readonly number[],
	viewerId: string,
	cursor: TimelineCursor | undefined,
	options: { imagesOnly?: boolean } = {},
): Promise<Partial<SearchResults>> {
	const filter = buildPostSearchFilter(query, animeIds);
	const page = await fillTimelinePage((next) => fetchPostPage(supabase, viewerId, filter, next, options), cursor);
	if (page.error) logQueryFailure("searchPosts", page.error);
	return { posts: page.posts, postsFailed: Boolean(page.error), postsNextCursor: page.nextCursor };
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
