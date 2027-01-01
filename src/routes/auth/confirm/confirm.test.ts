import { isRedirect } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const gate = { enabled: false };
const redeemInviteCode = vi.fn();
const grantBetaAccess = vi.fn(async () => ({ error: null }));
const clearInviteCodeCookie = vi.fn();
const setInviteCodeCookie = vi.fn();
let cookieCode: string | null = null;

vi.mock("#lib/server/discord.ts", () => ({
	grantBetaAccess: (...args: unknown[]) => grantBetaAccess(...(args as [])),
	isBetaGateEnabled: () => gate.enabled,
	isBetaMember: (user: { app_metadata?: { beta_member?: boolean } }) => user.app_metadata?.beta_member === true,
}));
vi.mock("#lib/server/invites.ts", () => ({
	clearInviteCodeCookie: (...args: unknown[]) => clearInviteCodeCookie(...(args as [])),
	getInviteCodeCookie: () => cookieCode,
	setInviteCodeCookie: (...args: unknown[]) => setInviteCodeCookie(...(args as [])),
	redeemInviteCode: (...args: unknown[]) => redeemInviteCode(...(args as [])),
}));

const { GET } = await import("./+server");

type User = { id: string; app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> };

async function run(
	search: string,
	verify: { user: User | null; error: { code?: string } | null },
	headers: Record<string, string> = { "sec-fetch-dest": "document" },
) {
	const signOut = vi.fn(async () => ({}));
	const verifyOtp = vi.fn(async () => ({ data: { user: verify.user }, error: verify.error }));
	const url = new URL(`https://anipolis.net/auth/confirm${search}`);
	try {
		await GET({
			url,
			request: new Request(url, { headers }),
			cookies: {},
			locals: { supabase: { auth: { verifyOtp, signOut } } },
		} as never);
	} catch (thrown) {
		if (isRedirect(thrown)) return { location: thrown.location, verifyOtp, signOut };
		throw thrown;
	}
	throw new Error("expected a redirect");
}

describe("/auth/confirm", () => {
	beforeEach(() => {
		gate.enabled = false;
		cookieCode = null;
		redeemInviteCode.mockReset();
		grantBetaAccess.mockClear();
		setInviteCodeCookie.mockClear();
		vi.spyOn(console, "error").mockImplementation(() => {});
	});

	it("画像や fetch として読み込まれたときは確認せず、トークンも使わない", async () => {
		// アイコンの URL などにこのリンクを入れられても、表示しただけの人をログインさせない
		for (const destination of ["image", "empty", "iframe", "script"]) {
			const blocked = await run(
				"?token_hash=abc&type=email&next=%2F",
				{ user: { id: "attacker" }, error: null },
				{ "sec-fetch-dest": destination },
			);
			expect(blocked.location).toBe("/auth?error=confirm_failed&reason=invalid_link");
			expect(blocked.verifyOtp).not.toHaveBeenCalled();
		}
	});

	it("Sec-Fetch-Dest を送らないブラウザ・メールアプリからは、これまで通り確認する", async () => {
		const ok = await run("?token_hash=abc&type=email", { user: { id: "u1" }, error: null }, {});
		expect(ok.location).toBe("/");
		expect(ok.verifyOtp).toHaveBeenCalledWith({ type: "email", token_hash: "abc" });
	});

	it("確認できたら next（内部のパスだけ）へ進む", async () => {
		const ok = await run("?token_hash=abc&type=email&next=%2Fnotifications", { user: { id: "u1" }, error: null });
		expect(ok.location).toBe("/notifications");
		expect(ok.verifyOtp).toHaveBeenCalledWith({ type: "email", token_hash: "abc" });
		expect(
			(
				await run("?token_hash=abc&type=email&next=https%3A%2F%2Fevil.example", {
					user: { id: "u1" },
					error: null,
				})
			).location,
		).toBe("/");
	});

	it("リンクの形が違えば確認せずに失敗を出す", async () => {
		const r = await run("?token_hash=abc&type=recovery", { user: null, error: null });
		expect(r.location).toBe("/auth?error=confirm_failed&reason=invalid_link");
		expect(r.verifyOtp).not.toHaveBeenCalled();
	});

	it("確認に失敗したら理由を付けて /auth に戻す", async () => {
		const r = await run("?token_hash=abc&type=email", { user: null, error: { code: "otp_expired" } });
		expect(r.location).toBe("/auth?error=confirm_failed&reason=otp_expired");
	});

	it("クローズドβ: Cookie が無くても、登録時にアカウントへ残した招待コードで参加資格を付ける", async () => {
		gate.enabled = true;
		redeemInviteCode.mockResolvedValue({ success: true });
		const r = await run("?token_hash=abc&type=email", {
			user: { id: "u1", user_metadata: { invite_code: "CODE-1" } },
			error: null,
		});
		// 償還する利用者は、確認できたログインのもの（クライアントから受け取った値ではない）
		expect(redeemInviteCode).toHaveBeenCalledWith(expect.anything(), "u1", "CODE-1");
		expect(grantBetaAccess).toHaveBeenCalledWith(expect.anything(), "u1");
		expect(r.location).toBe("/");
	});

	it("クローズドβ: 招待コードが無ければログインさせない", async () => {
		gate.enabled = true;
		const r = await run("?token_hash=abc&type=email", { user: { id: "u1" }, error: null });
		expect(r.signOut).toHaveBeenCalled();
		expect(r.location).toBe("/auth?error=invite_required");
	});

	it("メールアドレスの変更で1通目の確認（user が返らない）は、もう一方の確認を案内する", async () => {
		const r = await run("?token_hash=abc&type=email_change", { user: null, error: null });
		expect(r.location).toBe("/auth/confirm/pending");
	});

	it("クローズドβ: 付与だけ失敗したら、ログインし直せるようコードをこのブラウザに残す", async () => {
		gate.enabled = true;
		redeemInviteCode.mockResolvedValue({ success: true });
		grantBetaAccess.mockResolvedValueOnce({ error: "temporary" } as never);
		const r = await run("?token_hash=abc&type=email", {
			user: { id: "u1", user_metadata: { invite_code: "CODE-1" } },
			error: null,
		});
		expect(setInviteCodeCookie).toHaveBeenCalledWith(expect.anything(), "CODE-1");
		expect(r.signOut).toHaveBeenCalled();
		expect(r.location).toBe("/auth?error=grant_failed");
	});
});
