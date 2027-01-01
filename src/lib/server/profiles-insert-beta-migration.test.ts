import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
	new URL("../../../supabase/migrations/241_profiles_insert_requires_beta.sql", import.meta.url),
	"utf8",
);
// 説明のコメントに書いた語を拾わないよう、SQL の文だけを見る
const sql = migration
	.split("\n")
	.filter((line) => !line.trimStart().startsWith("--"))
	.join("\n");

describe("241: プロフィールを作れるのはクローズドβに参加している人だけ（#240）", () => {
	it("自分の行であることに加えて、参加しているかを確かめる", () => {
		expect(sql).toMatch(
			/CREATE POLICY "profiles_insert_own_when_member"\s+ON public\.profiles FOR INSERT TO authenticated\s+WITH CHECK \(auth\.uid\(\) = id AND public\.can_create_own_profile\(\)\);/,
		);
	});

	it("前のポリシーを残さない（許可のポリシーは OR で合わさるので、1本でも残ると素通りする）", () => {
		expect(sql).toContain('DROP POLICY IF EXISTS "profiles: 自分のプロフィールを作成可" ON public.profiles;');
		expect(sql).toContain('DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;');
		expect(sql.match(/CREATE POLICY/g)).toHaveLength(1);
	});

	it("参加の印は JWT ではなく auth.users から読む（招待を使った直後の登録を止めない）", () => {
		expect(sql).toMatch(
			/FROM auth\.users u\s+WHERE u\.id = auth\.uid\(\)\s+AND u\.raw_app_meta_data -> 'beta_member' = 'true'::jsonb/,
		);
		expect(sql).not.toContain("auth.jwt()");
	});

	it("一般公開（closed_beta が false）では、誰でも作れる", () => {
		expect(sql).toMatch(
			/NOT COALESCE\(\s+\(SELECT \(value #>> '\{\}'\)::boolean FROM public\.app_config WHERE key = 'closed_beta'\),\s+false\s+\)\s+OR EXISTS/,
		);
	});

	it("auth.users を読むので定義者の権限で動かし、未ログインには呼ばせない", () => {
		expect(sql).toMatch(/STABLE\s+SECURITY DEFINER\s+SET search_path = public/);
		expect(sql).toContain("REVOKE ALL ON FUNCTION public.can_create_own_profile() FROM PUBLIC, anon;");
		expect(sql).toContain(
			"GRANT EXECUTE ON FUNCTION public.can_create_own_profile() TO authenticated, service_role;",
		);
	});
});
