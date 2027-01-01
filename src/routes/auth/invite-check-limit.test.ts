import { beforeEach, describe, expect, it, vi } from "vitest";

const validateInviteCode = vi.fn();
const getInviteInviter = vi.fn();
const setInviteCodeCookie = vi.fn();
let cookieCode: string | null = null;

vi.mock("$app/env/public", () => ({ PUBLIC_SUPABASE_URL: "https://example.supabase.co" }));
vi.mock("#lib/server/actions.ts", () => ({ linkAccounts: vi.fn() }));
vi.mock("#lib/server/discord.ts", () => ({
	grantBetaAccess: vi.fn(),
	isBetaGateEnabled: () => true,
	isBetaMember: () => false,
}));
vi.mock("#lib/server/invites.ts", () => ({
	clearInviteCodeCookie: vi.fn(),
	getInviteCodeCookie: () => cookieCode,
	getInviteInviter: (...args: unknown[]) => getInviteInviter(...(args as [])),
	inviteRedeemErrorMessage: vi.fn(),
	redeemInviteCode: vi.fn(),
	setInviteCodeCookie: (...args: unknown[]) => setInviteCodeCookie(...(args as [])),
	validateInviteCode: (...args: unknown[]) => validateInviteCode(...(args as [])),
}));
vi.mock("#lib/server/multi-account.ts", () => ({ getExtraAccounts: () => [], setExtraAccounts: vi.fn() }));
vi.mock("#lib/server/passkey.ts", () => ({ isPasskeyEnabled: () => false }));
vi.mock("#lib/server/supabase-admin.ts", () => ({ createServiceRoleClient: vi.fn() }));

const { load } = await import("./+page.server");

async function open(search: string, ip: string) {
	const url = new URL(`https://anipolis.net/auth${search}`);
	const event = {
		url,
		cookies: { get: () => undefined, set: vi.fn(), delete: vi.fn() },
		getClientAddress: () => ip,
		locals: { safeGetSession: async () => ({ user: null, session: null }) },
	};
	return (await load(event as never)) as {
		mode: string;
		inviteCode: string;
		inviteCodeValid: boolean;
		inviter: { username: string } | null;
	};
}

describe("/auth の表示での招待コードの確認", () => {
	beforeEach(() => {
		validateInviteCode.mockReset();
		getInviteInviter.mockReset();
		getInviteInviter.mockResolvedValue(null);
		setInviteCodeCookie.mockClear();
		cookieCode = null;
	});

	it("招待リンクのコードは、ログインのクライアントを渡さずにサーバー側の確認に回す", async () => {
		validateInviteCode.mockResolvedValue(true);
		const data = await open("?invite=ABCDEF1234", "198.51.100.1");
		expect(validateInviteCode).toHaveBeenCalledOnce();
		expect(validateInviteCode.mock.calls[0]).toEqual(["ABCDEF1234"]);
		expect(data.inviteCodeValid).toBe(true);
		expect(setInviteCodeCookie).toHaveBeenCalledWith(expect.anything(), "ABCDEF1234");
	});

	it("同じ IP からの確認は 5 分に 30 回まで。超えたら確認せず、未確認として扱う", async () => {
		validateInviteCode.mockResolvedValue(false);
		const ip = "198.51.100.2";
		for (let i = 0; i < 30; i += 1) await open(`?invite=CODE${i}`, ip);
		expect(validateInviteCode).toHaveBeenCalledTimes(30);

		// 上限を超えたら、正しいコードでも確認しない（当たり判定に使わせない）
		validateInviteCode.mockResolvedValue(true);
		const limited = await open("?invite=ABCDEF1234", ip);
		expect(validateInviteCode).toHaveBeenCalledTimes(30);
		expect(limited.inviteCodeValid).toBe(false);
		expect(setInviteCodeCookie).not.toHaveBeenCalled();

		// 別の IP は別に数える
		const other = await open("?invite=ABCDEF1234", "198.51.100.3");
		expect(other.inviteCodeValid).toBe(true);
	});

	it("Cookie に持ち越したコードの確認も、招待リンクと同じ上限で数える", async () => {
		validateInviteCode.mockResolvedValue(false);
		const ip = "198.51.100.4";
		for (let i = 0; i < 29; i += 1) await open(`?invite=CODE${i}`, ip);

		cookieCode = "ABCDEF1234";
		validateInviteCode.mockResolvedValue(true);
		expect((await open("", ip)).inviteCodeValid).toBe(true);
		expect(validateInviteCode).toHaveBeenCalledTimes(30);

		const limited = await open("", ip);
		expect(limited.inviteCodeValid).toBe(false);
		expect(validateInviteCode).toHaveBeenCalledTimes(30);
	});

	it("招待リンクで来た人は「アカウント作成」から始める。タブを選んでいれば、それに従う", async () => {
		validateInviteCode.mockResolvedValue(true);
		expect((await open("?invite=ABCDEF1234", "198.51.100.6")).mode).toBe("register");
		expect((await open("?mode=login&invite=ABCDEF1234", "198.51.100.6")).mode).toBe("login");
		expect((await open("", "198.51.100.6")).mode).toBe("login");
	});

	it("確かめ終えたコードにだけ、誰からの招待かを引く", async () => {
		validateInviteCode.mockResolvedValue(false);
		expect((await open("?invite=WRONG00001", "198.51.100.7")).inviter).toBeNull();
		expect(getInviteInviter).not.toHaveBeenCalled();

		validateInviteCode.mockResolvedValue(true);
		getInviteInviter.mockResolvedValue({ username: "alice", display_name: "ありす", avatar_url: null });
		const data = await open("?invite=ABCDEF1234", "198.51.100.7");
		expect(getInviteInviter.mock.calls).toEqual([["ABCDEF1234"]]);
		expect(data.inviter?.username).toBe("alice");
	});

	it("招待コードが無い表示は数えない", async () => {
		const ip = "198.51.100.5";
		for (let i = 0; i < 40; i += 1) await open("?mode=register", ip);
		expect(validateInviteCode).not.toHaveBeenCalled();

		validateInviteCode.mockResolvedValue(true);
		expect((await open("?invite=ABCDEF1234", ip)).inviteCodeValid).toBe(true);
	});
});
