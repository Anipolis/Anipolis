import { fail } from "@sveltejs/kit";
import {
	parsePositiveInt,
	removeAnimeMuteAction,
	removeEventMuteAction,
	setHideUnwatchedEpisodesAction,
	unmuteUserAction,
	updateAnimeMuteAction,
} from "#lib/server/actions.ts";
import {
	getAnimeMuteCandidate,
	getAnimeMutes,
	getEventMutes,
	getHideUnwatchedEpisodes,
	getMutedProfiles,
	getMutedWordRows,
} from "#lib/server/queries.ts";
import { redirectToLogin } from "#lib/server/require-login.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) redirectToLogin(url);

	const [mutedWords, mutes, eventMutes, mutedUsers, hideUnwatchedEpisodes] = await Promise.all([
		getMutedWordRows(supabase, user.id),
		getAnimeMutes(supabase, user.id),
		getEventMutes(supabase, user.id),
		getMutedProfiles(supabase, user.id),
		getHideUnwatchedEpisodes(supabase, user.id),
	]);

	const parsedAnimeId = parsePositiveInt(url.searchParams.get("anime_id"));
	const stagedAnimeId = parsedAnimeId !== null ? String(parsedAnimeId) : null;
	let virtualAnime: { id: string; title: string; cover_url: string | null } | null = null;
	if (stagedAnimeId && !mutes.find((m) => m.anime_id === stagedAnimeId)) {
		virtualAnime = await getAnimeMuteCandidate(supabase, Number(stagedAnimeId));
	}

	return { mutedWords, mutes, eventMutes, mutedUsers, hideUnwatchedEpisodes, virtualAnime, stagedAnimeId };
};

export const actions: Actions = {
	unmuteUser: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return unmuteUserAction(request, supabase, user.id);
	},

	addMute: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });

		const form = await request.formData();
		const word = (form.get("word") as string | null)?.trim().toLocaleLowerCase() ?? "";

		if (!word) return fail(400, { field: "word", message: "ミュートするワードを入力してください" });
		if (word.length > 80)
			return fail(400, { field: "word", message: "ミュートワードは80文字以内で入力してください" });

		const { error } = await supabase.from("muted_words").insert({ user_id: user.id, word });

		if (error) {
			if (error.code === "23505") {
				return fail(400, { field: "word", message: "このワードはすでにミュートされています" });
			}
			return fail(500, { message: "ミュートワードの追加に失敗しました" });
		}

		return { muteSuccess: true };
	},

	removeMute: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });

		const form = await request.formData();
		const id = (form.get("id") as string | null)?.trim() ?? "";
		if (!id) return fail(400, { message: "削除するミュートワードが見つかりません" });

		const { error } = await supabase.from("muted_words").delete().eq("id", id).eq("user_id", user.id);

		if (error) return fail(500, { message: "ミュートワードの削除に失敗しました" });

		return { muteSuccess: true };
	},

	updateAnimeMute: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return updateAnimeMuteAction(request, supabase, user.id);
	},

	removeAnimeMute: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return removeAnimeMuteAction(request, supabase, user.id);
	},

	setHideUnwatchedEpisodes: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return setHideUnwatchedEpisodesAction(request, supabase, user.id);
	},

	removeEventMute: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return removeEventMuteAction(request, supabase, user.id);
	},
};
