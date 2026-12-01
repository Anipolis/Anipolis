import { error } from "@sveltejs/kit";
import { findMylistImportSource } from "#lib/mylist-import-sources.ts";
import { redirectToLogin } from "#lib/server/require-login.ts";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ params, url, locals: { safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) redirectToLogin(url);
	const source = findMylistImportSource(params.source);
	if (!source) error(404, "ページが見つかりません");
	return { source };
};
