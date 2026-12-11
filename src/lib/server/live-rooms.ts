import type { SupabaseClient } from "@supabase/supabase-js";
import { buildLiveRoomCards, liveRoomCountKey } from "#lib/live-rooms.ts";
import {
	countRoomPosts,
	getEpisodeRoomsByIds,
	getOpenBroadcastRoomSessions,
	getWatchingAnimeIds,
} from "#lib/server/queries.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import type { LiveRoomCard } from "#lib/types.ts";

/**
 * ホームに出す、いま放送中のルーム（開場の5分前〜放送の終わり）。
 * 投稿の受付は放送の30分後まで続くが（どの放送のときの投稿かの記録とミュートに使う）、ここには出さない
 */
export async function getLiveRoomCards(supabase: SupabaseClient<Database>, userId: string): Promise<LiveRoomCard[]> {
	const now = Date.now();
	const open = await getOpenBroadcastRoomSessions(supabase, { kind: "episode" });
	// 放送が終わった枠は、ここで先に落とす（数える相手を減らす）
	const sessions = open.filter(
		(session) => now < Date.parse(session.scheduled_at) + (session.duration_minutes || 30) * 60_000,
	);
	if (sessions.length === 0) return [];

	const roomIds = [...new Set(sessions.map((session) => session.episode_room_id).filter((id): id is string => !!id))];
	const countTargets = new Map(
		sessions.map((session) => [
			liveRoomCountKey(session),
			session.episode_room_id
				? ({ kind: "episode_room", id: session.episode_room_id } as const)
				: ({ kind: "broadcast", id: session.id } as const),
		]),
	);
	const [rooms, watchingAnimeIds, counts] = await Promise.all([
		getEpisodeRoomsByIds(supabase, roomIds),
		getWatchingAnimeIds(supabase, userId, [...new Set(sessions.map((session) => session.anime_id))]),
		Promise.all(
			[...countTargets].map(
				async ([key, room]) => [key, (await countRoomPosts(supabase, room))?.count ?? null] as const,
			),
		),
	]);
	return buildLiveRoomCards({ sessions, rooms, postCounts: new Map(counts), watchingAnimeIds, now });
}
