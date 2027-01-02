import { beforeEach, describe, expect, it, vi } from "vitest";

const queries = vi.hoisted(() => ({
	attachAnimeAverageScores: vi.fn(),
	countAnimeRanking: vi.fn(),
	countUserAnimeList: vi.fn(),
	enrichAnimeWithUserEntries: vi.fn(),
	getAnimeListPage: vi.fn(),
	getAnimeRankingPopularity: vi.fn(),
	getAnimeRankingTopRated: vi.fn(),
	getAnimeRankingTrending: vi.fn(),
	getUserAnimeList: vi.fn(),
	isAdminUser: vi.fn(),
}));

vi.mock("#lib/server/queries.ts", () => queries);

import type { Anime } from "#lib/types.ts";
import { loadAnimeListPage } from "./anime-list-page.ts";

const supabase = {} as Parameters<typeof loadAnimeListPage>[0];

function anime(id: string): Anime {
	return { id, title: `作品${id}` } as Anime;
}

/** 呼ばれた順に記録し、release() するまで結果を返さない問い合わせ */
function deferred<T>(value: T) {
	let release: () => void = () => {};
	const promise = new Promise<T>((resolve) => {
		release = () => resolve(value);
	});
	return { promise, release: () => release() };
}

beforeEach(() => {
	for (const mock of Object.values(queries)) mock.mockReset();
	queries.attachAnimeAverageScores.mockResolvedValue(undefined);
	queries.isAdminUser.mockResolvedValue(false);
	queries.enrichAnimeWithUserEntries.mockImplementation(async (_supabase: unknown, items: Anime[]) =>
		items.map((item) => ({ ...item, user_entry: null })),
	);
});

describe("作品一覧の読み込み", () => {
	it("ランキングの件数と中身・管理者かどうかを、互いを待たずに読み始める", async () => {
		const count = deferred(2);
		const items = deferred([anime("1"), anime("2")]);
		const admin = deferred(true);
		queries.countAnimeRanking.mockReturnValue(count.promise);
		queries.getAnimeRankingPopularity.mockReturnValue(items.promise);
		queries.isAdminUser.mockReturnValue(admin.promise);

		const pending = loadAnimeListPage(supabase, "user-a", new URLSearchParams());
		await Promise.resolve();

		expect(queries.countAnimeRanking).toHaveBeenCalledWith(supabase, "popular");
		expect(queries.getAnimeRankingPopularity).toHaveBeenCalledWith(supabase, 50, 0);
		expect(queries.isAdminUser).toHaveBeenCalledWith(supabase, "user-a");

		count.release();
		items.release();
		admin.release();
		const data = await pending;
		expect(data).toMatchObject({
			userId: "user-a",
			total: 2,
			page: 1,
			pageSize: 50,
			isAdmin: true,
			tab: "popular",
		});
		expect(data.animes.map((a) => a.id)).toEqual(["1", "2"]);
	});

	it("マイリストの状態と平均スコアを同時に読み、両方をカードに載せる", async () => {
		queries.countAnimeRanking.mockResolvedValue(1);
		queries.getAnimeRankingTrending.mockResolvedValue([anime("1")]);
		const scores = deferred(undefined);
		queries.attachAnimeAverageScores.mockImplementation((_supabase: unknown, items: Anime[]) => {
			for (const item of items) Object.assign(item, { avg_score: 8.5, score_count: 4 });
			return scores.promise;
		});
		const entry = { status: "watching", score: null, progress: 3, updated_at: "2026-12-01T00:00:00Z" };
		queries.enrichAnimeWithUserEntries.mockImplementation(async (_supabase: unknown, items: Anime[]) =>
			items.map((item) => ({ ...item, user_entry: entry })),
		);

		const pending = loadAnimeListPage(supabase, "user-a", new URLSearchParams("tab=trending&page=3"));
		await vi.waitFor(() => expect(queries.enrichAnimeWithUserEntries).toHaveBeenCalled());
		expect(queries.attachAnimeAverageScores).toHaveBeenCalled();
		scores.release();

		const data = await pending;
		expect(queries.getAnimeRankingTrending).toHaveBeenCalledWith(supabase, 50, 100);
		expect(data.animes[0]).toMatchObject({ id: "1", user_entry: entry, avg_score: 8.5, score_count: 4 });
	});

	it("ランキングが空なら通常の一覧に切り替える", async () => {
		queries.countAnimeRanking.mockResolvedValue(0);
		queries.getAnimeRankingPopularity.mockResolvedValue([]);
		queries.getAnimeListPage.mockResolvedValue({ items: [anime("9")], total: 1 });

		const data = await loadAnimeListPage(supabase, null, new URLSearchParams());

		expect(queries.getAnimeListPage).toHaveBeenCalledWith(supabase, { page: 1, pageSize: 50, userId: null });
		expect(queries.enrichAnimeWithUserEntries).not.toHaveBeenCalled();
		expect(queries.isAdminUser).not.toHaveBeenCalled();
		expect(data).toMatchObject({ userId: null, total: 1, isAdmin: false });
	});

	it("マイリストのタブは中身と件数を同時に読む", async () => {
		const items = deferred([anime("5")]);
		queries.getUserAnimeList.mockReturnValue(items.promise);
		queries.countUserAnimeList.mockResolvedValue(51);

		const pending = loadAnimeListPage(supabase, "user-a", new URLSearchParams("tab=mylist&page=2"));
		await Promise.resolve();
		expect(queries.countUserAnimeList).toHaveBeenCalledWith(supabase, "user-a");
		items.release();

		const data = await pending;
		expect(queries.getUserAnimeList).toHaveBeenCalledWith(supabase, "user-a", undefined, { limit: 50, offset: 50 });
		expect(data).toMatchObject({ total: 51, page: 2, tab: "mylist" });
	});

	it("未ログインのマイリストのタブは何も読まない", async () => {
		const data = await loadAnimeListPage(supabase, null, new URLSearchParams("tab=mylist"));

		expect(queries.getUserAnimeList).not.toHaveBeenCalled();
		expect(data).toMatchObject({ animes: [], total: 0 });
	});
});
