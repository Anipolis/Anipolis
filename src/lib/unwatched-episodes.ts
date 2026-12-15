import type { RawPost } from "#lib/types.ts";

/**
 * まだ見ていない話数の実況を隠す（222、ネタバレ防止）。
 * マイリストの話数の記録より先の話数ルームの投稿を、タイムラインから外す。
 * 「ここまで見た」話数（通算）は DB の get_unwatched_episode_limits が作品ごとに返す
 */

/** 話数ルームの投稿の、通算の話数。話数の無いルーム（特番・作品ルーム）と統合済みのルームは null */
export function episodeRoomNumber(post: Pick<RawPost, "episode_room">): number | null {
	const room = Array.isArray(post.episode_room) ? post.episode_room[0] : post.episode_room;
	if (room?.kind !== "episode" || room.merged_into) return null;
	return room.episode_number ?? null;
}

type Candidate = Pick<RawPost, "user_id" | "anime_id" | "episode_room">;

/** 隠すかどうかを確かめる必要がある作品（他の人が話数ルームに書いた投稿の作品） */
export function unwatchedEpisodeCandidateAnimeIds(posts: Candidate[], viewerId: string): number[] {
	const ids = new Set<number>();
	for (const post of posts) {
		if (post.user_id === viewerId || post.anime_id == null || episodeRoomNumber(post) == null) continue;
		const id = Number(post.anime_id);
		if (Number.isSafeInteger(id)) ids.add(id);
	}
	return [...ids];
}

/**
 * この投稿が、まだ見ていない話数の実況か。
 * limits は「作品 ID → ここまで見た通算の話数」。載っていない作品（マイリストに無い・見終わった・設定オフ）は隠さない。
 * 自分の投稿は隠さない（書いた本人は見ている）
 */
export function isUnwatchedEpisodePost(post: Candidate, limits: Map<string, number>, viewerId: string | null): boolean {
	if (limits.size === 0 || post.anime_id == null || post.user_id === viewerId) return false;
	const watchedThrough = limits.get(String(post.anime_id));
	if (watchedThrough === undefined) return false;
	const episode = episodeRoomNumber(post);
	return episode != null && episode > watchedThrough;
}
