import { describe, expect, it } from "vitest";
import { episodeRoomNumber, isUnwatchedEpisodePost, unwatchedEpisodeCandidateAnimeIds } from "./unwatched-episodes.ts";

const room = (episode_number: number | null, kind = "episode", merged_into: string | null = null) => ({
	kind,
	episode_number,
	special_key: null,
	label: null,
	merged_into,
});
const post = (user_id: string, anime_id: number | null, episode_room: ReturnType<typeof room> | null) => ({
	user_id,
	anime_id,
	episode_room,
});

describe("まだ見ていない話数の実況（222）", () => {
	it("話数ルームの話数だけを話数として読む（特番・統合済みのルームは話数なし）", () => {
		expect(episodeRoomNumber(post("a", 1, room(8)))).toBe(8);
		expect(episodeRoomNumber({ episode_room: [room(3)] })).toBe(3);
		expect(episodeRoomNumber(post("a", 1, room(null, "special")))).toBeNull();
		expect(episodeRoomNumber(post("a", 1, room(8, "episode", "other-room")))).toBeNull();
		expect(episodeRoomNumber(post("a", 1, null))).toBeNull();
	});

	it("記録より先の話数だけを隠し、記録した話数までは出す", () => {
		const limits = new Map([["42", 5]]);
		expect(isUnwatchedEpisodePost(post("other", 42, room(6)), limits, "me")).toBe(true);
		expect(isUnwatchedEpisodePost(post("other", 42, room(5)), limits, "me")).toBe(false);
		expect(isUnwatchedEpisodePost(post("other", 42, room(1)), limits, "me")).toBe(false);
	});

	it("自分の投稿・対象でない作品・話数の無いルームは隠さない", () => {
		const limits = new Map([["42", 0]]);
		expect(isUnwatchedEpisodePost(post("me", 42, room(3)), limits, "me")).toBe(false);
		expect(isUnwatchedEpisodePost(post("other", 7, room(3)), limits, "me")).toBe(false);
		expect(isUnwatchedEpisodePost(post("other", 42, room(null, "special")), limits, "me")).toBe(false);
		expect(isUnwatchedEpisodePost(post("other", 42, null), limits, "me")).toBe(false);
		expect(isUnwatchedEpisodePost(post("other", 42, room(3)), new Map(), "me")).toBe(false);
	});

	it("確かめる作品は、他の人が話数ルームに書いた投稿の作品だけ（重複なし）", () => {
		const ids = unwatchedEpisodeCandidateAnimeIds(
			[
				post("other", 42, room(3)),
				post("other", 42, room(4)),
				post("me", 7, room(1)),
				post("other", 9, room(null, "special")),
				post("other", null, room(2)),
				post("other", 11, null),
			],
			"me",
		);
		expect(ids).toEqual([42]);
	});
});
