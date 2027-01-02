import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_COLLECTION_NOTE_LENGTH } from "#lib/collections.ts";

const read = (name: string) => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), "utf8");

describe("コレクションのひとこと（254）", () => {
	const sql = read("254_collection_item_notes.sql");

	it("長さの上限は画面と同じ", () => {
		expect(sql).toContain(`BETWEEN 1 AND ${MAX_COLLECTION_NOTE_LENGTH})`);
		expect(sql).toContain(`char_length(btrim(n)) > ${MAX_COLLECTION_NOTE_LENGTH}`);
	});

	it("ひとことを渡さない保存では、残る作品のひとことを引き継ぐ", () => {
		expect(sql).toContain("p_notes text[] DEFAULT NULL");
		expect(sql).toContain("WHEN p_notes IS NULL THEN previous_notes[array_position(previous_ids, picked.id)]");
	});
});
