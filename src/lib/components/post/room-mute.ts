import type { Post } from "#lib/types.ts";

/**
 * タイムラインに流れてきたルームの投稿から、そのルームをミュートする（投稿の「…」）。作品詳細の「…」からも同じ。
 * 押したらすぐ、解除するまで常にミュート（期間は選ばせない。ネタバレ防止は「まだ見ていない話数の実況を隠す」が受け持つ）。
 * ミュートが隠すのは、作品のルーム（放送枠・話数ルーム）とイベントの投稿だけ。作品を引用しただけの投稿は対象にならない
 */
export type RoomMuteTarget = { kind: "anime" | "event"; id: string; title: string };

export const ROOM_MUTED_EVENT = "anipolis:room-muted";

/** この投稿が属する、ミュートできるルーム。条件はタイムラインの絞り込み（enrichPostsWithCounts）と同じにする */
export function getRoomMuteTarget(post: Post): RoomMuteTarget | null {
	if (post.event_room) return { kind: "event", id: post.event_room.id, title: post.event_room.title };
	if ((post.broadcast_room_session_id || post.episode_room_id) && post.anime_id != null) {
		return { kind: "anime", id: post.anime_id, title: post.anime_quote?.title ?? "この作品" };
	}
	return null;
}

/** ミュートしたことを、画面に出ている投稿の行へ知らせる（同じルームの投稿をその場で隠す） */
export function announceRoomMuted(target: RoomMuteTarget) {
	window.dispatchEvent(new CustomEvent(ROOM_MUTED_EVENT, { detail: { kind: target.kind, id: target.id } }));
}

/** 知らせ（ROOM_MUTED_EVENT）が、この投稿のルームのものか */
export function isRoomMutedEventFor(event: Event, post: Post): boolean {
	const detail = (event as CustomEvent<{ kind?: string; id?: string }>).detail;
	const target = getRoomMuteTarget(post);
	return !!target && !!detail && detail.kind === target.kind && detail.id === target.id;
}

/** ルームをミュートする。できたら true */
export async function requestRoomMute(target: Pick<RoomMuteTarget, "kind" | "id">): Promise<boolean> {
	try {
		const fd = new FormData();
		fd.append("kind", target.kind);
		fd.append("id", target.id);
		const res = await fetch("/api/mutes/rooms", { method: "POST", body: fd });
		return res.ok;
	} catch {
		return false;
	}
}

/** 作品のルームのミュートを解除する。できたら true */
export async function requestRoomUnmute(animeId: string): Promise<boolean> {
	try {
		const res = await fetch(`/api/mutes/rooms?kind=anime&id=${encodeURIComponent(animeId)}`, { method: "DELETE" });
		return res.ok;
	} catch {
		return false;
	}
}
