import { error, fail, redirect } from "@sveltejs/kit";
import { isPostShortId, isPostUuid, postPath } from "#lib/post-id.ts";
import { postImageMediaUrl } from "#lib/post-image-url.ts";
import { postMetaDescription } from "#lib/seo.ts";
import { deletePostAction, toggleBookmarkAction, toggleLikeAction, toggleRepostAction } from "#lib/server/actions.ts";
import { buildPostCardSelect } from "#lib/server/post-selects.ts";
import { enrichPostsWithCounts } from "#lib/server/queries.ts";
import type { Post, RawPost } from "#lib/types.ts";
import { getPostPermalink } from "#lib/utils/post-presentation.ts";
import type { Actions, PageServerLoad } from "./$types";

const POSTS_SELECT = buildPostCardSelect();

/**
 * 共有したときのカード（#271）。スレッドは後から読む（deferred）ので、クローラーにも見える
 * ここで投稿者の名前と説明文を決める。ネタバレ注意の投稿は本文も画像も出さない。
 */
function buildPostMeta(post: RawPost, origin: string) {
	const author = post.profiles?.display_name || post.profiles?.username || null;
	const hasCw = post.cw_anime_id !== null && post.cw_anime_id !== undefined;
	const firstImage = hasCw ? null : (post.image_urls?.[0] ?? null);
	return {
		title: author ? `${author}の投稿 - Anipolis` : "投稿 - Anipolis",
		description: postMetaDescription({
			content: post.content,
			hasCw,
			cwAnimeTitle: post.cw_anime?.title ?? null,
			animeTitle: post.anime?.title ?? null,
		}),
		// SNS のカード（OGP）は後から画像を取り直すことがあるので、期限付き URL ではなく
		// 閲覧権限を確かめて転送する固定リンクを出す（#316）
		image: firstImage ? new URL(postImageMediaUrl(firstImage), origin).href : null,
	};
}

export const load: PageServerLoad = async ({ params, url, locals: { supabase, safeGetSession } }) => {
	const isUuid = isPostUuid(params.id);
	const isShortId = isPostShortId(params.id);
	if (!isUuid && !isShortId) error(404, "投稿が見つかりません");

	const { user } = await safeGetSession();

	const { data: rawPost } = await supabase
		.from("posts")
		.select(POSTS_SELECT)
		.eq(isUuid ? "id" : ("short_id" as "id"), params.id)
		.maybeSingle();

	if (!rawPost) error(404, "投稿が見つかりません");
	const post = rawPost as unknown as RawPost;

	// 話数ルーム・特番ルームの投稿は、ルームをその投稿の位置で開く（通知・引用のカードなどから来たとき）。
	// このページは、場所を持たない普通の投稿のためのもの
	if (post.episode_room_id) {
		const [inRoom] = await enrichPostsWithCounts(supabase, [post], user?.id ?? null, {
			includeMutedRoomPosts: true,
			showMutedUserId: post.user_id,
		});
		const permalink = inRoom ? getPostPermalink(inRoom) : null;
		if (permalink && permalink !== `/posts/${params.id}` && permalink !== postPath(post)) {
			redirect(307, permalink);
		}
	}

	// 旧 UUID URL で開かれた場合は、NanoID の正規 URL へ恒久リダイレクトして canonical / OGP を統一する（#6）
	if (isUuid && post.short_id) {
		redirect(308, postPath(post));
	}

	const enrichedDataPromise = (async () => {
		// 返信は、行を開いたときに行が自分で取る（/api/posts/[id]/replies）。ここでは返信先（親）だけ取る
		const rawParentRes = post.parent_id
			? await supabase.from("posts").select(POSTS_SELECT).eq("id", post.parent_id).maybeSingle()
			: { data: null };
		const rawParent = rawParentRes.data;
		const rawAll = [post, ...(rawParent ? [rawParent] : [])] as unknown as RawPost[];
		const enriched = await enrichPostsWithCounts(supabase, rawAll, user?.id ?? null, {
			includeMutedRoomPosts: true,
			// ミュートした人の投稿でも、直接開いたときは見せる
			showMutedUserId: post.user_id,
		});
		const enrichedPost = enriched.find((item) => item.id === post.id);
		if (!enrichedPost) throw new Error("post not found after enrich");

		return {
			post: enrichedPost,
			parentPost: post.parent_id ? (enriched.find((item) => item.id === post.parent_id) ?? null) : null,
		};
	})().catch((err) => {
		console.error("[posts/id] enrich error:", err);
		return { post: null as unknown as Post, parentPost: null as Post | null };
	});

	return {
		enrichedData: enrichedDataPromise,
		currentUserId: user?.id ?? null,
		post: { content: post.content },
		meta: buildPostMeta(post, url.origin),
	};
};

export const actions: Actions = {
	// いいね・リポスト・ブックマーク・削除のフォームは、開いているページの action（?/like など）へ送られる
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
