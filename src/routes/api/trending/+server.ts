import { json } from "@sveltejs/kit";
import { findAnimeRankingTrending, getTrendingHashtags } from "#lib/server/queries.ts";
import type { RequestHandler } from "./$types";

/**
 * 右の列のトレンド。画面は trending-cache.svelte.ts で数分覚えて使い回す。
 * ハッシュタグはブロック関係で人ごとに変わる（migration 211）ので、集計したユーザーの ID を添え、
 * 共有キャッシュには載せない。
 * 片方を読めなかったときは読めた方だけ返し、complete: false を付ける（画面は出すが、覚えずに次で取り直す）
 */
export const GET: RequestHandler = async ({ locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	const [trending, animeTrending] = await Promise.all([
		getTrendingHashtags(supabase, 10),
		findAnimeRankingTrending(supabase, 5),
	]);
	return json(
		{
			userId: user?.id ?? null,
			trending: trending ?? [],
			animeTrending: animeTrending ?? [],
			complete: trending !== null && animeTrending !== null,
		},
		{ headers: { "cache-control": "private, no-store" } },
	);
};
