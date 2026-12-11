import type { EpisodeRoom, RoomAiring } from "#lib/types.ts";

/**
 * 話数ルーム（実況ルームの話数単位化）の、クライアントからも使う判定と表示。
 * 開くかどうかの最終判断は DB（153 の ensure_episode_room と投稿トリガー）が行う。
 */

/** 話数ルームを持つ作品か（153 の ensure_episode_room と同じ条件）。映画・特番・1話だけの配信作品は持たない */
export function hasEpisodeRooms(anime: {
	type: string | null;
	room_type?: string | null;
	episode_total?: number | null;
}): boolean {
	if (anime.room_type === "global") return false;
	if (anime.type === "TV") return true;
	return (anime.type === "ONA" || anime.type === "OVA") && (anime.episode_total ?? 0) >= 2;
}

export function episodeRoomPath(animeId: number | string, episodeNumber: number, airingId?: string | null): string {
	const base = `/rooms/anime/${animeId}/ep/${episodeNumber}`;
	return airingId ? `${base}?airing=${encodeURIComponent(airingId)}` : base;
}

/** 特番ルームのアドレス */
export function specialRoomPath(animeId: number | string, specialKey: string): string {
	return `/rooms/anime/${animeId}/sp/${encodeURIComponent(specialKey)}`;
}

/** 話数の上限（URL・作品ページの一覧・156 の ensure_episode_room で揃える） */
export const MAX_EPISODE_NUMBER = 9999;

/** URL の話数（1〜MAX_EPISODE_NUMBER の正の整数だけ）。それ以外は null */
export function parseEpisodeNumberParam(value: string): number | null {
	if (!/^[1-9][0-9]{0,3}$/.test(value)) return null;
	return Number(value);
}

/** 投稿時刻が入る放送枠（投稿受付の時間帯）。重なる場合は後に始まった枠 */
export function airingAt(airings: readonly RoomAiring[], at: string | number): RoomAiring | null {
	const ms = typeof at === "number" ? at : Date.parse(at);
	let found: RoomAiring | null = null;
	for (const airing of airings) {
		const opens = Date.parse(airing.posting_opens_at);
		const closes = Date.parse(airing.posting_closes_at);
		if (ms < opens || ms > closes) continue;
		if (!found || opens > Date.parse(found.posting_opens_at)) found = airing;
	}
	return found;
}

/**
 * いま放送中（開場から放送の終わりまで）の放送枠。放送後の感想受付の時間は含めない。
 * 「放送中」の表示・開始の線へ飛ぶ操作・ポーリングの間隔に使う（投稿の分類は airingAt）
 */
export function airingOnAirAt(airings: readonly RoomAiring[], at: number): RoomAiring | null {
	let found: RoomAiring | null = null;
	for (const airing of airings) {
		if (at < Date.parse(airing.posting_opens_at) || at > Date.parse(airing.ends_at)) continue;
		if (!found || Date.parse(airing.posting_opens_at) > Date.parse(found.posting_opens_at)) found = airing;
	}
	return found;
}

const AIRING_KIND_LABEL: Record<RoomAiring["airing_kind"], string> = {
	first: "初回放送",
	rerun: "再放送",
	event: "イベント",
};

export function airingKindLabel(airing: Pick<RoomAiring, "airing_kind">): string {
	return AIRING_KIND_LABEL[airing.airing_kind] ?? "放送";
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

/** JST の「10/5(日) 23:30」。サーバーとブラウザのタイムゾーンに左右されないよう +9 時間で組み立てる */
export function formatAiringTime(iso: string): string {
	const jst = new Date(Date.parse(iso) + 9 * 60 * 60 * 1000);
	const hour = String(jst.getUTCHours()).padStart(2, "0");
	const minute = String(jst.getUTCMinutes()).padStart(2, "0");
	return `${jst.getUTCMonth() + 1}/${jst.getUTCDate()}(${WEEKDAYS[jst.getUTCDay()]}) ${hour}:${minute}`;
}

/** 放送枠の見出し（「初回放送 10/5(日) 23:30 TOKYO MX」） */
export function airingHeading(airing: RoomAiring): string {
	return [airingKindLabel(airing), formatAiringTime(airing.scheduled_at), airing.channel_name]
		.filter(Boolean)
		.join(" ");
}

/** 投稿の一覧に入れる、放送の区切り線。both は放送中に投稿が無かった枠（開始と終了を1本にまとめる） */
export interface AiringMarker {
	airing: RoomAiring;
	edge: "start" | "end" | "both";
}

/** 区切り線の文言（「初回放送 10/5(日) 23:30 TOKYO MX 開始」「初回放送 10/6(月) 00:00 終了」） */
export function airingMarkerLabel(marker: AiringMarker): string {
	if (marker.edge === "end") {
		return `${airingKindLabel(marker.airing)} ${formatAiringTime(marker.airing.ends_at)} 終了`;
	}
	const heading = airingHeading(marker.airing);
	return marker.edge === "start" ? `${heading} 開始` : heading;
}

/**
 * 古い順に並んだ投稿のどこに、放送の開始・終了の線を入れるか。
 * 返す配列の i 番目は「i 番目の投稿の前」に入れる線、最後（postTimes.length 番目）は末尾に入れる線。
 * 線は投稿ではなく時刻で置く（放送が終わった位置も分かり、投稿の無い枠も出せる）。
 * まだ始まっていない放送の線は出さない。読み込んでいない古い投稿より前の線も出さない（読み足すと出る）
 */
export function airingMarkerSlots(input: {
	airings: readonly RoomAiring[];
	/** 読み込んだ投稿の時刻（古い順） */
	postTimes: readonly number[];
	now: number;
	/** 読み込んだ分より前に投稿があるか */
	hasOlderPosts: boolean;
}): AiringMarker[][] {
	const { airings, postTimes, now, hasOlderPosts } = input;
	const slots: AiringMarker[][] = Array.from({ length: postTimes.length + 1 }, () => []);
	const firstLoaded = postTimes[0];
	const slotAt = (ms: number, inclusive: boolean): number | null => {
		if (hasOlderPosts && (firstLoaded == null || ms < firstLoaded)) return null;
		const index = postTimes.findIndex((time) => (inclusive ? time >= ms : time > ms));
		return index === -1 ? postTimes.length : index;
	};
	const sorted = [...airings].sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at));
	for (const airing of sorted) {
		const startMs = Date.parse(airing.scheduled_at);
		const endMs = Date.parse(airing.ends_at);
		if (now < startMs) continue;
		const start = slotAt(startMs, true);
		const end = now > endMs ? slotAt(endMs, false) : null;
		if (start != null && end != null && start === end) {
			slots[start]?.push({ airing, edge: "both" });
			continue;
		}
		if (start != null) slots[start]?.push({ airing, edge: "start" });
		if (end != null) slots[end]?.push({ airing, edge: "end" });
	}
	return slots;
}

/** 作品ページの話数ルーム一覧の1行 */
export interface EpisodeRoomListEntry {
	key: string;
	kind: "episode" | "special";
	episodeNumber: number | null;
	label: string;
	/** 特番のルームのページはまだ無いので null（リンクにしない） */
	href: string | null;
	/** 投稿を受け付け始める時刻。null はまだ決まっていない（未放送） */
	opensAt: string | null;
	/** 初回放送の放送日（朝4時区切りの JST の日付、YYYY-MM-DD。放送枠が無ければ null） */
	firstAiredOn: string | null;
	/** 放送中の判定に使う、放送枠の開場から放送の終わりまで */
	windows: { opens: string; closes: string }[];
}

/** room_date は放送日（朝4時区切り）。無ければ開始時刻の JST の日付を使う */
export type RoomAiringWithRoom = RoomAiring & { episode_room_id: string; room_date?: string };

/** まだルームが無いが、最初の投稿で DB（ensure_episode_room）が作る話の opens_at（過去の時刻で「開いている」扱いにする） */
export const OPENABLE_WITHOUT_ROOM = new Date(0).toISOString();

/** 話数ルームの範囲と開ける話数。計算は DB の 1 か所（186 の episode_room_bounds）で、ここでは表示に使うだけ */
export interface EpisodeRoomBounds {
	/** 通算の話数の作品のシーズンの範囲。通算でなければ null */
	season: { first: number; last: number } | null;
	/** ルームがまだ無くても開ける最後の話数 */
	openableUpTo: number;
}

/** 話数ルームの前後の話（右のカードのリンク）。開けるページが無い側は null */
export interface EpisodeRoomNeighbors {
	prev: number | null;
	next: number | null;
}

/**
 * 作品ページの一覧に並べる話数（buildEpisodeRoomList と同じ条件）。第1話から、作品の話数・実在するルームの最大話数・
 * シーズンの終わりのうち大きい方まで。統合して消えた話数と、シーズンの範囲の外でルームの無い話数は除く
 */
export function listedEpisodeNumbers(input: {
	rooms: readonly Pick<EpisodeRoom, "kind" | "episode_number" | "merged_into">[];
	episodeTotal: number | null;
	bounds?: EpisodeRoomBounds | null | undefined;
}): number[] {
	const { rooms, episodeTotal, bounds } = input;
	const season = bounds?.season ?? null;
	const liveNumbers = new Set(
		rooms
			.filter((room) => !room.merged_into && room.kind === "episode" && room.episode_number != null)
			.map((room) => room.episode_number as number),
	);
	// 統合して消えた話数（同じ話数の生きたルームが無いもの）は一覧に出さない
	const mergedNumbers = new Set(
		rooms
			.filter((room) => room.merged_into && room.kind === "episode" && room.episode_number != null)
			.map((room) => room.episode_number as number)
			.filter((n) => !liveNumbers.has(n)),
	);
	const maxRoomNumber = Math.max(0, ...liveNumbers);
	// 誤った話数のデータで一覧を際限なく作らないよう、URL で開ける話数までにする
	// 通算の話数の作品は、そのシーズンの範囲だけ並べる（範囲の外でも、実在するルームは入口を残す）
	const lastEpisode = Math.min(MAX_EPISODE_NUMBER, Math.max(episodeTotal ?? 0, maxRoomNumber, season?.last ?? 0));
	const numbers: number[] = [];
	for (let n = 1; n <= lastEpisode; n += 1) {
		if (mergedNumbers.has(n)) continue;
		if (season && (n < season.first || n > season.last) && !liveNumbers.has(n)) continue;
		numbers.push(n);
	}
	return numbers;
}

/** 一覧に並ぶ話数（listedEpisodeNumbers）のうち、その話のすぐ前とすぐ後 */
export function episodeRoomNeighbors(episodeNumber: number, listed: readonly number[]): EpisodeRoomNeighbors {
	let prev: number | null = null;
	let next: number | null = null;
	for (const n of listed) {
		if (n < episodeNumber && (prev == null || n > prev)) prev = n;
		if (n > episodeNumber && (next == null || n < next)) next = n;
	}
	return { prev, next };
}

/**
 * 作品ページに並べる話数ルームの一覧。第1話から作品の話数（無ければ作られたルームの最大話数）までと、特番。
 * ルームがまだ無い話は、開ける話（openableUpTo 以下）なら投稿できる行、それ以外は未放送の行として出す。
 * 統合済みのルームの話数は出さない（開くと統合先へ転送される）。
 */
export function buildEpisodeRoomList(input: {
	animeId: number | string;
	rooms: readonly EpisodeRoom[];
	airings: readonly RoomAiringWithRoom[];
	episodeTotal: number | null;
	bounds?: EpisodeRoomBounds | undefined;
}): EpisodeRoomListEntry[] {
	const { animeId, rooms, airings, episodeTotal, bounds } = input;
	const openableUpTo = bounds?.openableUpTo ?? 0;
	const live = rooms.filter((room) => !room.merged_into);
	const airingsByRoom = new Map<string, RoomAiringWithRoom[]>();
	for (const airing of airings) {
		const list = airingsByRoom.get(airing.episode_room_id) ?? [];
		list.push(airing);
		airingsByRoom.set(airing.episode_room_id, list);
	}

	const toEntry = (
		room: EpisodeRoom | undefined,
		base: Omit<EpisodeRoomListEntry, "opensAt" | "firstAiredOn" | "windows">,
	): EpisodeRoomListEntry => {
		const roomAirings = room ? (airingsByRoom.get(room.id) ?? []) : [];
		const first = roomAirings
			.filter((airing) => airing.airing_kind === "first")
			.sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at))[0];
		const openable = !room && base.episodeNumber != null && base.episodeNumber <= openableUpTo;
		return {
			...base,
			opensAt: room?.opens_at ?? (openable ? OPENABLE_WITHOUT_ROOM : null),
			firstAiredOn: first ? (first.room_date ?? formatAiringDate(first.scheduled_at)) : null,
			windows: roomAirings.map((airing) => ({ opens: airing.posting_opens_at, closes: airing.ends_at })),
		};
	};

	const byNumber = new Map(
		live
			.filter((room) => room.kind === "episode" && room.episode_number != null)
			.map((room) => [room.episode_number, room]),
	);

	const entries: EpisodeRoomListEntry[] = [];
	for (const n of listedEpisodeNumbers({ rooms, episodeTotal, bounds })) {
		entries.push(
			toEntry(byNumber.get(n), {
				key: `ep-${n}`,
				kind: "episode",
				episodeNumber: n,
				label: `第${n}話`,
				href: episodeRoomPath(animeId, n),
			}),
		);
	}
	const specials: EpisodeRoomListEntry[] = [];
	for (const room of live) {
		if (room.kind !== "special" || !room.special_key) continue;
		specials.push(
			toEntry(room, {
				key: `sp-${room.special_key}`,
				kind: "special",
				episodeNumber: null,
				label: room.label ?? "特番",
				href: specialRoomPath(animeId, room.special_key),
			}),
		);
	}
	// 特番は放送順に並べる。放送枠がまだ無い特番は後ろ
	specials.sort((a, b) => (a.firstAiredOn ?? "9999").localeCompare(b.firstAiredOn ?? "9999"));
	return [...entries, ...specials];
}

/**
 * 話数ルームのマスに出す短い文字（entry.key ごと）。話は番号、特番は「特」。
 * 特番が複数あると、スマホでは開くまで見分けられないので「特1」「特2」と番号を振る
 */
export function episodeRoomChipLabels(entries: readonly EpisodeRoomListEntry[]): Map<string, string> {
	const specialCount = entries.filter((entry) => entry.episodeNumber == null).length;
	const labels = new Map<string, string>();
	let specialIndex = 0;
	for (const entry of entries) {
		if (entry.episodeNumber != null) {
			labels.set(entry.key, String(entry.episodeNumber));
			continue;
		}
		specialIndex += 1;
		labels.set(entry.key, specialCount > 1 ? `特${specialIndex}` : "特");
	}
	return labels;
}

/** 行の状態。open: 投稿できる / upcoming: 開く時刻が決まっている / unaired: まだ決まっていない */
export function episodeRoomEntryState(
	entry: Pick<EpisodeRoomListEntry, "opensAt">,
	now: number,
): "open" | "upcoming" | "unaired" {
	if (!entry.opensAt) return "unaired";
	return Date.parse(entry.opensAt) <= now ? "open" : "upcoming";
}

/** 放送中（放送枠の開場から放送の終わりまで）の行か（作品ページの LIVE 表示） */
export function isEpisodeRoomEntryLive(entry: Pick<EpisodeRoomListEntry, "windows">, now: number): boolean {
	return entry.windows.some((window) => Date.parse(window.opens) <= now && now <= Date.parse(window.closes));
}

/** JST の日付（YYYY-MM-DD）。深夜0〜9時の放送が UTC で前日にならないように */
export function formatAiringDate(iso: string): string {
	return new Date(Date.parse(iso) + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
