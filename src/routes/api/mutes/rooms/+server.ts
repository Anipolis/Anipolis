import { json, type RequestHandler } from "@sveltejs/kit";
import { muteAnimeRoom, parsePositiveInt, removeAnimeMute, upsertEventMute } from "#lib/server/actions.ts";

/**
 * 投稿の「…」と作品詳細の「…」から、ルーム（作品のルーム・イベント）をミュートする。
 * 押したらすぐ、解除するまで常にミュート。一覧と解除は、設定のミュート設定にもある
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
		return json({ ok: true });
	}

	if (kind === "anime") {
		const animeId = parsePositiveInt(id);
		if (!animeId) return json({ message: "入力内容を確認してください" }, { status: 400 });
		const result = await muteAnimeRoom(supabase, user.id, String(animeId));
		if ("status" in result) return json({ message: failureMessage(result.data) }, { status: result.status });
		return json({ ok: true });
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
