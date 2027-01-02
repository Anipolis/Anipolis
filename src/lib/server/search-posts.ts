import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_SEARCH_FILTERS, type SearchFilters, searchPeriodStart } from "#lib/search-tabs.ts";
import {
	buildPostSearchFilter,
	MAX_ANIME_MATCHES,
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
} from "#lib/server/queries.ts";
import { logQueryFailure } from "#lib/server/query-failure.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import { type TimelineCursor, timelineCursorFilter } from "#lib/timeline-cursor.ts";
import type { Post, RawPost } from "#lib/types.ts";
import { kanaVariants } from "#lib/utils/search.ts";

/**
 * 全体検索の、投稿を読む部分。検索の画面の load（先頭のページ）と、
 * 続きを下に足す入口（/api/search/posts）で同じものを使う。
 */

const POSTS_SELECT = buildPostCardSelect();

export type AnimeMatch = Pick<
	Database["public"]["Tables"]["anime"]["Row"],
	"id" | "title" | "cover_url" | "type" | "aired_from"
>;
/**
 * 検索語に一致する作品（既存のアニメ検索と同じ条件: 日本語題・英題・読み。ひらがなとカタカナは区別しない）を、
 * 放送時期の新しい順に。多すぎるかを見るため上限 + 1 件まで取る。
 */
export async function fetchMatchingAnime(
	supabase: SupabaseClient<Database>,
	query: string,
	options: { kana?: boolean } = {},
): Promise<{ rows: AnimeMatch[]; failed: boolean }> {
	const { data, error } = await supabase
		.from("anime")
		.select("id, title, cover_url, type, aired_from")
		.or(buildTitleSearchFilter(query, options))
		.order("aired_from", { ascending: false, nullsFirst: false })
		.order("id", { ascending: false })
		.limit(MAX_ANIME_MATCHES + 1);
	if (error) {
		logQueryFailure("searchAnime", error);
		return { rows: [], failed: true };
	}
	return { rows: data ?? [], failed: false };
}

/**
 * 投稿の検索で「その作品に結びつく投稿」を拾うための作品 ID。
 * 1 文字の検索語・一致が多すぎるとき・作品を読めなかったときは空（本文一致だけで検索する）。
 * かなの書き方ちがいも含めると多すぎるとき（「らぶ」→「ラブ」など）は、入力どおりの一致だけで数え直す。
 */
export async function matchedAnimeIdsForPosts(supabase: SupabaseClient<Database>, query: string): Promise<number[]> {
	if (!shouldMatchQuotedAnime(query)) return [];
	let { rows } = await fetchMatchingAnime(supabase, query);
	if (rows.length > MAX_ANIME_MATCHES && kanaVariants(query).length > 1) {
		({ rows } = await fetchMatchingAnime(supabase, query, { kana: false }));
	}
	return quotedAnimeIdsForSearch(rows.map((row) => row.id));
}

/** 投稿の検索に重ねる絞り込み */
export type SearchPostOptions = { imagesOnly?: boolean; filters?: SearchFilters };

export type SearchPostPage = { posts: Post[]; error: unknown | null; nextCursor: TimelineCursor | null };

/**
 * 条件に合う投稿を新しい順（作成日時, ID）に1ページ読み、見せない投稿（ミュート・ブロック・まだ見ていない話数の実況）を除く。
 * imagesOnly は画像付きの投稿だけに絞る（プロフィールの画像タブと同じく DB で絞る）。
 * filters は期間と、ネタバレ指定の投稿を出すか（出さないときは本文一致の投稿からも除く）。
 */
export async function fetchSearchPostPage(
	supabase: SupabaseClient<Database>,
	viewerId: string,
	filter: string,
	cursor: TimelineCursor | undefined,
	{ imagesOnly = false, filters = DEFAULT_SEARCH_FILTERS }: SearchPostOptions = {},
): Promise<SearchPostPage> {
	let request = supabase.from("posts").select(POSTS_SELECT).or(filter);
	if (!filters.spoilers) request = request.is("cw_anime_id", null);
	const since = searchPeriodStart(filters.period, new Date());
	if (since) request = request.gte("created_at", since);
	if (imagesOnly) {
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
		posts: imagesOnly ? visible.filter((post) => post.image_urls.length > 0) : visible,
		error: null,
		// 続きの目印は、除く前の行から作る（除いた後で作ると、隠れた投稿の分を読み飛ばせない）
		nextCursor: buildTimelineNextCursor(rows, POST_SEARCH_LIMIT, (row) => ({
			createdAt: row.created_at,
			id: row.id,
		})),
	};
}

/**
 * 「最新」と「画像」の投稿の1ページ。本文一致と、一致した作品に結びつく投稿（引用・ルームへの投稿）を混ぜて新しい順に。
 * 「画像」は、そのうち画像付きの投稿だけ。
 * 続きは（作成日時, ID）の目印で読む。見せない投稿を除いて少なくなったページは取り足して埋める。
 */
export async function getLatestSearchPostsPage(
	supabase: SupabaseClient<Database>,
	query: string,
	animeIds: readonly number[],
	viewerId: string,
	cursor: TimelineCursor | undefined,
	options: SearchPostOptions = {},
): Promise<SearchPostPage> {
	const filter = buildPostSearchFilter(query, animeIds, { includeSpoilers: options.filters?.spoilers ?? false });
	return fillTimelinePage((next) => fetchSearchPostPage(supabase, viewerId, filter, next, options), cursor);
}
