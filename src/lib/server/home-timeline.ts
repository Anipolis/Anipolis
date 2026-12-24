import type { SupabaseClient } from "@supabase/supabase-js";
import type { MylistActivity } from "#lib/activity.ts";
import { buildPostCardSelect } from "#lib/server/post-selects.ts";
import {
	fillTimelinePage,
	getFollowingActivity,
	getFollowingTimelinePosts,
	getHomeTimelinePosts,
	type TimelineCursor,
} from "#lib/server/queries.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import type { Post } from "#lib/types.ts";

/**
 * ホームのタイムラインの1ページ分。先頭のページ（ホームの load）と、
 * 「さらに読み込む」で足す続きのページ（/api/timeline）の両方がここを通る。
 * 続きの有無（nextCursor）はミュート除外前の取得行から決める。除外後の件数で判定すると
 * ミュートで減ったページが「続きなし」になり、古い投稿へ進めなくなる（#35）。
 */

// どちらも CW を含む。CW を外したフォールバックはネタバレ本文を出してしまうので用意しない（#317）
const POSTS_SELECT_WITH_EXCHANGE = buildPostCardSelect({ exchangeShare: true });
const POSTS_SELECT_BASE = buildPostCardSelect({ exchangeShare: false });

/** 1ページで DB から取る件数（ミュート除外前） */
const PAGE_SIZE = 50;

export type HomePostsTab = "all" | "following";
export type HomeTimelinePage<T> = { items: T[]; error: unknown | null; nextCursor: TimelineCursor | null };

/** 投稿のタブ（すべて・フォロー中）の1ページ。ミュートで数件しか残らないページは、続きを取り足して埋める */
export async function getHomePostsPage(
	supabase: SupabaseClient<Database>,
	userId: string | null,
	tab: HomePostsTab,
	cursor: TimelineCursor | undefined,
): Promise<HomeTimelinePage<Post>> {
	// 1回分（除外前 50 件）を取る。交換シェアの列で失敗したら、その列なしで取り直す
	const fetchBatch = async (batchCursor: TimelineCursor | undefined) => {
		if (tab === "following" && userId) {
			let lastError: unknown = null;
			for (const select of [POSTS_SELECT_WITH_EXCHANGE, POSTS_SELECT_BASE]) {
				const result = await getFollowingTimelinePosts(supabase, userId, {
					select,
					limit: PAGE_SIZE,
					...(batchCursor ? { before: batchCursor.createdAt, beforeId: batchCursor.id } : {}),
				});
				if (!result.error) return result;
				lastError = result.error;
			}
			console.error("following timeline posts query failed for all select fallbacks");
			return { posts: [], error: lastError, nextCursor: null };
		}

		const result = await getHomeTimelinePosts(supabase, userId, {
			select: POSTS_SELECT_WITH_EXCHANGE,
			limit: PAGE_SIZE,
			...(batchCursor ? { cursor: batchCursor } : {}),
		});
		if (!result.error) return result;

		const baseFallback = await getHomeTimelinePosts(supabase, userId, {
			select: POSTS_SELECT_BASE,
			limit: PAGE_SIZE,
			...(batchCursor ? { cursor: batchCursor } : {}),
		});
		if (baseFallback.error) console.error("home posts query failed:", baseFallback.error);
		return baseFallback;
	};

	const page = await fillTimelinePage(fetchBatch, cursor);
	return { items: page.posts, error: page.error, nextCursor: page.nextCursor };
}

/** アクティビティ（181）の1ページ: フォロー中の人のマイリストの動き。ミュートで減ったページは投稿と同じく取り足す */
export async function getHomeActivityPage(
	supabase: SupabaseClient<Database>,
	userId: string,
	cursor: TimelineCursor | undefined,
): Promise<HomeTimelinePage<MylistActivity>> {
	const page = await fillTimelinePage(
		(batchCursor) => getFollowingActivity(supabase, userId, batchCursor ? { before: batchCursor } : {}),
		cursor,
	);
	return { items: page.posts, error: page.error, nextCursor: page.nextCursor };
}
