import type { SupabaseClient } from "@supabase/supabase-js";
import { type Cookies, fail } from "@sveltejs/kit";
import { getCookieSigningSecret, signCookiePayload, verifyCookieSignature } from "#lib/server/cookie-signing.ts";
import { getAssuranceLevel, needsMfaChallenge } from "#lib/server/mfa.ts";
import { createServiceRoleClient } from "#lib/server/supabase-admin.ts";
import { attachFollowStates } from "#lib/server/user-rows.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import type { FollowState } from "#lib/types.ts";
import { dev } from "$app/env";

const inviteRedeemErrorMessages = {
	INVITE_INVALID: "招待コードが無効です",
	INVITE_EXPIRED: "招待コードの有効期限が切れています",
	INVITE_EXHAUSTED: "招待コードは使用上限に達しています",
} as const;

export type InviteRedeemErrorDetail = keyof typeof inviteRedeemErrorMessages;

export function getInviteRedeemErrorDetail(error: { details?: unknown }): InviteRedeemErrorDetail | null {
	return typeof error.details === "string" && error.details in inviteRedeemErrorMessages
		? (error.details as InviteRedeemErrorDetail)
		: null;
}

export function inviteRedeemErrorMessage(detail: InviteRedeemErrorDetail): string {
	return inviteRedeemErrorMessages[detail];
}

/**
 * 招待コードとしてありえる形か。発行するコードは英数字で、migration 219 からは 32 桁、それより前は 10 桁。
 * 照合は大文字・小文字を区別しない。
 */
const INVITE_CODE_PATTERN = /^[0-9A-Za-z]{1,32}$/;

export function isInviteCodeShape(code: string): boolean {
	return INVITE_CODE_PATTERN.test(code);
}

/**
 * コードの正当性だけを（消費せずに）確認する。招待リンクのプリフィル・事前バリデーション用。
 *
 * check_invite_code はサーバーから service role でだけ呼ぶ（#220、docs/invites.md）。
 * クライアントに開けると PostgREST を直接呼ばれ、レート制限なしに総当たりされるため。
 * 呼び出し側で IP 単位のレート制限をかけること。
 * 利用者のデータに触れない確認なので、二段階認証の判定（docs/mfa.md）は要らない。
 */
export async function validateInviteCode(code: string): Promise<boolean> {
	const normalized = code.trim();
	// 招待コードの形でない入力は DB に問い合わせない
	if (!isInviteCodeShape(normalized)) return false;

	const { data, error } = await createServiceRoleClient().rpc("check_invite_code", { p_code: normalized });
	if (error) {
		console.error("check_invite_code error:", error);
		return false;
	}
	return data === true;
}

export type RedeemInviteResult = { success: true } | { success: false; detail: InviteRedeemErrorDetail | null };

/**
 * 招待コードを消費する。成功したら呼び出し元で app_metadata.beta_member を
 * service role で付与すること（このRPC自体はDBの帳簿付けのみ行う）。
 *
 * userId は、サーバーで確かめたログイン（signInWithPassword・signUp・exchangeCodeForSession・verifyOtp）
 * の利用者を渡す。償還は service role 専用の redeem_invite_for_user で行う（#220、docs/invites.md）。
 * service role は DB の入口の二段階認証の判定（migration 212）を通らないので、コード待ちのログインでは
 * 償還しない（docs/mfa.md）。supabase はその判定のためだけに使う、利用者のログインのクライアント。
 */
export async function redeemInviteCode(
	supabase: SupabaseClient<Database>,
	userId: string,
	code: string,
): Promise<RedeemInviteResult> {
	const normalized = code.trim();
	if (!normalized) return { success: false, detail: "INVITE_INVALID" };
	if (needsMfaChallenge(await getAssuranceLevel(supabase))) return { success: false, detail: null };

	const { error } = await createServiceRoleClient().rpc("redeem_invite_for_user", {
		p_user_id: userId,
		p_code: normalized,
	});
	if (error) {
		return { success: false, detail: getInviteRedeemErrorDetail(error) };
	}
	return { success: true };
}

// ----------------------------------------------------------------
// 個人の招待リンク（migration 238）。1人に1本、期限なし。回数や期限は利用者に決めさせない。
// ----------------------------------------------------------------

// 238 の関数は、型を作り直すまで database.types.ts に無い。作り直したらこの型は消す
type RpcError = { message: string; details?: unknown };
type PersonalInviteRpc = (
	name: "ensure_personal_invite",
	args: { p_reset: boolean },
) => PromiseLike<{ data: { code: string; use_count: number; max_uses: number }[] | null; error: RpcError | null }>;
type InviteesRpc = (
	name: "get_my_invitees",
) => PromiseLike<{ data: { user_id: string; redeemed_at: string; total: number }[] | null; error: RpcError | null }>;
type InviterRpc = (
	name: "get_invite_inviter",
	args: { p_code: string },
) => PromiseLike<{ data: InviteInviter[] | null; error: RpcError | null }>;

export type PersonalInviteFailure = "restricted" | "forbidden" | "reset_limit" | "failed";

export type PersonalInviteResult =
	| {
			ok: true;
			code: string;
			/** 1本のリンクで入れる人数の上限に届いた（作り直せば続けられる） */
			full: boolean;
	  }
	| { ok: false; reason: PersonalInviteFailure };

const personalInviteFailureMessages: Record<PersonalInviteFailure, string> = {
	restricted: "このアカウントは制限中のため、招待できません",
	forbidden: "このアカウントでは招待できません",
	reset_limit: "リンクを作り直せる回数の上限に達しました。時間をおいてお試しください",
	failed: "招待リンクを読み込めませんでした。時間をおいて開き直してください",
};

export function personalInviteFailureMessage(reason: PersonalInviteFailure): string {
	return personalInviteFailureMessages[reason];
}

function personalInviteFailure(error: RpcError | null): PersonalInviteFailure {
	if (error?.details === "INVITE_ACCOUNT_RESTRICTED") return "restricted";
	if (error?.details === "INVITE_FORBIDDEN") return "forbidden";
	if (error?.details === "INVITE_RESET_LIMIT") return "reset_limit";
	return "failed";
}

/**
 * 自分の招待リンクを返す。まだ無ければ作る。reset なら今のリンクを失効させて作り直す（前のリンクは使えなくなる）。
 * 誰のリンクかは DB が auth.uid() で決めるので、利用者のログインのクライアントで呼ぶ。
 */
export async function ensurePersonalInvite(
	supabase: SupabaseClient<Database>,
	options: { reset?: boolean } = {},
): Promise<PersonalInviteResult> {
	const { data, error } = await (supabase.rpc as unknown as PersonalInviteRpc)("ensure_personal_invite", {
		p_reset: options.reset === true,
	});
	const row = data?.[0];
	if (error || !row) {
		const reason = personalInviteFailure(error);
		if (reason === "failed") console.error("ensure_personal_invite error:", error);
		return { ok: false, reason };
	}
	return { ok: true, code: row.code, full: row.use_count >= row.max_uses };
}

/**
 * 前の作り（回数と期限を決めて発行）で作った招待コードのうち、まだ失効していないものを失効させる。
 * 設定の画面にはもう並ばないので、「リンクを作り直す」がこれまでに送った招待をまとめて止める手段になる。
 * 管理者のコード（イベント用など）は管理画面で扱うので触らない。管理者かどうかを読めなかったときも触らない。
 * 管理者以外が招待コードを発行できなくなり、残りが期限切れになったら消す（Issue #820）。
 */
async function revokeLegacyInviteCodes(supabase: SupabaseClient<Database>, userId: string): Promise<boolean> {
	const { data: profile, error: profileError } = await supabase
		.from("profiles")
		.select("is_admin")
		.eq("id", userId)
		.maybeSingle();
	if (profileError || !profile) {
		console.error("revokeLegacyInviteCodes profile error:", profileError);
		return false;
	}
	if (profile.is_admin) return true;

	const { data, error } = await supabase
		.from("invites")
		.select("id")
		.eq("created_by", userId)
		// is_personal は型を作り直すまで database.types.ts に無いので、列名を文字列で渡せる filter で書く
		.filter("is_personal", "eq", false)
		.is("revoked_at", null);
	if (error) {
		console.error("revokeLegacyInviteCodes invites error:", error);
		return false;
	}
	for (const invite of data ?? []) {
		const { error: revokeError } = await supabase.rpc("revoke_invite", { p_invite_id: invite.id });
		if (revokeError) {
			console.error("revokeLegacyInviteCodes revoke error:", revokeError);
			return false;
		}
	}
	return true;
}

export async function resetPersonalInviteAction(supabase: SupabaseClient<Database>, userId: string) {
	// 先に前の作りのコードを止める。止められなかったら、リンクも変えずに失敗を返す（やり直せる）
	if (!(await revokeLegacyInviteCodes(supabase, userId))) {
		return fail(500, { inviteMessage: "リンクを作り直せませんでした。時間をおいてお試しください" });
	}
	const result = await ensurePersonalInvite(supabase, { reset: true });
	if (!result.ok) {
		const status = result.reason === "failed" ? 500 : result.reason === "reset_limit" ? 429 : 403;
		return fail(status, { inviteMessage: personalInviteFailureMessage(result.reason) });
	}
	return { inviteReset: true };
}

export type Invitee = {
	id: string;
	username: string;
	display_name: string | null;
	avatar_url: string | null;
	bio: string | null;
	follow_state: FollowState | null;
};

export type InviteeList = {
	users: Invitee[];
	/** 招待で参加した人数。一覧は新しい順に 200 人までなので、users より多いことがある */
	total: number;
	failed: boolean;
};

const INVITEE_PROFILE_CHUNK = 100;

/**
 * 自分の招待で参加した人を、新しい順に返す（人の一覧の行に使う形）。
 * 読めなかったときは failed を立てる（「まだいません」と見せない）。
 */
export async function getMyInvitees(supabase: SupabaseClient<Database>, viewerId: string): Promise<InviteeList> {
	const { data, error } = await (supabase.rpc as unknown as InviteesRpc)("get_my_invitees");
	if (error) {
		console.error("get_my_invitees error:", error);
		return { users: [], total: 0, failed: true };
	}
	const rows = data ?? [];
	if (rows.length === 0) return { users: [], total: 0, failed: false };

	const ids = rows.map((row) => row.user_id);
	const profiles = new Map<string, Omit<Invitee, "follow_state">>();
	for (let i = 0; i < ids.length; i += INVITEE_PROFILE_CHUNK) {
		const { data: part, error: profilesError } = await supabase
			.from("profiles")
			.select("id, username, display_name, avatar_url, bio")
			.in("id", ids.slice(i, i + INVITEE_PROFILE_CHUNK));
		if (profilesError) {
			console.error("getMyInvitees profiles error:", profilesError);
			return { users: [], total: 0, failed: true };
		}
		for (const profile of part ?? []) profiles.set(profile.id, profile);
	}

	// 参加した順（新しい順）のまま並べる。プロフィールを読めなかった人は並べない
	const ordered = ids.flatMap((id) => {
		const profile = profiles.get(id);
		return profile ? [profile] : [];
	});
	const users = await attachFollowStates(supabase, viewerId, ordered, (user) => user.id);
	return { users, total: Number(rows[0]?.total ?? rows.length), failed: false };
}

export type InviteInviter = { username: string; display_name: string | null; avatar_url: string | null };

/**
 * 使える個人の招待リンクの持ち主（登録画面の「〇〇さんから招待されました」用）。
 * 管理者が作ったコードや、使えないコードでは null。
 *
 * validateInviteCode と同じく service role でだけ呼ぶ（docs/invites.md）。有効だと確かめたコードにだけ使い、
 * 呼び出し側の回数制限（validateInviteCode の前に数えている分）の外で当たり判定に使われないようにする。
 */
export async function getInviteInviter(code: string): Promise<InviteInviter | null> {
	const normalized = code.trim();
	if (!isInviteCodeShape(normalized)) return null;

	const { data, error } = await (createServiceRoleClient().rpc as unknown as InviterRpc)("get_invite_inviter", {
		p_code: normalized,
	});
	if (error) {
		console.error("get_invite_inviter error:", error);
		return null;
	}
	const row = data?.[0];
	return row ? { username: row.username, display_name: row.display_name, avatar_url: row.avatar_url } : null;
}

// ----------------------------------------------------------------
// 招待コードを OAuth のリダイレクト往復を挟んでも持ち越すための
// 署名付き httpOnly Cookie。署名は cookie-signing.ts（用途ごとに別の署名）。
// ----------------------------------------------------------------

const INVITE_COOKIE_NAME = "anipolis_invite_code";
const INVITE_COOKIE_OPTS = {
	httpOnly: true,
	secure: !dev,
	sameSite: "lax" as const,
	path: "/",
	maxAge: 60 * 60, // 1時間。OAuthの往復とその場の手入力が持てば十分
};

/**
 * 招待コードを署名付き Cookie に保存する。空文字・コードの形でない値なら Cookie を消すだけ。
 * 入力はまだ検証していない文字列なので、招待コードとしてありえないものは署名しない。
 */
export function setInviteCodeCookie(cookies: Cookies, code: string): void {
	const normalized = code.trim();
	if (!isInviteCodeShape(normalized)) {
		cookies.delete(INVITE_COOKIE_NAME, { path: "/" });
		return;
	}

	const secret = getCookieSigningSecret();
	if (!secret) {
		console.error("No signing secret configured for invite code cookie; skipping");
		return;
	}

	cookies.set(
		INVITE_COOKIE_NAME,
		`${normalized}.${signCookiePayload("invite-code", normalized, secret)}`,
		INVITE_COOKIE_OPTS,
	);
}

/** 署名付き Cookie から招待コードを取り出す。改ざん・未署名時は null。 */
export function getInviteCodeCookie(cookies: Cookies): string | null {
	const raw = cookies.get(INVITE_COOKIE_NAME);
	if (!raw) return null;

	const secret = getCookieSigningSecret();
	if (!secret) return null;

	const dotIndex = raw.lastIndexOf(".");
	if (dotIndex <= 0) return null;
	const code = raw.slice(0, dotIndex);
	const signature = raw.slice(dotIndex + 1);
	return verifyCookieSignature("invite-code", code, signature, secret) ? code : null;
}

export function clearInviteCodeCookie(cookies: Cookies): void {
	cookies.delete(INVITE_COOKIE_NAME, { path: "/" });
}
