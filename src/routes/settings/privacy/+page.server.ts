import { fail, redirect } from "@sveltejs/kit";
import { redirectToLogin } from "#lib/server/require-login.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ url, locals: { safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) redirectToLogin(url);
	// スイッチは設定の一覧（公開範囲）にあるので、このページは出さずにそこへ送る。
	// アクション（PrivacyToggles の送り先）は残す。303 なので JS 無しで送った後も GET で移る
	redirect(303, "/settings?section=visibility");
};

export const actions: Actions = {
	updatePrivacy: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });

		const form = await request.formData();
		const isPrivate = form.get("is_private") === "on";

		const { error } = await supabase.from("profiles").update({ is_private: isPrivate }).eq("id", user.id);

		if (error) return fail(500, { message: "プライバシー設定の更新に失敗しました" });

		return { privacySuccess: true };
	},

	// 鍵アカウントとは別に送る。項目の無い古いフォームが届いても、もう一方の設定を変えないように
	updateListVisibility: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });

		const form = await request.formData();
		const isListPrivate = form.get("list_private") === "on";

		const { error } = await supabase.from("profiles").update({ list_is_public: !isListPrivate }).eq("id", user.id);

		if (error) return fail(500, { message: "マイリストの公開設定の更新に失敗しました" });

		return { privacySuccess: true };
	},
};
