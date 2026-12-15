import { json, type RequestHandler } from "@sveltejs/kit";
import { parsePositiveInt, removeAnimeMute, upsertAnimeMute, upsertEventMute } from "#lib/server/actions.ts";
import { getActiveAnimeMuteIds } from "#lib/server/queries.ts";

/**
 * 投稿の「…」から、その投稿のルーム（作品のルーム・イベント）をミュートする。
 * 解除と細かい期間の設定は、設定のミュートのページが受け持つ
 */
export const POST: RequestHandler = async ({ request, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) return json({ message: "ログインが必要です" }, { status: 401 });

	const form = await request.formData();
	const kind = form.get("kind");
	const id = (form.get("id") as string | null)?.trim() ?? "";

	if (kind === "event") {
		const result = await upsertEventMute(supabase, user.id, id);
		if ("status" in result) return json({ message: failureMessage(result.data) }, { status: result.status });
		return json({ ok: true, active: true });
	}

	if (kind === "anime") {
		const animeId = parsePositiveInt(id);
		const mode = form.get("mode");
		if (!animeId || (mode !== "always" && mode !== "after3")) {
			return json({ message: "入力内容を確認してください" }, { status: 400 });
		}
		// after3 は、毎週の放送日から3日間（カレンダーにあった「放送後3日間」と同じ設定）
		const result =
			mode === "always"
				? await upsertAnimeMute(supabase, user.id, String(animeId), "always", null, false, null)
				: await upsertAnimeMute(supabase, user.id, String(animeId), "period", 3, true, null);
		if ("status" in result) return json({ message: failureMessage(result.data) }, { status: result.status });
		// 毎週のミュートは、今が放送から3日以内でなければ効いていない。効いているときだけ、画面の投稿を隠してもらう
		const activeIds = mode === "always" ? null : await getActiveAnimeMuteIds(supabase, user.id);
		return json({ ok: true, active: activeIds ? activeIds.has(String(animeId)) : true });
	}

	return json({ message: "入力内容を確認してください" }, { status: 400 });
};

/** 作品詳細の「…」から、作品のルームのミュートを解除する */
export const DELETE: RequestHandler = async ({ url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) return json({ message: "ログインが必要です" }, { status: 401 });

	const animeId = parsePositiveInt(url.searchParams.get("id"));
	if (url.searchParams.get("kind") !== "anime" || !animeId) {
		return json({ message: "入力内容を確認してください" }, { status: 400 });
	}
	const result = await removeAnimeMute(supabase, user.id, String(animeId));
	if ("status" in result) return json({ message: failureMessage(result.data) }, { status: result.status });
	return json({ ok: true });
};

function failureMessage(data: unknown): string {
	return (data as { message?: string } | undefined)?.message ?? "ミュートできませんでした";
}
