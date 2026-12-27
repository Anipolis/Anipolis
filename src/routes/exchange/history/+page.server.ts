import { getAnimeExchangeHistoryPage, getAnimeRankingTrending, getTrendingHashtags } from "#lib/server/queries.ts";
import { logQueryFailure } from "#lib/server/query-failure.ts";
import { redirectToLogin } from "#lib/server/require-login.ts";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) redirectToLogin(url);

	const [history, trending, animeTrending] = await Promise.all([
		getAnimeExchangeHistoryPage(supabase, user.id),
		getTrendingHashtags(supabase, 10),
		getAnimeRankingTrending(supabase, 5),
	]);
	if (history.error) logQueryFailure("exchangeHistory", history.error);
	return {
		/** 先頭の1ページ。読めなかったときは null（「まだ流していません」と取り違えない） */
		history: history.error ? null : { items: history.items, nextCursor: history.nextCursor },
		trending,
		animeTrending,
	};
};
