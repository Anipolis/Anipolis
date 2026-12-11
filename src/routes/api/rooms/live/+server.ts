import { json } from "@sveltejs/kit";
import { getLiveRoomCards } from "#lib/server/live-rooms.ts";
import type { RequestHandler } from "./$types";

/** いま放送中のルーム（スマホのヘッダーの入口と、その一覧）。ホームは load で同じものを読む */
export const GET: RequestHandler = async ({ locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) return json([], { status: 401 });
	return json(await getLiveRoomCards(supabase, user.id));
};
