import { describe, expect, it } from "vitest";
import {
	buildLiveRoomCards,
	liveRoomCountLabel,
	liveRoomMeta,
	liveRoomSoonLabel,
	visibleLiveRoomCards,
} from "#lib/live-rooms.ts";
import type { EpisodeRoom, LiveRoomCard, OpenBroadcastRoomSummary } from "#lib/types.ts";

const NOW = Date.parse("2026-12-10T15:00:00Z"); // JST 24:00
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

function session(overrides: Partial<OpenBroadcastRoomSummary> = {}): OpenBroadcastRoomSummary {
	return {
		id: "s1",
		anime_id: "7",
		room_date: "2026-12-10",
		room_kind: "episode",
		room_key: "2026-12-10",
		scheduled_at: at(-10),
		duration_minutes: 30,
		episode_room_id: "r1",
		episode_number: 3,
		anime: { id: "7", title: "作品", cover_url: null },
		...overrides,
	};
}

function room(overrides: Partial<EpisodeRoom> = {}): EpisodeRoom {
	return {
		id: "r1",
		anime_id: 7,
		kind: "episode",
		episode_number: 3,
		special_key: null,
		label: null,
		opens_at: at(-15),
		merged_into: null,
		...overrides,
	};
}

const build = (sessions: OpenBroadcastRoomSummary[], rooms: EpisodeRoom[] = [room()]) =>
	buildLiveRoomCards({
		sessions,
		rooms,
		postCounts: new Map([["r1", 12]]),
		watchingAnimeIds: new Set(["7"]),
		now: NOW,
	});

describe("buildLiveRoomCards", () => {
	it("話数の放送枠は、話数ルームのその放送枠の位置へ直接入る", () => {
		expect(build([session()])).toEqual([
			{
				id: "s1",
				anime_id: "7",
				title: "作品",
				cover_url: null,
				href: "/rooms/anime/7/ep/3?airing=s1",
				label: "第3話",
				scheduled_at: at(-10),
				ends_at: at(20),
				post_count: 12,
				in_mylist: true,
			},
		]);
	});

	it("特番の放送枠は、特番ルームへ入る（日付のアドレスを通さない）", () => {
		const [card] = build(
			[session()],
			[room({ kind: "special", episode_number: null, special_key: "sp 1", label: "前夜祭" })],
		);
		expect(card?.href).toBe("/rooms/anime/7/sp/sp%201");
		expect(card?.label).toBe("前夜祭");
	});

	it("ルームの無い古い放送枠だけ、日付のアドレスへ", () => {
		const [card] = build([session({ episode_room_id: null })], []);
		expect(card?.href).toBe("/rooms/anime/7/2026-12-10");
		expect(card?.post_count).toBeNull();
	});

	it("放送が終わった枠（放送後の感想の時間）は出さない。開場から始まるまでの枠は出す", () => {
		const ended = session({ id: "ended", episode_room_id: "r2", scheduled_at: at(-31) });
		const soon = session({ id: "soon", episode_room_id: "r3", scheduled_at: at(4) });
		expect(build([ended, soon]).map((card) => card.id)).toEqual(["soon"]);
	});

	it("尺の分からない枠は30分として扱う", () => {
		expect(build([session({ duration_minutes: null, scheduled_at: at(-29) })])).toHaveLength(1);
		expect(build([session({ duration_minutes: null, scheduled_at: at(-30) })])).toHaveLength(0);
	});

	it("同じルームに重なる放送枠は、先に始まった1つにまとめる", () => {
		const later = session({ id: "s2", scheduled_at: at(-5) });
		expect(build([later, session()]).map((card) => card.id)).toEqual(["s1"]);
	});
});

function card(overrides: Partial<LiveRoomCard>): LiveRoomCard {
	return {
		id: "a",
		anime_id: "1",
		title: "作品",
		cover_url: null,
		href: "/rooms/anime/1/ep/1",
		label: "第1話",
		scheduled_at: at(-10),
		ends_at: at(20),
		post_count: 0,
		in_mylist: false,
		...overrides,
	};
}

describe("visibleLiveRoomCards", () => {
	it("放送中 → まもなく、その中で視聴中の作品 → 投稿数の多い順に並べる", () => {
		const cards = [
			card({ id: "soon-mine", scheduled_at: at(3), ends_at: at(33), in_mylist: true }),
			card({ id: "quiet", post_count: 2 }),
			card({ id: "busy", post_count: 90 }),
			card({ id: "mine", post_count: 1, in_mylist: true }),
		];
		expect(visibleLiveRoomCards(cards, NOW).map((c) => c.id)).toEqual(["mine", "busy", "quiet", "soon-mine"]);
	});

	it("読み込んだあとに終わった放送は外す", () => {
		const cards = [card({ id: "a", ends_at: at(5) }), card({ id: "b", ends_at: at(20) })];
		expect(visibleLiveRoomCards(cards, NOW + 5 * 60_000).map((c) => c.id)).toEqual(["b"]);
	});
});

describe("カードの文言", () => {
	it("始まっていれば何も出さず、開場から始まるまでは開始時刻（JST）", () => {
		expect(liveRoomSoonLabel(card({ scheduled_at: at(0) }), NOW)).toBeNull();
		expect(liveRoomSoonLabel(card({ scheduled_at: at(5) }), NOW)).toBe("まもなく 00:05");
	});

	it("投稿数。数えられなかったときは出さない", () => {
		expect(liveRoomCountLabel({ post_count: 1234 })).toBe("1,234件の投稿");
		expect(liveRoomCountLabel({ post_count: 0 })).toBe("0件の投稿");
		expect(liveRoomCountLabel({ post_count: null })).toBeNull();
	});

	it("一覧の2行目は、話数と投稿数（始まる前は開始時刻が先頭）。分からない項目は出さない", () => {
		expect(liveRoomMeta(card({ label: "第7話", post_count: 1234, scheduled_at: at(0) }), NOW)).toBe(
			"第7話 · 1,234件の投稿",
		);
		expect(liveRoomMeta(card({ label: "第1話", post_count: 0, scheduled_at: at(5) }), NOW)).toBe(
			"まもなく 00:05 · 第1話 · 0件の投稿",
		);
		expect(liveRoomMeta(card({ label: null, post_count: null, scheduled_at: at(0) }), NOW)).toBe("");
	});
});
