import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
	new URL("../../../supabase/migrations/211_trending_hashtags_exclude_blocked.sql", import.meta.url),
	"utf8",
).replace(/\s+/g, " ");

const previous = readFileSync(
	new URL("../../../supabase/migrations/120_hashtag_integrity.sql", import.meta.url),
	"utf8",
).replace(/\s+/g, " ");

function functionBody(source: string) {
	const start = source.indexOf("CREATE OR REPLACE FUNCTION public.get_trending_hashtags");
	const end = source.indexOf("$$;", start);
	return source.slice(start, end);
}

describe("トレンドのハッシュタグ集計からブロック関係の相手を除く（211）", () => {
	it("見ている人とブロック関係にある作者の投稿を集計に入れない", () => {
		expect(sql).toContain("AND NOT public.is_blocked_between(auth.uid(), p.user_id)");
	});

	it("ブロックの検査を足した以外は 120 の関数のまま", () => {
		const withoutBlockCheck = functionBody(sql)
			.replace(" AND NOT public.is_blocked_between(auth.uid(), p.user_id)", "")
			.replace("BAN されていない作者・見ている人とブロック関係にない作者のもの", "BAN されていない作者のもの");
		expect(withoutBlockCheck).toBe(functionBody(previous));
	});

	it("SECURITY DEFINER と search_path の固定を保つ", () => {
		expect(functionBody(sql)).toContain("SECURITY DEFINER SET search_path = public");
	});
});
