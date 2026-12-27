import { fail } from "@sveltejs/kit";
import { exchangeRemainingToday } from "#lib/exchange-limit.ts";
import { exchangeAnimeAction } from "#lib/server/actions.ts";
import {
	getAnimeExchangeEntries,
	getAnimeExchangeTodayCount,
	getAnimeRankingTrending,
	getTrendingHashtags,
} from "#lib/server/queries.ts";
import { redirectToLogin } from "#lib/server/require-login.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) redirectToLogin(url);

	const [exchanges, todayCount, trendingResult, animeTrending] = await Promise.all([
		getAnimeExchangeEntries(supabase, user.id),
		getAnimeExchangeTodayCount(supabase, user.id),
		getTrendingHashtags(supabase, 10),
		getAnimeRankingTrending(supabase, 5),
	]);

	return {
		user,
		// 届いた作品のある行だけを出す（以前の仕組みで相手が見つからなかった行は、履歴のページにだけ出す）
		exchanges: exchanges.filter((entry) => entry.received_anime),
		/** 今日あと何回トレードできるか（数えられなかったときは null） */
		remainingToday: exchangeRemainingToday(todayCount),
		trending: trendingResult,
		animeTrending,
	};
};

export const actions: Actions = {
	exchangeAnime: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { exchangeMessage: "ログインが必要です" });
		return exchangeAnimeAction(supabase, request, user.id);
	},
};
