import { fail, redirect } from "@sveltejs/kit";
import { createInviteAction, revokeInviteAction } from "#lib/server/actions.ts";
import { getInvitesWithCreators, isAdminUser } from "#lib/server/queries.ts";
import { redirectToLogin } from "#lib/server/require-login.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) redirectToLogin(url);

	const isAdmin = await isAdminUser(supabase, user.id);
	if (!isAdmin) redirect(302, "/");

	const invites = await getInvitesWithCreators(supabase);
	return { invites };
};

export const actions: Actions = {
	// 回数と期限を決めた招待コード（イベント用など）。利用者の招待は1人1本のリンクで、設定の「招待」にある
	create: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { inviteMessage: "ログインが必要です" });

		const isAdmin = await isAdminUser(supabase, user.id);
		if (!isAdmin) return fail(403, { inviteMessage: "管理者権限が必要です" });

		return createInviteAction(request, supabase, user.id);
	},

	revoke: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { inviteMessage: "ログインが必要です" });

		const isAdmin = await isAdminUser(supabase, user.id);
		if (!isAdmin) return fail(403, { inviteMessage: "管理者権限が必要です" });

		return revokeInviteAction(request, supabase, user.id);
	},
};
