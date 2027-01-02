import type { SupabaseClient } from "@supabase/supabase-js";
import { type AnimeListFilters, buildAnimeListOptions, parseAnimeListFilters } from "#lib/server/anime-list-filters.ts";
import {
	type AnimeListPageResult,
	attachAnimeAverageScores,
	countAnimeRanking,
	countUserAnimeList,
	enrichAnimeWithUserEntries,
	getAnimeListPage,
	getAnimeRankingPopularity,
	getAnimeRankingTopRated,
	getAnimeRankingTrending,
	getUserAnimeList,
	isAdminUser,
} from "#lib/server/queries.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import type { Anime, AnimeListItem } from "#lib/types.ts";
import { dateKeyWeekday, jstBroadcastDateKey } from "#lib/utils/jst.ts";

/** 作品一覧（/anime）の 1 ページ分。/api/anime/list が返し、ページの load がそのまま渡す */
export type AnimeListPageData = Omit<AnimeListFilters, "hasSearchFilters"> & {
	/** この一覧を読んだときのログイン中ユーザー（未ログインは null）。画面のキャッシュはこの人にだけ使う */
	userId: string | null;
	animes: AnimeListItem[];
	total: number;
	page: number;
	pageSize: number;
	isAdmin: boolean;
};

const PAGE_SIZE = 50;

/** needsUserEntries: ランキングのビューから読んだ作品で、見ている人のマイリストの状態がまだ入っていない */
type ListResult = AnimeListPageResult & { needsUserEntries?: boolean };

/** Anime 全フィールドを HTML に埋め込まず、カード描画に必要なフィールドだけへ射影する。 */
function toAnimeListItem(a: Anime): AnimeListItem {
	return {
		id: a.id,
		title: a.title,
		title_en: a.title_en,
		cover_url: a.cover_url,
		season: a.season,
		episode_count: a.episode_count,
		type: a.type,
		broadcast_day: a.broadcast_day,
		computed_broadcast_status: a.computed_broadcast_status,
		user_entry: a.user_entry ?? null,
		// スコアを取れなかった作品は入れない（カードは「評価なし」ではなく空欄にする）
		...(a.score_count != null ? { avg_score: a.avg_score ?? null, score_count: a.score_count } : {}),
	};
}

/**
 * 作品一覧の 1 ページ分を読む。互いの結果を待たなくてよい問い合わせ（管理者か・件数と中身・マイリストの状態と
 * 平均スコア）は同時に投げる
 */
export async function loadAnimeListPage(
	supabase: SupabaseClient<Database>,
	userId: string | null,
	searchParams: URLSearchParams,
): Promise<AnimeListPageData> {
	const parsed = parseAnimeListFilters(searchParams);
	const { hasSearchFilters, ...filters } = parsed;
	const { tab } = filters;

	// ── ページネーション ─────────────────────────────────────────
	// 従来は最大1000件を毎回SSRペイロードに載せていた（P1）。1ページ分だけ返す。
	const pageParam = Number(searchParams.get("page") ?? "1");
	const page = Number.isFinite(pageParam) && pageParam >= 1 ? Math.floor(pageParam) : 1;
	const offset = (page - 1) * PAGE_SIZE;
	// 放送中タブは本日（JST・午前4時境界）放送の作品を先頭に、その中と残りをそれぞれ新しいシーズン順に並べる。カードの「本日放送」バッジと同じ基準
	const prioritizeBroadcastDay = tab === "airing" ? dateKeyWeekday(jstBroadcastDateKey(new Date())) : null;

	/** ランキングビュー系タブ：件数0なら通常一覧にフォールバック（既存挙動を維持） */
	const rankingTab = async (
		kind: "popular" | "trending" | "top_rated",
		fetchPage: (limit: number, off: number) => Promise<Anime[]>,
	): Promise<ListResult> => {
		// 件数が 0 のときは中身を捨てるだけなので、件数を待たずに中身も読む
		const [total, items] = await Promise.all([countAnimeRanking(supabase, kind), fetchPage(PAGE_SIZE, offset)]);
		if (total === 0) return getAnimeListPage(supabase, { page, pageSize: PAGE_SIZE, userId });
		// ランキングのビューは見ている人のマイリストを含まない。カードのボタンに状態を出すため足す
		return { items, total, needsUserEntries: true };
	};

	const readList = async (): Promise<ListResult> => {
		if (hasSearchFilters) {
			return tab === "mylist" && !userId
				? { items: [], total: 0 }
				: getAnimeListPage(supabase, {
						...buildAnimeListOptions(parsed, userId),
						prioritizeBroadcastDay,
						page,
						pageSize: PAGE_SIZE,
					});
		}
		switch (tab) {
			case "mylist": {
				if (!userId) return { items: [], total: 0 };
				const [items, total] = await Promise.all([
					getUserAnimeList(supabase, userId, undefined, { limit: PAGE_SIZE, offset }),
					countUserAnimeList(supabase, userId),
				]);
				return { items, total };
			}
			case "trending":
				return rankingTab("trending", (limit, off) => getAnimeRankingTrending(supabase, limit, off));
			case "top_rated":
				return rankingTab("top_rated", (limit, off) => getAnimeRankingTopRated(supabase, limit, off));
			case "airing":
				return getAnimeListPage(supabase, {
					broadcastStatus: "airing",
					newestSeasonFirst: true,
					prioritizeBroadcastDay,
					userId,
					page,
					pageSize: PAGE_SIZE,
				});
			case "upcoming":
				return getAnimeListPage(supabase, { broadcastStatus: "upcoming", userId, page, pageSize: PAGE_SIZE });
			case "all":
				// 登録順は取り込みの順でしかないので、新しいシーズンから並べる（同じシーズン内は新着順）
				return getAnimeListPage(supabase, { newestSeasonFirst: true, userId, page, pageSize: PAGE_SIZE });
			case "register":
				return { items: [], total: 0 };
			default:
				return rankingTab("popular", (limit, off) => getAnimeRankingPopularity(supabase, limit, off));
		}
	};

	const readItems = async (): Promise<{ items: Anime[]; total: number }> => {
		const { items, total, needsUserEntries } = await readList();
		const [withEntries] = await Promise.all([
			userId && needsUserEntries && items.length ? enrichAnimeWithUserEntries(supabase, items, userId) : items,
			attachAnimeAverageScores(supabase, items),
		]);
		// マイリストの状態を足すときは作品を写し直すので、平均スコアは元の作品（attachAnimeAverageScores が書き込む）から取る
		const merged = withEntries.map((anime, index) => {
			const source = items[index];
			if (!source || anime === source || source.score_count == null) return anime;
			return { ...anime, avg_score: source.avg_score ?? null, score_count: source.score_count };
		});
		return { items: merged, total };
	};

	const [{ items, total }, isAdmin] = await Promise.all([
		readItems(),
		userId ? isAdminUser(supabase, userId) : false,
	]);

	return {
		...filters,
		userId,
		animes: items.map(toAnimeListItem),
		total,
		page,
		pageSize: PAGE_SIZE,
		isAdmin,
	};
}
