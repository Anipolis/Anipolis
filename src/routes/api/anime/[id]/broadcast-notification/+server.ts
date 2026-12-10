import { json } from "@sveltejs/kit";
import { toggleBroadcastSubscription } from "#lib/server/actions.ts";
import { getAnime, isSubscribedToBroadcast } from "#lib/server/queries.ts";
import type { RequestHandler } from "./$types";

/**
 * 作品の放送通知（カレンダーのベルと同じ登録）。実況ルームのカバーの横のベルから使う。
 * ルームは入口が5つあるので、ページごとの form action ではなくここにまとめる
 */
export const GET: RequestHandler = async ({ params, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) return json({ message: "ログインが必要です" }, { status: 401 });
	if (!/^\d+$/.test(params.id)) return json({ message: "作品が見つかりません" }, { status: 404 });

	const subscribed = await isSubscribedToBroadcast(supabase, user.id, params.id);
	if (subscribed === null) return json({ message: "通知の設定を読み込めませんでした" }, { status: 500 });
	return json({ subscribed });
};

export const POST: RequestHandler = async ({ params, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) return json({ message: "ログインが必要です" }, { status: 401 });
	if (!/^\d+$/.test(params.id)) return json({ message: "作品が見つかりません" }, { status: 404 });

	const anime = await getAnime(supabase, params.id, user.id);
	if (!anime) return json({ message: "作品が見つかりません" }, { status: 404 });

	try {
		const result = await toggleBroadcastSubscription(supabase, user.id, params.id);
		return json({ subscribed: result.subscribed });
	} catch {
		return json({ message: "通知を切り替えられませんでした" }, { status: 500 });
	}
};
