import { error, json } from "@sveltejs/kit";
import { isCollectionId } from "#lib/collections.ts";
import { requireAccountCanWrite } from "#lib/server/actions.ts";
import type { RequestEvent, RequestHandler } from "./$types";

/**
 * コレクションのいいね（255）を付ける（POST）・外す（DELETE）。
 * 付けられるのは、自分に見えている、ほかの人の公開のコレクションだけ（RLS）。応答には保存後のいいね数を返す
 */
async function updateLike(event: RequestEvent, liked: boolean) {
	const {
		params,
		locals: { supabase, safeGetSession },
	} = event;
	const { user } = await safeGetSession();
	if (!user) error(401, "ログインが必要です");
	if (!isCollectionId(params.id)) error(404, "コレクションが見つかりません");
	await requireAccountCanWrite(supabase, user.id);

	if (liked) {
		const { error: insertError } = await supabase
			.from("collection_likes")
			.insert({ collection_id: params.id, user_id: user.id });
		// 23505: もう付いている（別のタブで押した等）。付いている状態を返せばよい
		if (insertError && insertError.code !== "23505") {
			// 42501: RLS で断られた = 見えない（非公開になった等）・自分のもの。23503: 消えた
			if (insertError.code === "42501" || insertError.code === "23503")
				error(404, "コレクションが見つかりません");
			console.error("collection like insert error:", insertError);
			error(500, "いいねできませんでした");
		}
	} else {
		const { error: deleteError } = await supabase
			.from("collection_likes")
			.delete()
			.eq("collection_id", params.id)
			.eq("user_id", user.id);
		if (deleteError) {
			console.error("collection like delete error:", deleteError);
			error(500, "いいねを外せませんでした");
		}
	}

	// いいねの行は付けた本人と持ち主にしか読めないので、数は関数で取る
	const { data: count, error: countError } = await supabase.rpc("get_collection_like_count", {
		p_collection_id: params.id,
	});
	if (countError) console.error("collection like count error:", countError);
	return json({ liked, likeCount: countError || count === null ? null : Number(count) });
}

export const POST: RequestHandler = (event) => updateLike(event, true);
export const DELETE: RequestHandler = (event) => updateLike(event, false);
