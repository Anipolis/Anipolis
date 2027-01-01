import { fail } from "@sveltejs/kit";
import { ensurePersonalInvite, personalInviteFailureMessage, resetPersonalInviteAction } from "#lib/server/invites.ts";
import { getMyInviteCount } from "#lib/server/queries.ts";
import { redirectToLogin } from "#lib/server/require-login.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) redirectToLogin(url);

	// 招待リンクは1人1本。開いたときにまだ無ければ作る（「発行」の操作は置かない）
	const [result, joinedCount] = await Promise.all([
		ensurePersonalInvite(supabase),
		getMyInviteCount(supabase, user.id),
	]);
	const invite = result.ok
		? { ok: true as const, code: result.code, full: result.full }
		: { ok: false as const, message: personalInviteFailureMessage(result.reason) };
	return { invite, joinedCount };
};

export const actions: Actions = {
	reset: async ({ locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { inviteMessage: "ログインが必要です" });

		return resetPersonalInviteAction(supabase, user.id);
	},
};
