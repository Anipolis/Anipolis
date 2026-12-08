import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "#lib/supabase/database.types.ts";
import { ADMIN_MFA_REQUIRED } from "$app/env/private";

/**
 * 二段階認証（認証アプリの 6 桁のコード、TOTP）。Supabase Auth の MFA を使う。
 *
 * - 管理者は二段階認証を済ませたログイン（aal2）でだけ管理者として扱う（isAdminUser・migration 177）。
 *   ADMIN_MFA_REQUIRED=true のときだけ。管理者全員の設定が済むまではオフにしておく
 * - 二段階認証を設定した人は、パスワードや Discord などでログインしたあと /auth/mfa でコードを入れる
 */

export type AssuranceLevel = "aal1" | "aal2" | null;

/**
 * 管理者に二段階認証を求めるか。オンにする順番: 管理者全員が /settings/security で設定 →
 * このスイッチを true → migration 177 を適用（177 が先だと DB で管理者の権限が使えなくなる）
 */
export function isAdminMfaRequired(): boolean {
	return ADMIN_MFA_REQUIRED === "true";
}

/**
 * 今のログインの確かさ（current）と、設定済みの認証で上げられる上限（next）。
 * current は getUser() で検証済みのアクセストークンから読む（hooks の safeGetSession の後で呼ぶ）。
 *
 * next はログインしたときに Cookie へ入ったユーザー情報から読む。別の端末で二段階認証を設定しても
 * 古いままにはならない: 設定を確かめた時点で、Supabase Auth がその人のほかのログインを切る（docs/mfa.md）
 */
export async function getAssuranceLevel(
	supabase: SupabaseClient<Database>,
): Promise<{ current: AssuranceLevel; next: AssuranceLevel }> {
	const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
	if (error || !data) return { current: null, next: null };
	return { current: toLevel(data.currentLevel), next: toLevel(data.nextLevel) };
}

function toLevel(value: string | null): AssuranceLevel {
	return value === "aal1" || value === "aal2" ? value : null;
}

/** 二段階認証を設定しているのに、まだコードを入れていないログインか */
export function needsMfaChallenge(level: { current: AssuranceLevel; next: AssuranceLevel }): boolean {
	return level.next === "aal2" && level.current !== "aal2";
}

/**
 * 二段階認証を求めない画面（ログイン・コード入力・規約など）。ここ以外の画面はコードを入れるまで /auth/mfa に回す。
 * /api は免除しない（hooks が 403 で断る）。DB はコード待ちのログインに何も返さない（migration 212）が、
 * サーバーが service role で行う処理（画像の URL 発行・アップロード・パスキーの登録）は DB の判定を通らないので、ここで止める
 */
const MFA_EXEMPT_PREFIXES = ["/auth", "/terms", "/privacy-policy", "/data-sources", "/contact"];

export function isMfaExemptPath(pathname: string): boolean {
	return MFA_EXEMPT_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** 6 桁のコード。全角数字や空白を入れても通す */
export function normalizeTotpCode(raw: FormDataEntryValue | null): string {
	return (typeof raw === "string" ? raw : "")
		.replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0))
		.replace(/\s/g, "");
}

export function isTotpCodeShape(code: string): boolean {
	return /^\d{6}$/.test(code);
}
