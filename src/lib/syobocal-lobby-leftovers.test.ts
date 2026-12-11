import { describe, expect, it } from "vitest";
import { type LeftoverSession, planLobbyLeftoverCleanup } from "#lib/syobocal-lobby-leftovers.ts";

function session(overrides: Partial<LeftoverSession> = {}): LeftoverSession {
	return {
		id: "s1",
		anime_id: 7,
		room_date: "2026-10-02",
		schedule_source: "syobocal",
		episode_room_id: "r1",
		...overrides,
	};
}

const plan = (sessions: LeftoverSession[], overrides: Partial<Parameters<typeof planLobbyLeftoverCleanup>[0]> = {}) =>
	planLobbyLeftoverCleanup({
		sessions,
		postedSessionIds: new Set(),
		postedRoomIds: new Set(),
		overrideKeys: new Set(),
		mergeTargetRoomIds: new Set(),
		...overrides,
	});

describe("planLobbyLeftoverCleanup", () => {
	it("投稿のない初回放送の枠と、空になった第1話ルームを消す", () => {
		expect(plan([session()])).toEqual({ sessionIds: ["s1"], roomIds: ["r1"] });
	});

	it("投稿の付いた枠は残す", () => {
		expect(plan([session()], { postedSessionIds: new Set(["s1"]) })).toEqual({ sessionIds: [], roomIds: [] });
	});

	it("ルームに投稿があれば、枠もルームも残す（放送の時間外に書かれた投稿）", () => {
		expect(plan([session()], { postedRoomIds: new Set(["r1"]) })).toEqual({ sessionIds: [], roomIds: [] });
	});

	it("手で調整した日（オーバーライド）の枠は残す", () => {
		expect(plan([session()], { overrideKeys: new Set(["7:2026-10-02"]) })).toEqual({ sessionIds: [], roomIds: [] });
	});

	it("しょぼい由来でない枠は消さず、その枠が属するルームも残す", () => {
		const manual = session({ id: "s2", room_date: "2026-10-09", schedule_source: null });
		expect(plan([session(), manual])).toEqual({ sessionIds: ["s1"], roomIds: [] });
	});

	it("ほかのルームの統合先になっているルームは残す", () => {
		expect(plan([session()], { mergeTargetRoomIds: new Set(["r1"]) })).toEqual({ sessionIds: ["s1"], roomIds: [] });
	});

	it("ルームの無い枠は、枠だけ消す", () => {
		expect(plan([session({ episode_room_id: null })])).toEqual({ sessionIds: ["s1"], roomIds: [] });
	});
});
