import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { ANIME_EXCHANGE_HISTORY_PAGE_SIZE, getAnimeExchangeHistoryPage } from "#lib/server/queries.ts";
import type { Database } from "#lib/supabase/database.types.ts";

type EntryRow = {
	id: string;
	status: string;
	created_at: string;
	matched_at: string | null;
	comment: string | null;
	subjective_tags: string[];
	received_entry_id: string | null;
	anime: { id: number; title: string; title_en: null; cover_url: null; episode_count: null } | null;
};

/** 新しい順に count 件。hidden に入れた番号の行は、作品が読めない（anime が null）ものとして返す */
function buildRows(count: number, hidden: number[] = []): EntryRow[] {
	return Array.from({ length: count }, (_, index) => ({
		id: `entry-${String(count - index).padStart(3, "0")}`,
		status: "matched",
		created_at: `2026-12-${String(28 - Math.floor(index / 10)).padStart(2, "0")}T00:00:00+00:00`,
		matched_at: null,
		comment: null,
		subjective_tags: [],
		received_entry_id: null,
		anime: hidden.includes(index)
			? null
			: { id: 1000 + index, title: `作品${index}`, title_en: null, cover_url: null, episode_count: null },
	}));
}

/** 履歴の表だけ、続きの目印と件数の上限をまねる。ほかの表は空で返す */
function createSupabase(rows: EntryRow[]) {
	const calls: { cursorId: string | null; limit: number | null }[] = [];
	const from = (table: string) => {
		let cursorId: string | null = null;
		let limit: number | null = null;
		const builder: Record<string, unknown> = {};
		for (const method of ["select", "eq", "neq", "in", "order"]) builder[method] = () => builder;
		builder["or"] = (filter: string) => {
			cursorId = /id\.lt\.([^)]+)\)/.exec(filter)?.[1] ?? null;
			return builder;
		};
		builder["limit"] = (value: number) => {
			limit = value;
			return builder;
		};
		// biome-ignore lint/suspicious/noThenProperty: PostgREST のクエリと同じく await できる形にする
		builder["then"] = (resolve: (value: { data: unknown[]; error: null }) => void) => {
			if (table !== "anime_exchange_entries") return resolve({ data: [], error: null });
			calls.push({ cursorId, limit });
			const start = cursorId ? rows.findIndex((row) => row.id === cursorId) + 1 : 0;
			resolve({ data: rows.slice(start, limit == null ? undefined : start + limit), error: null });
		};
		return builder;
	};
	return { client: { from } as unknown as SupabaseClient<Database>, calls };
}

describe("getAnimeExchangeHistoryPage", () => {
	it("作品が読めない行がまざっていても、古い履歴が残っていれば続きの目印を返す", async () => {
		const rows = buildRows(35, [0]);
		const { client } = createSupabase(rows);

		const page = await getAnimeExchangeHistoryPage(client, "user-1");

		// 先頭の1件は出せないので、1ページ目に出るのは 19 件。続きは 20 行目の次から
		expect(page.items).toHaveLength(ANIME_EXCHANGE_HISTORY_PAGE_SIZE - 1);
		expect(page.nextCursor).toEqual({ createdAt: rows[19]?.created_at, id: rows[19]?.id });

		const next = await getAnimeExchangeHistoryPage(client, "user-1", page.nextCursor ?? undefined);
		expect(next.items.map((item) => item.id)).toEqual(rows.slice(20).map((row) => row.id));
		expect(next.nextCursor).toBeNull();
	});

	it("ちょうど1ページ分のときは、続きの目印を返さない", async () => {
		const { client } = createSupabase(buildRows(ANIME_EXCHANGE_HISTORY_PAGE_SIZE));

		const page = await getAnimeExchangeHistoryPage(client, "user-1");

		expect(page.items).toHaveLength(ANIME_EXCHANGE_HISTORY_PAGE_SIZE);
		expect(page.nextCursor).toBeNull();
	});

	it("1ページ分がまるごと出せない行なら、空のページを返さずに次のページを読む", async () => {
		const hidden = Array.from({ length: ANIME_EXCHANGE_HISTORY_PAGE_SIZE }, (_, index) => index);
		const rows = buildRows(25, hidden);
		const { client, calls } = createSupabase(rows);

		const page = await getAnimeExchangeHistoryPage(client, "user-1");

		expect(page.items.map((item) => item.id)).toEqual(rows.slice(20).map((row) => row.id));
		expect(page.nextCursor).toBeNull();
		expect(calls).toHaveLength(2);
	});
});
