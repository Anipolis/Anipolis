import { getAnimeExchangeEntries, getAnimeRankingTrending, getTrendingHashtags } from "#lib/server/queries.ts";
import { redirectToLogin } from "#lib/server/require-login.ts";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) redirectToLogin(url);

	const [exchanges, trending, animeTrending] = await Promise.all([
		getAnimeExchangeEntries(supabase, user.id, null),
		getTrendingHashtags(supabase, 10),
		getAnimeRankingTrending(supabase, 5),
	]);
	return {
		exchanges: exchanges.filter((exchange) => exchange.status !== "cancelled"),
		trending,
		animeTrending,
	};
};
