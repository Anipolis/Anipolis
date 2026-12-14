import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();

vi.mock("$app/env", () => ({ dev: true }));
vi.mock("$app/env/private", () => ({
	ADMIN_MFA_REQUIRED: undefined,
	MULTI_ACCOUNT_COOKIE_SECRET: "unit-test-secret-value",
	SUPABASE_SECRET_KEY: undefined,
	SUPABASE_SERVICE_ROLE_KEY: undefined,
}));
vi.mock("#lib/server/supabase-admin.ts", () => ({ createServiceRoleClient: () => ({ rpc }) }));

const { isInviteCodeShape, redeemInviteCode, validateInviteCode } = await import("./invites");

/** ログインした本人のクライアント（二段階認証の判定にだけ使われる） */
function userClient(
	level: { currentLevel: string | null; nextLevel: string | null } = {
		currentLevel: "aal1",
		nextLevel: "aal1",
	},
) {
	return {
		auth: { mfa: { getAuthenticatorAssuranceLevel: vi.fn(async () => ({ data: level, error: null })) } },
	} as never;
}

describe("isInviteCodeShape", () => {
	it("英数字 1〜32 桁だけを招待コードの形とみなす", () => {
		expect(isInviteCodeShape("ABCDEF1234")).toBe(true);
		expect(isInviteCodeShape("0123456789ABCDEF0123456789abcdef")).toBe(true);
		expect(isInviteCodeShape("")).toBe(false);
		expect(isInviteCodeShape("A".repeat(33))).toBe(false);
		expect(isInviteCodeShape("ABC-123")).toBe(false);
		expect(isInviteCodeShape("招待コード")).toBe(false);
	});
});

describe("validateInviteCode", () => {
	beforeEach(() => {
		rpc.mockReset();
	});

	it("service role で check_invite_code を呼び、true が返ったときだけ有効とする", async () => {
		rpc.mockResolvedValueOnce({ data: true, error: null });
		expect(await validateInviteCode("  ABCDEF1234 ")).toBe(true);
		expect(rpc).toHaveBeenCalledWith("check_invite_code", { p_code: "ABCDEF1234" });

		rpc.mockResolvedValueOnce({ data: false, error: null });
		expect(await validateInviteCode("ABCDEF1234")).toBe(false);
		rpc.mockResolvedValueOnce({ data: null, error: null });
		expect(await validateInviteCode("ABCDEF1234")).toBe(false);
	});

	it("招待コードの形でない入力は、DB に問い合わせずに無効とする", async () => {
		for (const input of ["", "   ", "ABC-123", "A".repeat(33), "x' OR '1'='1"]) {
			expect(await validateInviteCode(input)).toBe(false);
		}
		expect(rpc).not.toHaveBeenCalled();
	});

	it("確認に失敗したら無効として扱う（有効と取り違えない）", async () => {
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
		rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
		expect(await validateInviteCode("ABCDEF1234")).toBe(false);
		expect(consoleError).toHaveBeenCalled();
	});
});

describe("redeemInviteCode", () => {
	beforeEach(() => {
		rpc.mockReset();
	});

	it("サーバーで確かめた利用者として、service role で redeem_invite_for_user を呼ぶ", async () => {
		rpc.mockResolvedValueOnce({ data: null, error: null });
		expect(await redeemInviteCode(userClient(), "user-1", " CODE1 ")).toEqual({ success: true });
		expect(rpc).toHaveBeenCalledWith("redeem_invite_for_user", { p_user_id: "user-1", p_code: "CODE1" });
	});

	it("使えない理由（DETAIL）を返し、知らない理由は null にする", async () => {
		rpc.mockResolvedValueOnce({ data: null, error: { details: "INVITE_EXHAUSTED" } });
		expect(await redeemInviteCode(userClient(), "user-1", "CODE1")).toEqual({
			success: false,
			detail: "INVITE_EXHAUSTED",
		});

		rpc.mockResolvedValueOnce({ data: null, error: { details: "something else", code: "23503" } });
		expect(await redeemInviteCode(userClient(), "user-1", "CODE1")).toEqual({ success: false, detail: null });
	});

	it("空のコードは呼ばずに無効とする", async () => {
		expect(await redeemInviteCode(userClient(), "user-1", "  ")).toEqual({
			success: false,
			detail: "INVITE_INVALID",
		});
		expect(rpc).not.toHaveBeenCalled();
	});

	it("二段階認証のコード待ちのログインでは償還しない（service role は DB の判定を通らないため）", async () => {
		const pending = userClient({ currentLevel: "aal1", nextLevel: "aal2" });
		expect(await redeemInviteCode(pending, "user-1", "CODE1")).toEqual({ success: false, detail: null });
		expect(rpc).not.toHaveBeenCalled();

		rpc.mockResolvedValueOnce({ data: null, error: null });
		const verified = userClient({ currentLevel: "aal2", nextLevel: "aal2" });
		expect(await redeemInviteCode(verified, "user-1", "CODE1")).toEqual({ success: true });
	});
});
