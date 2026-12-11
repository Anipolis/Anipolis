/**
 * 作品ルームの作品に残った、話数の放送枠の片づけ。
 *
 * 1話15分以下の作品は自動で作品ルーム（room_type = 'global'）になるが、この判定は MAL に1話の長さが載ってから効く。
 * それより前に同期が作った初回放送の枠は、開場して「確定」が付くと、使われなくなった枠を消す処理の対象から外れる。
 * 同期は作品ルームの作品に新しい枠を作らないので、初回の枠1つと空の第1話ルームだけが取り残される。
 * 残った枠は、同じ日付に入れようとする作品ルームの放送枠とぶつかり、作品ルームが 404 になっていた（218 で直した）。
 *
 * 投稿の付いた枠・ルーム、手で調整した日（オーバーライド）の枠は消さない。
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "#lib/supabase/database.types.ts";

export type LeftoverSession = {
	id: string;
	anime_id: number;
	room_date: string;
	schedule_source: string | null;
	episode_room_id: string | null;
};

/**
 * 消してよい放送枠とルームを決める。
 * - 放送枠: しょぼい由来で、投稿が無く、属するルームにも投稿が無く、その日にオーバーライドが無い
 * - ルーム: 属する放送枠がすべて消え、投稿が無く、ほかのルームの統合先になっていない
 */
export function planLobbyLeftoverCleanup(input: {
	/** 作品ルームの作品に付いている、話数の放送枠すべて（しょぼい由来でないものも含む） */
	sessions: readonly LeftoverSession[];
	postedSessionIds: ReadonlySet<string>;
	postedRoomIds: ReadonlySet<string>;
	/** `${anime_id}:${YYYY-MM-DD}` */
	overrideKeys: ReadonlySet<string>;
	/** ほかのルームの統合先になっているルーム */
	mergeTargetRoomIds: ReadonlySet<string>;
}): { sessionIds: string[]; roomIds: string[] } {
	const removable = input.sessions.filter(
		(session) =>
			session.schedule_source === "syobocal" &&
			!input.postedSessionIds.has(session.id) &&
			!(session.episode_room_id && input.postedRoomIds.has(session.episode_room_id)) &&
			!input.overrideKeys.has(`${session.anime_id}:${session.room_date.slice(0, 10)}`),
	);
	const removableIds = new Set(removable.map((session) => session.id));
	const keptRoomIds = new Set(
		input.sessions.flatMap((session) =>
			session.episode_room_id && !removableIds.has(session.id) ? [session.episode_room_id] : [],
		),
	);
	const roomIds = [
		...new Set(removable.flatMap((session) => (session.episode_room_id ? [session.episode_room_id] : []))),
	].filter(
		(roomId) =>
			!keptRoomIds.has(roomId) && !input.postedRoomIds.has(roomId) && !input.mergeTargetRoomIds.has(roomId),
	);
	return { sessionIds: [...removableIds], roomIds };
}

const BATCH_SIZE = 100;

function batches<T>(items: readonly T[]): T[][] {
	const result: T[][] = [];
	for (let start = 0; start < items.length; start += BATCH_SIZE) result.push(items.slice(start, start + BATCH_SIZE));
	return result;
}

/**
 * 作品ルームの作品（lobbyAnimeIds）に残った話数の放送枠と、空になったルームを消す。
 * 途中の読み取りに失敗したら何も消さずに例外を投げる（読めなかったことを「投稿が無い」と扱わない）。
 * apply が false なら、消す対象を返すだけ
 */
export async function removeLobbyLeftoverSessions(
	supabase: SupabaseClient<Database>,
	lobbyAnimeIds: readonly number[],
	options: { apply: boolean } = { apply: true },
): Promise<{ sessionIds: string[]; roomIds: string[] }> {
	const animeIds = [...new Set(lobbyAnimeIds)];
	const sessions: LeftoverSession[] = [];
	for (const ids of batches(animeIds)) {
		// 本番の max_rows は 1000 なので、ページに分けて読む
		for (let page = 0; ; page += 1000) {
			const { data, error } = await supabase
				.from("broadcast_room_sessions")
				.select("id,anime_id,room_date,schedule_source,episode_room_id")
				.eq("room_kind", "episode")
				.in("anime_id", ids)
				.order("id")
				.range(page, page + 999);
			if (error) throw new Error(`Could not read leftover room sessions: ${error.message}`);
			sessions.push(...((data ?? []) as LeftoverSession[]));
			if (!data || data.length < 1000) break;
		}
	}
	if (sessions.length === 0) return { sessionIds: [], roomIds: [] };

	// 投稿の有無は1件ずつ数える（まとめて読むと、投稿の多い1つで行数の上限に達し、ほかの分を取りこぼす）
	const hasPosts = async (column: "broadcast_room_session_id" | "episode_room_id", id: string) => {
		const { count, error } = await supabase
			.from("posts")
			.select("id", { count: "exact", head: true })
			.eq(column, id);
		if (error || count == null) throw new Error(`Could not count posts for ${column} ${id}: ${error?.message}`);
		return count > 0;
	};
	const postedSessionIds = new Set<string>();
	for (const session of sessions) {
		if (await hasPosts("broadcast_room_session_id", session.id)) postedSessionIds.add(session.id);
	}
	const roomIds = [
		...new Set(sessions.flatMap((session) => (session.episode_room_id ? [session.episode_room_id] : []))),
	];
	const postedRoomIds = new Set<string>();
	for (const roomId of roomIds) {
		if (await hasPosts("episode_room_id", roomId)) postedRoomIds.add(roomId);
	}

	const overrideKeys = new Set<string>();
	for (const ids of batches([...new Set(sessions.map((session) => session.anime_id))])) {
		const { data, error } = await supabase
			.from("broadcast_room_overrides")
			.select("anime_id,room_date")
			.in("anime_id", ids);
		if (error) throw new Error(`Could not read room overrides: ${error.message}`);
		for (const row of data ?? []) overrideKeys.add(`${row.anime_id}:${String(row.room_date).slice(0, 10)}`);
	}
	const mergeTargetRoomIds = new Set<string>();
	for (const ids of batches(roomIds)) {
		const { data, error } = await supabase.from("episode_rooms").select("merged_into").in("merged_into", ids);
		if (error) throw new Error(`Could not read merged episode rooms: ${error.message}`);
		for (const row of data ?? []) if (row.merged_into) mergeTargetRoomIds.add(row.merged_into);
	}

	const plan = planLobbyLeftoverCleanup({
		sessions,
		postedSessionIds,
		postedRoomIds,
		overrideKeys,
		mergeTargetRoomIds,
	});
	if (!options.apply) return plan;
	for (const ids of batches(plan.sessionIds)) {
		const { error } = await supabase.from("broadcast_room_sessions").delete().in("id", ids);
		if (error) throw new Error(`Could not remove leftover room sessions: ${error.message}`);
	}
	for (const ids of batches(plan.roomIds)) {
		const { error } = await supabase.from("episode_rooms").delete().in("id", ids);
		if (error) throw new Error(`Could not remove leftover episode rooms: ${error.message}`);
	}
	return plan;
}
