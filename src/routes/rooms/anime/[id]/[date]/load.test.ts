import { beforeEach, describe, expect, it, vi } from "vitest";

const queries = vi.hoisted(() => ({
	getAnime: vi.fn(),
	getBroadcastRoomOverride: vi.fn(),
	getBroadcastRoomSession: vi.fn(),
	getEpisodeRoomById: vi.fn(),
}));
vi.mock("#lib/server/queries.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("#lib/server/queries.ts")>()),
	...queries,
}));

import { load } from "./+page.server.ts";

const event = {
	params: { id: "7", date: "2026-12-10" },
	locals: { supabase: {}, safeGetSession: async () => ({ user: null }) },
} as unknown as Parameters<typeof load>[0];

async function redirectLocation(): Promise<string | null> {
	try {
		await load(event);
	} catch (thrown) {
		const redirect = thrown as { status?: number; location?: string };
		if (redirect.status === 302 && redirect.location) return redirect.location;
		throw thrown;
	}
	return null;
}

beforeEach(() => {
	queries.getAnime.mockResolvedValue({ id: "7", title: "作品", season: "2026-fall" });
	queries.getBroadcastRoomOverride.mockResolvedValue(null);
	queries.getBroadcastRoomSession.mockResolvedValue({ id: "s1", episode_room_id: "r1" });
});

describe("日付のルームのアドレス", () => {
	it("話数ルームに属する放送枠は、話数ルームのその放送枠の位置へ移す", async () => {
		queries.getEpisodeRoomById.mockResolvedValue({ kind: "episode", episode_number: 3, special_key: null });
		expect(await redirectLocation()).toBe("/rooms/anime/7/ep/3?airing=s1");
	});

	it("特番ルームに属する放送枠は、特番ルームへ移す", async () => {
		queries.getEpisodeRoomById.mockResolvedValue({ kind: "special", episode_number: null, special_key: "sp-1" });
		expect(await redirectLocation()).toBe("/rooms/anime/7/sp/sp-1");
	});
});
