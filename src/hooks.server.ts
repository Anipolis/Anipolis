import { createServerClient } from "@supabase/ssr";
import { json, redirect } from "@sveltejs/kit";
import type { Handle } from "@sveltejs/kit/hooks";
import { analyticsRegion } from "#lib/analytics.ts";
import { MFA_REQUIRED_CODE } from "#lib/mfa-required.ts";
import { isAnalyticsProxyPath, proxyAnalyticsRequest } from "#lib/server/analytics-proxy.ts";
import { isBetaGateEnabled, isBetaMember } from "#lib/server/discord.ts";
import { getAssuranceLevel, isAdminMfaRequired, isMfaExemptPath, needsMfaChallenge } from "#lib/server/mfa.ts";
import { isAdminAccount } from "#lib/server/queries.ts";
import { isApiRateLimited } from "#lib/server/rate-limit.ts";
import { isViewerIndependentRoute } from "#lib/server/shared-cache.ts";
import { supabaseTarget } from "#lib/supabase-target.ts";
import { dev } from "$app/env";
import {
	PUBLIC_ANIPOLIS_ENV,
	PUBLIC_POSTHOG_REGION,
	PUBLIC_SUPABASE_ANON_KEY,
	PUBLIC_SUPABASE_PUBLISHABLE_KEY,
	PUBLIC_SUPABASE_URL,
} from "$app/env/public";

// クローズドβ：これらのプレフィックス配下は未資格ユーザーでもアクセス可
// 規約・ポリシー・出典は、参加資格のないログインユーザーも登録前に読めるようにする
const PUBLIC_PATH_PREFIXES = ["/auth", "/terms", "/privacy-policy", "/data-sources", "/contact"];

function isPublicPath(pathname: string): boolean {
	return PUBLIC_PATH_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export const handle: Handle = async ({ event, resolve }) => {
	// 計測（PostHog）の中継。ログインやβの確認より前に、そのまま PostHog へ渡す
	if (isAnalyticsProxyPath(event.url.pathname)) {
		let clientAddress: string | null = null;
		try {
			clientAddress = event.getClientAddress();
		} catch {
			// アドレスを取得できないアダプターでは付けない
		}
		return proxyAnalyticsRequest(event.request, event.url, analyticsRegion(PUBLIC_POSTHOG_REGION), clientAddress);
	}

	const supabaseUrl = PUBLIC_SUPABASE_URL;
	const supabaseKey = PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? PUBLIC_SUPABASE_ANON_KEY;
	if (!supabaseUrl || !supabaseKey) throw new Error("Supabase public environment variables are not configured");
	// ステージングのつもり（.env.staging）で本番につながっていたら、書き込む前に止める
	if (dev && PUBLIC_ANIPOLIS_ENV === "staging" && supabaseTarget(supabaseUrl, "staging") === "production") {
		throw new Error(".env.staging の PUBLIC_SUPABASE_URL が本番を指しています。ステージングの値に直してください");
	}

	if (event.url.pathname.startsWith("/api/")) {
		let clientKey = "unknown";
		try {
			clientKey = event.getClientAddress();
		} catch {
			// アドレスを取得できないアダプターでは共有バケットにフォールバック
		}
		if (isApiRateLimited(event.url.pathname, event.request.method, clientKey)) {
			return json({ message: "リクエストが多すぎます。しばらく待ってからお試しください" }, { status: 429 });
		}
	}

	event.locals.supabase = createServerClient(supabaseUrl, supabaseKey, {
		cookies: {
			getAll() {
				return event.cookies.getAll();
			},
			setAll(cookiesToSet: { name: string; value: string; options: Parameters<typeof event.cookies.set>[2] }[]) {
				cookiesToSet.forEach(({ name, value, options }) => {
					event.cookies.set(name, value, { ...options, path: "/" });
				});
			},
		},
	});

	// 同一リクエスト内でのPromiseキャッシュ（layout + page の両方で呼ばれても Auth リクエストは1回）
	let _sessionPromise: ReturnType<typeof computeSession> | undefined;
	const computeSession = async () => {
		const {
			data: { user },
			error,
		} = await event.locals.supabase.auth.getUser();

		if (error || !user) return { session: null, user: null };

		// getSession() is called after getUser() validation; session.user must not be trusted directly
		const {
			data: { session },
		} = await event.locals.supabase.auth.getSession();

		return { session, user };
	};
	event.locals.safeGetSession = () => {
		_sessionPromise ??= computeSession();
		return _sessionPromise;
	};

	// 閲覧者によらない応答を返すルート（作品検索・共有用カード・カタログ、#722）は、ログインの確認をしない。
	// 未ログインでも読める公開のデータだけを、cookie を持たないクライアントで読んで返す。ここでセッションを
	// 確かめると、トークンの更新で `Set-Cookie` が付き、共有キャッシュに入れてよいはずの応答に載ってしまう
	const viewerIndependent = isViewerIndependentRoute(event.route.id);

	// クローズドβ：所属検証済み（app_metadata.beta_member）でないログインユーザーを遮断する。
	// 未ログインユーザーや公開パス（/auth・規約類）は対象外。検証は /auth/callback で1度だけ行う。
	// PUBLIC_CLOSED_BETA を無効にするとこのゲートごと外れる（β終了時の締め出し防止）。
	if (isBetaGateEnabled() && event.route.id && !viewerIndependent && !isPublicPath(event.url.pathname)) {
		const { user } = await event.locals.safeGetSession();
		if (user && !isBetaMember(user)) {
			redirect(303, "/auth?error=not_member");
		}
	}

	// 二段階認証: 設定済みの人は、コードを入れるまで /auth/mfa に回す。
	// 管理者は二段階認証を済ませたログインでないと管理画面に入れない（設定がまだなら設定画面へ案内する）。
	// 管理者への要求は ADMIN_MFA_REQUIRED=true のときだけ
	if (event.route.id && !viewerIndependent && !isMfaExemptPath(event.url.pathname)) {
		const { user } = await event.locals.safeGetSession();
		if (user) {
			const level = await getAssuranceLevel(event.locals.supabase);
			const here = `${event.url.pathname}${event.url.search}`;
			if (needsMfaChallenge(level)) {
				// API は画面ではないので、コード入力へ回さずに断る（fetch が行き先の HTML を受け取ってしまうため）
				if (event.url.pathname.startsWith("/api/")) {
					return json(
						{ code: MFA_REQUIRED_CODE, message: "二段階認証のコードを入力してください" },
						{ status: 403 },
					);
				}
				redirect(303, `/auth/mfa?next=${encodeURIComponent(here)}`);
			}
			const inAdmin = event.url.pathname === "/admin" || event.url.pathname.startsWith("/admin/");
			if (
				inAdmin &&
				isAdminMfaRequired() &&
				level.current !== "aal2" &&
				(await isAdminAccount(event.locals.supabase, user.id))
			) {
				redirect(303, `/settings/security?required=admin&next=${encodeURIComponent(here)}`);
			}
		}
	}

	return resolve(event, {
		filterSerializedResponseHeaders(name) {
			return name === "content-range" || name === "x-supabase-api-version";
		},
	});
};
