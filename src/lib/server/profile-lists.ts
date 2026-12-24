import type { SupabaseClient } from "@supabase/supabase-js";
import type { MylistActivity } from "#lib/activity.ts";
import {
	fillTimelinePage,
	getBookmarkedPostsPage,
	getLikedPostsPage,
	getProfileImagePostsPage,
	getProfileTimelinePage,
	getUserActivityPage,
} from "#lib/server/queries.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import type { TimelineCursor } from "#lib/timeline-cursor.ts";
import type { Post } from "#lib/types.ts";

/**
 * プロフィールのタブに並ぶ一覧の1ページ。プロフィールの load（先頭のページ）と、
 * 続きを下に足す入口（/api/users/[username]/timeline）で同じものを使い、見せる相手の決め方を1か所にまとめる。
 * 最終的に見えるかどうかは RLS が決める。ここの判定は、画面の出し分けと同じ条件で読むのをやめるためのもの。
 */

/** 投稿が並ぶタブ（投稿・画像・いいね・ブックマーク） */
export type ProfilePostsTab = "posts" | "images" | "likes" | "bookmarks";

export function isProfilePostsTab(value: string | null): value is ProfilePostsTab {
	return value === "posts" || value === "images" || value === "likes" || value === "bookmarks";
}

/** 一覧の持ち主。投稿タブのリポストの行に名前とアイコンを出すので、その分も持つ */
export interface ProfileListOwner {
	id: string;
	username: string;
	display_name: string | null;
	avatar_url: string | null;
	list_is_public: boolean;
}

/** 見ている人と、持ち主との関係 */
export interface ProfileListViewer {
	/** 見ている人。ログインしていなければ null */
	id: string | null;
	isOwn: boolean;
	/** 投稿などを見せてよい相手か（本人・公開アカウント・鍵アカウントのフォロワー） */
	canViewContent: boolean;
}

export type ProfileListPage<T> = { items: T[]; error: unknown | null; nextCursor: TimelineCursor | null };

function emptyPage<T>(): ProfileListPage<T> {
	return { items: [], error: null, nextCursor: null };
}

/**
 * 投稿・画像・いいね・ブックマークのタブの1ページ。
 * 投稿の一覧は登録した人だけに見せる。いいね・ブックマークは本人だけ。見せない相手には空を返す
 */
export async function getProfilePostsPage(
	supabase: SupabaseClient<Database>,
	owner: ProfileListOwner,
	viewer: ProfileListViewer,
	tab: ProfilePostsTab,
	cursor: TimelineCursor | undefined,
): Promise<ProfileListPage<Post>> {
	if (!viewer.canViewContent || !viewer.id) return emptyPage();
	const viewerId = viewer.id;
	let page: { posts: Post[]; error: unknown | null; nextCursor: TimelineCursor | null };
	if (tab === "posts") {
		const repostContext = {
			id: owner.id,
			username: owner.username,
			display_name: owner.display_name,
			avatar_url: owner.avatar_url,
		};
		page = await fillTimelinePage(
			(next) => getProfileTimelinePage(supabase, repostContext, viewerId, { cursor: next }),
			cursor,
		);
	} else if (tab === "images") {
		page = await fillTimelinePage(
			(next) => getProfileImagePostsPage(supabase, owner.id, viewerId, { cursor: next }),
			cursor,
		);
	} else if (!viewer.isOwn) {
		return emptyPage();
	} else if (tab === "likes") {
		page = await getLikedPostsPage(supabase, owner.id, viewerId, cursor);
	} else {
		page = await getBookmarkedPostsPage(supabase, owner.id, cursor);
	}
	return { items: page.posts, error: page.error, nextCursor: page.nextCursor };
}

/** アクティビティ（181）を見せてよい相手か。マイリストのタブと同じ */
export function canViewProfileActivity(owner: ProfileListOwner, viewer: ProfileListViewer): boolean {
	return viewer.canViewContent && (viewer.isOwn || owner.list_is_public);
}

/** アクティビティのタブの1ページ。見せない相手には空を返す */
export async function getProfileActivityPage(
	supabase: SupabaseClient<Database>,
	owner: ProfileListOwner,
	viewer: ProfileListViewer,
	cursor: TimelineCursor | undefined,
): Promise<ProfileListPage<MylistActivity>> {
	if (!canViewProfileActivity(owner, viewer)) return emptyPage();
	const page = await fillTimelinePage(
		(next) => getUserActivityPage(supabase, owner.id, viewer.id, next ? { before: next } : {}),
		cursor,
	);
	return { items: page.posts, error: page.error, nextCursor: page.nextCursor };
}
