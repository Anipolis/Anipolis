import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { TransferEntry } from "#lib/mylist-transfer.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import { matchMylistEntries, previewMylistImport } from "./queries";

const ANIME = [
	{ id: 10, mal_id: 1, episode_count: 26 },
	{ id: 20, mal_id: 2, episode_count: null },
	// 同じ MAL の ID の作品が後から登録されていても、先の作品を使う
	{ id: 30, mal_id: 1, episode_count: 12 },
];

/**
 * anime は mal_id、user_anime_list は anime_id の in() で絞って返す偽の Supabase。
 * 呼ぶ順に合わせ、anime は order()、user_anime_list は in() で結果を返す
 */
function fakeSupabase(listed: number[]) {
	return {
		from: vi.fn((table: string) => {
			let rows: unknown[] = [];
			const builder = {
				select: () => builder,
				eq: () => builder,
				order: () => Promise.resolve({ data: rows, error: null }),
				in: (_column: string, values: number[]) => {
					if (table === "anime") {
						rows = ANIME.filter((row) => values.includes(row.mal_id));
						return builder;
					}
					const listedRows = listed.filter((id) => values.includes(id)).map((anime_id) => ({ anime_id }));
					return Promise.resolve({ data: listedRows, error: null });
				},
			};
			return builder;
		}),
	} as unknown as SupabaseClient<Database>;
}

function entry(malId: number, progress = 0): TransferEntry {
	return {
		malId,
		title: `作品${malId}`,
		status: "watching",
		score: null,
		progress,
		startedOn: null,
		finishedOn: null,
		rewatchCount: null,
	};
}

describe("matchMylistEntries", () => {
	it("MAL の ID で作品に当て、話数は作品の話数で丸める", async () => {
		const matched = await matchMylistEntries(fakeSupabase([]), [entry(1, 40), entry(2, 5), entry(3)]);
		expect(matched?.rows.map((row) => [row.anime_id, row.progress])).toEqual([
			[10, 26],
			[20, 5],
		]);
		expect(matched?.unmatched).toEqual([{ malId: 3, title: "作品3" }]);
	});
});

describe("previewMylistImport", () => {
	it("新しく入る作品・登録済みの作品・Anipolis に無い作品を数える", async () => {
		const preview = await previewMylistImport(fakeSupabase([20]), "me", [entry(1), entry(2), entry(3)]);
		expect(preview).toEqual({
			newCount: 1,
			existingCount: 1,
			unmatched: [{ malId: 3, title: "作品3" }],
		});
	});
});
