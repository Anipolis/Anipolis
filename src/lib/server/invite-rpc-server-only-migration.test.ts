import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (name: string) => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), "utf8");
const sql = read("220_invite_rpc_server_only.sql").replace(/--.*$/gm, "");

describe("220 招待の確認・償還を PostgREST から直接呼べなくする", () => {
	it("check_invite_code と redeem_invite を PUBLIC・anon・authenticated から外す", () => {
		expect(sql).toContain(
			"REVOKE ALL ON FUNCTION public.check_invite_code(text) FROM PUBLIC, anon, authenticated;",
		);
		expect(sql).toContain("REVOKE ALL ON FUNCTION public.redeem_invite(text) FROM PUBLIC, anon, authenticated;");
	});

	it("確認はサーバー（service role）にだけ付け直し、クライアントには付けない", () => {
		expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.check_invite_code(text) TO service_role;");
		expect(sql).not.toMatch(/GRANT[^;]*TO[^;]*\b(anon|authenticated|PUBLIC)\b/);
	});
});
