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

const {
	ensurePersonalInvite,
	getInviteInviter,
	getMyInvitees,
	isInviteCodeShape,
	redeemInviteCode,
	resetPersonalInviteAction,
	validateInviteCode,
} = await import("./invites");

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

/** 利用者のログインのクライアント。rpc と、表ごとに決めた読み取りの結果を返す */
function loggedInClient(
	userRpc: ReturnType<typeof vi.fn>,
	tables: Record<string, { data: unknown; error: { message: string } | null }> = {},
) {
	const from = vi.fn((table: string) => {
		const result = tables[table] ?? { data: [], error: null };
		const query = {
			select: () => query,
			eq: () => query,
			in: () => query,
			is: () => query,
			filter: () => query,
			maybeSingle: () => Promise.resolve(result),
			// biome-ignore lint/suspicious/noThenProperty: Supabase のクエリと同じく await できる形にする
			then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
		};
		return query;
	});
	return { client: { rpc: userRpc, from } as never, from };
}

describe("ensurePersonalInvite", () => {
	it("自分のリンクを利用者のクライアントで取り、上限に届いたかを返す", async () => {
		const userRpc = vi
			.fn()
			.mockResolvedValueOnce({ data: [{ code: "ABC", use_count: 3, max_uses: 100 }], error: null });
		const { client } = loggedInClient(userRpc);
		expect(await ensurePersonalInvite(client)).toEqual({ ok: true, code: "ABC", full: false });
		expect(userRpc).toHaveBeenCalledWith("ensure_personal_invite", { p_reset: false });

		userRpc.mockResolvedValueOnce({ data: [{ code: "ABC", use_count: 100, max_uses: 100 }], error: null });
		expect(await ensurePersonalInvite(client)).toEqual({ ok: true, code: "ABC", full: true });
	});

	it("作れない理由を見分ける。知らない失敗は failed にする", async () => {
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
		const userRpc = vi.fn();
		const { client } = loggedInClient(userRpc);
		const cases = [
			["INVITE_ACCOUNT_RESTRICTED", "restricted"],
			["INVITE_FORBIDDEN", "forbidden"],
			["INVITE_RESET_LIMIT", "reset_limit"],
			[undefined, "failed"],
		] as const;
		for (const [details, reason] of cases) {
			userRpc.mockResolvedValueOnce({ data: null, error: { message: "x", details } });
			expect(await ensurePersonalInvite(client)).toEqual({ ok: false, reason });
		}
		// 行が返らなかったときも、リンクがあるものとして扱わない
		userRpc.mockResolvedValueOnce({ data: [], error: null });
		expect(await ensurePersonalInvite(client)).toEqual({ ok: false, reason: "failed" });
		expect(consoleError).toHaveBeenCalled();
	});
});

describe("resetPersonalInviteAction", () => {
	const member = { profiles: { data: { is_admin: false }, error: null } };
	const created = { data: [{ code: "NEW", use_count: 0, max_uses: 100 }], error: null };

	it("作り直しを頼み、できなかったら理由を返す", async () => {
		const userRpc = vi.fn().mockResolvedValueOnce(created);
		const { client } = loggedInClient(userRpc, member);
		expect(await resetPersonalInviteAction(client, "me")).toEqual({ inviteReset: true });
		expect(userRpc.mock.calls).toEqual([["ensure_personal_invite", { p_reset: true }]]);

		userRpc.mockResolvedValueOnce({ data: null, error: { message: "x", details: "INVITE_RESET_LIMIT" } });
		expect(await resetPersonalInviteAction(client, "me")).toMatchObject({
			status: 429,
			data: { inviteMessage: expect.stringContaining("上限") },
		});
		userRpc.mockResolvedValueOnce({ data: null, error: { message: "x", details: "INVITE_ACCOUNT_RESTRICTED" } });
		expect(await resetPersonalInviteAction(client, "me")).toMatchObject({ status: 403 });
	});

	it("前の作りで発行した招待コードが残っていたら、先にまとめて失効させる", async () => {
		const userRpc = vi.fn(async (name: string) =>
			name === "revoke_invite" ? { data: null, error: null } : created,
		);
		const { client } = loggedInClient(userRpc, {
			...member,
			invites: { data: [{ id: "old-1" }, { id: "old-2" }], error: null },
		});
		expect(await resetPersonalInviteAction(client, "me")).toEqual({ inviteReset: true });
		expect(userRpc.mock.calls).toEqual([
			["revoke_invite", { p_invite_id: "old-1" }],
			["revoke_invite", { p_invite_id: "old-2" }],
			["ensure_personal_invite", { p_reset: true }],
		]);
	});

	it("管理者のコードは触らない（管理画面で扱う）。管理者かどうかを読めなかったときは、何も変えずに失敗を返す", async () => {
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
		const userRpc = vi.fn(async (name: string) =>
			name === "revoke_invite" ? { data: null, error: null } : created,
		);
		const admin = loggedInClient(userRpc, {
			profiles: { data: { is_admin: true }, error: null },
			invites: { data: [{ id: "event-code" }], error: null },
		});
		expect(await resetPersonalInviteAction(admin.client, "me")).toEqual({ inviteReset: true });
		expect(userRpc.mock.calls).toEqual([["ensure_personal_invite", { p_reset: true }]]);

		userRpc.mockClear();
		const unreadable = loggedInClient(userRpc, { profiles: { data: null, error: { message: "boom" } } });
		expect(await resetPersonalInviteAction(unreadable.client, "me")).toMatchObject({ status: 500 });
		expect(userRpc).not.toHaveBeenCalled();
		expect(consoleError).toHaveBeenCalled();
	});

	it("前のコードを失効できなかったら、リンクも変えずに失敗を返す", async () => {
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
		const userRpc = vi.fn(async (name: string) =>
			name === "revoke_invite" ? { data: null, error: { message: "boom" } } : created,
		);
		const { client } = loggedInClient(userRpc, { ...member, invites: { data: [{ id: "old-1" }], error: null } });
		expect(await resetPersonalInviteAction(client, "me")).toMatchObject({ status: 500 });
		expect(userRpc.mock.calls).toEqual([["revoke_invite", { p_invite_id: "old-1" }]]);
		expect(consoleError).toHaveBeenCalled();
	});
});

describe("getMyInvitees", () => {
	it("参加した順（新しい順）のまま並べ、プロフィールを読めなかった人は並べない", async () => {
		const userRpc = vi.fn().mockResolvedValueOnce({
			data: [
				{ user_id: "new", redeemed_at: "2027-01-02T00:00:00Z", total: 3 },
				{ user_id: "gone", redeemed_at: "2027-01-01T12:00:00Z", total: 3 },
				{ user_id: "old", redeemed_at: "2027-01-01T00:00:00Z", total: 3 },
			],
			error: null,
		});
		const { client } = loggedInClient(userRpc, {
			profiles: {
				data: [
					{ id: "old", username: "old", display_name: null, avatar_url: null, bio: null },
					{ id: "new", username: "new", display_name: "New", avatar_url: null, bio: "hi" },
				],
				error: null,
			},
			follows: { data: [{ following_id: "new" }], error: null },
			follow_requests: { data: [], error: null },
		});
		const list = await getMyInvitees(client, "me");
		expect(list.failed).toBe(false);
		expect(list.total).toBe(3);
		expect(list.users.map((user) => [user.id, user.follow_state])).toEqual([
			["new", "followed"],
			["old", "none"],
		]);
	});

	it("まだ誰もいないときは、プロフィールを読みに行かない", async () => {
		const userRpc = vi.fn().mockResolvedValueOnce({ data: [], error: null });
		const { client, from } = loggedInClient(userRpc);
		expect(await getMyInvitees(client, "me")).toEqual({ users: [], total: 0, failed: false });
		expect(from).not.toHaveBeenCalled();
	});

	it("読めなかったときは failed を立てる（「まだいません」と見せない）", async () => {
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
		const userRpc = vi.fn().mockResolvedValueOnce({ data: null, error: { message: "boom" } });
		expect((await getMyInvitees(loggedInClient(userRpc).client, "me")).failed).toBe(true);

		userRpc.mockResolvedValueOnce({
			data: [{ user_id: "a", redeemed_at: "2027-01-01T00:00:00Z", total: 1 }],
			error: null,
		});
		const broken = loggedInClient(userRpc, { profiles: { data: null, error: { message: "boom" } } });
		expect((await getMyInvitees(broken.client, "me")).failed).toBe(true);
		expect(consoleError).toHaveBeenCalled();
	});
});

describe("getInviteInviter", () => {
	beforeEach(() => {
		rpc.mockReset();
	});

	it("service role で get_invite_inviter を呼び、持ち主がいればその人を返す", async () => {
		rpc.mockResolvedValueOnce({
			data: [{ username: "alice", display_name: "ありす", avatar_url: null }],
			error: null,
		});
		expect(await getInviteInviter(" ABCDEF1234 ")).toEqual({
			username: "alice",
			display_name: "ありす",
			avatar_url: null,
		});
		expect(rpc).toHaveBeenCalledWith("get_invite_inviter", { p_code: "ABCDEF1234" });
	});

	it("管理者のコード・使えないコード・失敗のときは null。コードの形でなければ問い合わせない", async () => {
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
		rpc.mockResolvedValueOnce({ data: [], error: null });
		expect(await getInviteInviter("ABCDEF1234")).toBeNull();
		rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
		expect(await getInviteInviter("ABCDEF1234")).toBeNull();
		expect(consoleError).toHaveBeenCalled();

		rpc.mockClear();
		expect(await getInviteInviter("ABC-123")).toBeNull();
		expect(rpc).not.toHaveBeenCalled();
	});
});
