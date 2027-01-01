import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
	new URL("../../../supabase/migrations/238_personal_invite_link.sql", import.meta.url),
	"utf8",
);

// ensure_personal_invite は 239 で定義し直している（新しく作る前に必ず本数の上限を確かめる）
const limitMigration = readFileSync(
	new URL("../../../supabase/migrations/239_personal_invite_limit_on_create.sql", import.meta.url),
	"utf8",
);

function functionBody(signature: string, source = migration): string {
	const start = source.indexOf(`CREATE OR REPLACE FUNCTION public.${signature}`);
	expect(start).toBeGreaterThanOrEqual(0);
	const end = source.indexOf("\n-- ------", start);
	return source.slice(start, end === -1 ? undefined : end);
}

const ENSURE = "ensure_personal_invite(p_reset boolean DEFAULT false)";

describe("238: 1人1本の招待リンク", () => {
	it("有効な個人のリンクは1人1本", () => {
		expect(migration).toMatch(/ADD COLUMN IF NOT EXISTS is_personal boolean NOT NULL DEFAULT false;/);
		expect(migration).toMatch(
			/CREATE UNIQUE INDEX IF NOT EXISTS invites_one_personal_link_per_user_idx\s+ON public\.invites \(created_by\)\s+WHERE is_personal AND revoked_at IS NULL;/,
		);
	});

	it("リンクを作れるのは、制限されていない参加者か管理者だけ（create_invite と同じ条件）", () => {
		const body = functionBody(ENSURE, limitMigration);
		expect(body).toMatch(/current_user_id uuid := auth\.uid\(\);/);
		expect(body).toMatch(
			/IF NOT public\.is_profile_active_for_writes\(current_user_id\) THEN\s+RAISE EXCEPTION 'account restricted' USING DETAIL = 'INVITE_ACCOUNT_RESTRICTED';/,
		);
		expect(body).toMatch(
			/IF NOT public\.is_current_user_admin\(\) AND NOT caller_is_beta_member THEN[\s\S]*?USING DETAIL = 'INVITE_FORBIDDEN';/,
		);
		expect(limitMigration).toMatch(
			/REVOKE ALL ON FUNCTION public\.ensure_personal_invite\(boolean\) FROM PUBLIC, anon;/,
		);
	});

	it("リンクは期限なし・100人まで。作り直しは前のリンクを失効させ、回数に上限がある", () => {
		const body = functionBody(ENSURE, limitMigration);
		expect(body).toMatch(
			/pg_advisory_xact_lock\(hashtextextended\('personal_invite:' \|\| current_user_id::text, 0\)\)/,
		);
		expect(body).toMatch(/VALUES \(generated_code, current_user_id, 100, NULL, true\);/);
		expect(body).toMatch(
			/IF recent_link_count >= 10 THEN\s+RAISE EXCEPTION 'invite reset limit reached' USING DETAIL = 'INVITE_RESET_LIMIT';/,
		);
		// 上限を確かめてから失効させる（上限で止まったときに、今のリンクを失わせない）
		expect(body.indexOf("INVITE_RESET_LIMIT")).toBeLessThan(body.indexOf("SET revoked_at = now()"));
	});

	it("本数の上限は、今のリンクがあるかどうかに関わらず、新しく作る前に確かめる（239）", () => {
		const body = functionBody(ENSURE, limitMigration);
		// 失効させてから取り直す（今のリンクが無い）ときにも数える: 数える処理を「今のリンクがあるとき」の中に入れない
		const count = body.indexOf("INTO recent_link_count");
		const limit = body.indexOf("INVITE_RESET_LIMIT");
		const revokeBlock = body.indexOf("IF has_current_invite THEN");
		const insert = body.indexOf("INSERT INTO public.invites");
		expect(count).toBeGreaterThan(0);
		expect(count).toBeLessThan(limit);
		expect(limit).toBeLessThan(revokeBlock);
		expect(revokeBlock).toBeLessThan(insert);
		expect(body.slice(0, count)).not.toMatch(/IF (FOUND|has_current_invite) THEN/);
	});

	it("招待した人の一覧を返す関数は消す（誰が参加したかを、招待した側に見せない。240）", () => {
		const drop = readFileSync(
			new URL("../../../supabase/migrations/240_drop_my_invitees.sql", import.meta.url),
			"utf8",
		);
		expect(drop).toMatch(/^DROP FUNCTION IF EXISTS public\.get_my_invitees\(\);$/m);
		// 誰のリンクで参加したかの記録は、クライアントから読めないまま（読める決まりを足していない）
		for (const sql of [migration, limitMigration, drop]) {
			expect(sql).not.toMatch(/CREATE POLICY[^;]*ON public\.invite_redemptions/);
		}
	});

	it("招待した人の名前を引けるのは service role だけ。使える個人のリンクの分だけ返す", () => {
		const body = functionBody("get_invite_inviter(p_code text)");
		expect(body).toMatch(/AND i\.is_personal\s+AND i\.revoked_at IS NULL\s+AND i\.use_count < i\.max_uses/);
		expect(body).toMatch(/AND public\.is_profile_active_for_writes\(i\.created_by\);/);
		expect(migration).toMatch(
			/REVOKE ALL ON FUNCTION public\.get_invite_inviter\(text\) FROM PUBLIC, anon, authenticated;\s+GRANT EXECUTE ON FUNCTION public\.get_invite_inviter\(text\) TO service_role;/,
		);
	});

	it("発行者が利用制限中の招待は、確認でも償還でも使えない。どちらも service role だけのまま", () => {
		expect(functionBody("check_invite_code(p_code text)")).toMatch(
			/AND public\.is_profile_active_for_writes\(i\.created_by\)/,
		);
		const redeem = functionBody("redeem_invite_for_user(p_user_id uuid, p_code text)");
		expect(redeem).toMatch(
			/IF NOT public\.is_profile_active_for_writes\(target_invite\.created_by\) THEN\s+RAISE EXCEPTION 'invite invalid' USING DETAIL = 'INVITE_INVALID';/,
		);
		// 制限の確認は、行をロックして読んだあと・使用回数を増やす前
		expect(redeem.indexOf("FOR UPDATE")).toBeLessThan(redeem.indexOf("is_profile_active_for_writes"));
		expect(redeem.indexOf("is_profile_active_for_writes")).toBeLessThan(
			redeem.indexOf("SET use_count = use_count + 1"),
		);
		expect(migration).toMatch(
			/REVOKE ALL ON FUNCTION public\.check_invite_code\(text\) FROM PUBLIC, anon, authenticated;/,
		);
		expect(migration).toMatch(
			/REVOKE ALL ON FUNCTION public\.redeem_invite_for_user\(uuid, text\) FROM PUBLIC, anon, authenticated;/,
		);
	});
});
