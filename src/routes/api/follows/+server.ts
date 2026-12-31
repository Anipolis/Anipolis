import { json, type RequestHandler } from "@sveltejs/kit";
import { setFollow } from "#lib/server/actions.ts";

/**
 * 人の一覧（フォロワー・検索・いいねやリポストした人・作品を登録している人）の「フォローする」ボタンから呼ぶ。
 * follow=1 でフォロー（鍵アカウントには申請）、follow=0 で解除（申請中なら申請の取り消し）。すでにその状態なら何も変えない
 */
export const POST: RequestHandler = async ({ request, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) return json({ message: "ログインが必要です" }, { status: 401 });

	const form = await request.formData();
	const targetId = (form.get("target_id") as string | null)?.trim() ?? "";
	const follow = form.get("follow");
	if (follow !== "1" && follow !== "0") return json({ message: "入力内容を確認してください" }, { status: 400 });

	const result = await setFollow(supabase, user.id, targetId, follow === "1");
	if ("status" in result) {
		const message = (result.data as { message?: string } | undefined)?.message ?? "フォローできませんでした";
		return json({ message }, { status: result.status });
	}
	return json({ followed: result.followed, requestStatus: result.requestStatus });
};
