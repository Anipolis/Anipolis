import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (name: string) => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), "utf8");
const sql = read("219_invite_server_side_redeem.sql").replace(/--.*$/gm, "");

/** 関数の定義（CREATE OR REPLACE FUNCTION から本文の終わりまで） */
function functionDefinition(name: string): string {
	const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
	expect(start).toBeGreaterThan(-1);
	return sql.slice(start, sql.indexOf("$$ LANGUAGE", start));
}

describe("219 redeem_invite_for_user", () => {
	it("service role だけが呼べる（利用者を引数で受けるので、クライアントには開けない）", () => {
		expect(sql).toContain(
			"REVOKE ALL ON FUNCTION public.redeem_invite_for_user(uuid, text) FROM PUBLIC, anon, authenticated;",
		);
		expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.redeem_invite_for_user(uuid, text) TO service_role;");
		expect(sql).not.toMatch(/GRANT[^;]*redeem_invite_for_user[^;]*TO[^;]*\b(anon|authenticated|PUBLIC)\b/);
	});

	it("呼び出し元のログイン（auth.uid()）ではなく、引数の利用者で償還する", () => {
		const definition = functionDefinition("redeem_invite_for_user");
		expect(definition).not.toContain("auth.uid()");
		expect(definition).toContain("WHERE r.user_id = p_user_id");
		expect(definition).toContain("VALUES (target_invite.id, p_user_id)");
	});

	it("112 の redeem_invite と同じく、行を押さえて数え、同じ人の二重の償還で回数を増やさない", () => {
		const definition = functionDefinition("redeem_invite_for_user");
		expect(definition).toMatch(/WHERE i\.code = normalized_code\s+FOR UPDATE;/);
		expect(definition).toContain("IF target_invite.use_count >= target_invite.max_uses THEN");
		expect(definition).toMatch(/ON CONFLICT \(user_id\) DO NOTHING;\s+IF NOT FOUND THEN\s+RETURN;/);
	});
});

describe("219 create_invite", () => {
	it("UUID の 32 桁すべてをコードにする（先頭 10 桁に切らない）", () => {
		const definition = functionDefinition("create_invite");
		expect(definition).toContain("generated_code := upper(replace(gen_random_uuid()::text, '-', ''));");
		expect(definition).not.toContain("substr(");
	});

	it("130 の発行の条件（制限中・β外・回数と期限の上限・同時発行数）を落とさない", () => {
		const definition = functionDefinition("create_invite");
		expect(definition).toContain("IF NOT public.is_profile_active_for_writes(current_user_id) THEN");
		expect(definition).toContain("IF NOT caller_is_admin AND NOT caller_is_beta_member THEN");
		expect(definition).toContain("normalized_max_uses := LEAST(normalized_max_uses, 10);");
		expect(definition).toContain("now() + interval '30 days'");
		expect(definition).toContain("IF active_invite_count >= 3 THEN");
		expect(sql).toContain("REVOKE ALL ON FUNCTION public.create_invite(integer, timestamptz) FROM PUBLIC, anon;");
	});
});
