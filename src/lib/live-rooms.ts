import { episodeRoomPath, specialRoomPath } from "#lib/episode-room.ts";
import type { EpisodeRoom, LiveRoomCard, OpenBroadcastRoomSummary } from "#lib/types.ts";

/** 放送の長さが分からない放送枠の既定（アニメは30分枠） */
const DEFAULT_DURATION_MINUTES = 30;

/** ホームの右の列に積む件数の上限。これより多い分は「ほか○件を見る」から一覧で開く */
export const LIVE_ROOM_STACK_LIMIT = 3;

/** 放送の終わり（scheduled_at + 尺） */
export function airingEndsAt(scheduledAt: string, durationMinutes: number | null | undefined): string {
	const minutes = durationMinutes && durationMinutes > 0 ? durationMinutes : DEFAULT_DURATION_MINUTES;
	return new Date(Date.parse(scheduledAt) + minutes * 60_000).toISOString();
}

/**
 * 受付中の放送枠から、ホームに出すカードを組み立てる。
 * - 放送が終わった枠（放送後の感想の時間）は出さない
 * - 同じルームに重なる放送枠（別の局の同時放送など）は、先に始まった1つにまとめる
 * - 行き先は話数ルーム・特番ルームへ直接。ルームの無い古い枠だけ、日付のアドレスへ
 */
export function buildLiveRoomCards(input: {
	sessions: readonly OpenBroadcastRoomSummary[];
	rooms: readonly EpisodeRoom[];
	/** キーは話数ルームの ID（ルームの無い枠は放送枠の ID） */
	postCounts: ReadonlyMap<string, number | null>;
	watchingAnimeIds: ReadonlySet<string>;
	now: number;
}): LiveRoomCard[] {
	const roomById = new Map(input.rooms.map((room) => [room.id, room]));
	const seen = new Set<string>();
	const cards: LiveRoomCard[] = [];
	const ordered = [...input.sessions].sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
	for (const session of ordered) {
		if (!session.anime) continue;
		const endsAt = airingEndsAt(session.scheduled_at, session.duration_minutes);
		if (input.now >= Date.parse(endsAt)) continue;
		const countKey = liveRoomCountKey(session);
		if (seen.has(countKey)) continue;
		seen.add(countKey);

		const room = session.episode_room_id ? roomById.get(session.episode_room_id) : undefined;
		let href = `/rooms/anime/${session.anime_id}/${session.room_date}`;
		let label = session.episode_number != null ? `第${session.episode_number}話` : null;
		if (room?.kind === "episode" && room.episode_number != null) {
			href = episodeRoomPath(session.anime_id, room.episode_number, session.id);
			label = `第${room.episode_number}話`;
		} else if (room?.kind === "special" && room.special_key) {
			href = specialRoomPath(session.anime_id, room.special_key);
			label = room.label ?? "特番";
		}
		cards.push({
			id: session.id,
			anime_id: session.anime_id,
			title: session.anime.title,
			cover_url: session.anime.cover_url,
			href,
			label,
			scheduled_at: session.scheduled_at,
			ends_at: endsAt,
			post_count: input.postCounts.get(countKey) ?? null,
			in_mylist: input.watchingAnimeIds.has(session.anime_id),
		});
	}
	return cards;
}

/** 投稿数を数える単位。ルームがあればルーム、無ければ放送枠 */
export function liveRoomCountKey(session: Pick<OpenBroadcastRoomSummary, "id" | "episode_room_id">): string {
	return session.episode_room_id ?? session.id;
}

/** いま放送中か（始まっていれば true。開場してから始まるまでの5分は「まもなく」） */
export function isLiveRoomOnAir(card: Pick<LiveRoomCard, "scheduled_at">, now: number): boolean {
	return now >= Date.parse(card.scheduled_at);
}

/**
 * 画面に出す並び。読み込んだあとに終わった放送は外す（開いたままのホームに、終わったルームを残さない）。
 * 放送中 → まもなく、の中で、自分が視聴中の作品 → 投稿数の多い順 → 始まった順
 */
export function visibleLiveRoomCards(cards: readonly LiveRoomCard[], now: number): LiveRoomCard[] {
	return cards
		.filter((card) => now < Date.parse(card.ends_at))
		.sort((a, b) => {
			const onAir = Number(isLiveRoomOnAir(b, now)) - Number(isLiveRoomOnAir(a, now));
			if (onAir !== 0) return onAir;
			const mine = Number(b.in_mylist) - Number(a.in_mylist);
			if (mine !== 0) return mine;
			const count = (b.post_count ?? 0) - (a.post_count ?? 0);
			if (count !== 0) return count;
			return a.scheduled_at.localeCompare(b.scheduled_at) || a.id.localeCompare(b.id);
		});
}

const JST_TIME = new Intl.DateTimeFormat("ja-JP", {
	timeZone: "Asia/Tokyo",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

/**
 * 開場してから始まるまでの5分だけ出す「まもなく 23:30」。始まっていれば何も出さない
 * （ここに並ぶのは放送中のルームなので、「放送中」とは書かない）
 */
export function liveRoomSoonLabel(card: Pick<LiveRoomCard, "scheduled_at">, now: number): string | null {
	return isLiveRoomOnAir(card, now) ? null : `まもなく ${JST_TIME.format(new Date(card.scheduled_at))}`;
}

/** 投稿数の「128件の投稿」（ルームの見出しと同じ言い方）。数えられなかったときは出さない */
export function liveRoomCountLabel(card: Pick<LiveRoomCard, "post_count">): string | null {
	return card.post_count != null ? `${card.post_count.toLocaleString("ja-JP")}件の投稿` : null;
}

/** 一覧（「ほか○件を見る」）の2行目。「まもなく 23:30 · 第7話 · 128件の投稿」。分からない項目は出さない */
export function liveRoomMeta(card: Pick<LiveRoomCard, "label" | "post_count" | "scheduled_at">, now: number): string {
	return [liveRoomSoonLabel(card, now), card.label, liveRoomCountLabel(card)]
		.filter((part): part is string => !!part)
		.join(" · ");
}
