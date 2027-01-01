import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
	new URL("../../../supabase/migrations/243_follow_suggestions_inviter_first.sql", import.meta.url),
	"utf8",
)
	.split("\n")
	.filter((line) => !line.trimStart().startsWith("--"))
	.join("\n");

describe("243: フォローのおすすめの先頭に、招待してくれた人を出す", () => {
	it("招待してくれた人は、自分が使った個人の招待リンクの持ち主だけ", () => {
		expect(sql).toMatch(
			/SELECT i\.created_by\s+FROM public\.invite_redemptions r\s+JOIN public\.invites i ON i\.id = r\.invite_id\s+WHERE r\.user_id = auth\.uid\(\)\s+AND i\.is_personal/,
		);
	});

	it("招待の記録は利用者から読めないので定義者の権限で読み、未ログインには呼ばせない", () => {
		expect(sql).toMatch(
			/FUNCTION public\.get_my_inviter_id\(\)[\s\S]*?SECURITY DEFINER\s+SET search_path = public/,
		);
		expect(sql).toContain("REVOKE ALL ON FUNCTION public.get_my_inviter_id() FROM PUBLIC, anon;");
		expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.get_my_inviter_id() TO authenticated;");
	});

	it("招待してくれた人を先頭に並べ、is_inviter で知らせる", () => {
		expect(sql).toMatch(/shared_titles text\[\],\s+is_inviter boolean\s+\)/);
		expect(sql).toMatch(/-1 AS bucket[\s\S]*?FROM inviter i/);
		expect(sql).toContain("r.bucket = -1");
		expect(sql).toMatch(/ORDER BY r\.bucket, r\.score DESC, r\.last_at DESC/);
	});

	it("フォロー中・申請中・ミュート中・BAN 中なら出さない。鍵アカウントは出す", () => {
		const inviter = sql.slice(sql.indexOf("inviter AS ("), sql.indexOf("excluded AS ("));
		expect(inviter).toContain("pr.id NOT IN (SELECT id FROM excluded_base WHERE id IS NOT NULL)");
		expect(inviter).toContain("NOT public.is_profile_banned(pr.id)");
		expect(inviter).not.toContain("is_private");
		const base = sql.slice(sql.indexOf("excluded_base AS ("), sql.indexOf("inviter AS ("));
		expect(base).toContain("public.follows");
		expect(base).toContain("public.follow_requests");
		expect(base).toContain("public.user_mutes");
	});

	it("ほかの理由の枠に、招待してくれた人と鍵アカウントを重ねて出さない", () => {
		const excluded = sql.slice(sql.indexOf("excluded AS ("), sql.indexOf("mine AS ("));
		expect(excluded).toContain("WHERE pr.is_private");
		expect(excluded).toContain("SELECT i.user_id FROM inviter i");
	});

	it("ブロックの関係にある人は、どの理由でも出さない", () => {
		expect(sql).toContain("WHERE NOT public.is_blocked_between(auth.uid(), r.user_id)");
	});

	it("呼べるのはログイン済みの人だけ（作り直しても権限を付け直す）", () => {
		expect(sql).toContain("REVOKE ALL ON FUNCTION public.get_follow_suggestions(integer) FROM PUBLIC, anon;");
		expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.get_follow_suggestions(integer) TO authenticated;");
	});
});
