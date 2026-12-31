import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
	new URL("../../../supabase/migrations/235_anime_recommendations_unique.sql", import.meta.url),
	"utf8",
);
const sql = migration.replace(/^--.*$/gm, "");

describe("anime recommendations unique migration", () => {
	it("同じ相手・同じ作品の組み合わせを UNIQUE にする", () => {
		expect(sql).toMatch(
			/CREATE UNIQUE INDEX IF NOT EXISTS \w+\s+ON public\.anime_recommendations \(recommender_id, recipient_id, anime_id\);/,
		);
	});

	it("索引を張る前に、重複のうち新しいほうだけを消す（いちばん古い1件は残す）", () => {
		expect(sql.indexOf("DELETE FROM public.anime_recommendations")).toBeLessThan(
			sql.indexOf("CREATE UNIQUE INDEX"),
		);
		expect(sql).toMatch(/\(newer\.created_at, newer\.id\) > \(older\.created_at, older\.id\)/);
		for (const column of ["recommender_id", "recipient_id", "anime_id"]) {
			expect(sql).toContain(`newer.${column} = older.${column}`);
		}
	});
});
