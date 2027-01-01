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

const writeAccess = readFileSync(
	new URL("../../../supabase/migrations/242_beta_write_access_reads_auth_users.sql", import.meta.url),
	"utf8",
)
	.split("\n")
	.filter((line) => !line.trimStart().startsWith("--"))
	.join("\n");

describe("242: 書き込みの資格の判定は、参加の印を auth.users からも読む", () => {
	it("JWT に印が無くても、サーバーが付けた印があれば通す（登録した直後の書き込みを止めない）", () => {
		expect(writeAccess).toMatch(
			/OR EXISTS \(\s+SELECT 1\s+FROM auth\.users u\s+WHERE u\.id = auth\.uid\(\)\s+AND u\.raw_app_meta_data -> 'beta_member' = 'true'::jsonb\s+\)/,
		);
	});

	it("JWT の確認を先に置く（参加済みの人の書き込みで auth.users を読まない）", () => {
		const jwt = writeAccess.indexOf("auth.jwt() -> 'app_metadata' ->> 'beta_member'");
		const users = writeAccess.indexOf("FROM auth.users u");
		expect(jwt).toBeGreaterThan(-1);
		expect(jwt).toBeLessThan(users);
	});

	it("一般公開と管理者の条件、実行の権限は 118 のまま", () => {
		expect(writeAccess).toMatch(/WHERE key = 'closed_beta'\),\s+false\s+\)/);
		expect(writeAccess).toContain("OR public.is_current_user_admin();");
		expect(writeAccess).toMatch(/STABLE\s+SECURITY DEFINER\s+SET search_path = public/);
		expect(writeAccess).toContain(
			"GRANT EXECUTE ON FUNCTION public.has_beta_write_access() TO anon, authenticated, service_role;",
		);
	});
});
