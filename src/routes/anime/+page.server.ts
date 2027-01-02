import { fail } from "@sveltejs/kit";
import { registerAnimeAction } from "#lib/server/anime-admin.ts";
import { isAdminUser } from "#lib/server/queries.ts";
import type { Actions } from "./$types";

// 一覧の読み込みは +page.ts（/api/anime/list を呼び、画面で結果を覚えて使い回す）。ここはフォームの送信だけ受ける

export const actions: Actions = {
	upsertWatchlist: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		const { upsertUserAnimeEntry } = await import("#lib/server/actions.ts");
		return upsertUserAnimeEntry(supabase, request, user.id);
	},

	removeWatchlist: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		const { removeUserAnimeEntry } = await import("#lib/server/actions.ts");
		return removeUserAnimeEntry(supabase, request, user.id);
	},

	registerAnime: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		if (!(await isAdminUser(supabase, user.id))) return fail(403, { message: "管理者権限が必要です" });
		return registerAnimeAction(supabase, request);
	},
};
