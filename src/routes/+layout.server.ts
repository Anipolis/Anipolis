import type { ServerLoad } from "@sveltejs/kit";
import { error, redirect } from "@sveltejs/kit";
import { getAssuranceLevel, needsMfaChallenge } from "#lib/server/mfa.ts";
import { getExtraAccounts, setExtraAccounts } from "#lib/server/multi-account.ts";
import {
	getActiveRoomReminders,
	getPendingReportsCount,
	getProfileById,
	getUnreadNotificationCount,
} from "#lib/server/queries.ts";
import type { LinkedAccountSummary, StoredAccount } from "#lib/types.ts";

// 初回オンボーディング誘導を免除するパス（オンボーディング画面自身と認証フロー、
// 登録前にも読めるべき規約・ポリシー・出典・お問い合わせ）
const ONBOARDING_EXEMPT_PREFIXES = ["/onboarding", "/auth", "/terms", "/privacy-policy", "/data-sources", "/contact"];

function isOnboardingExempt(pathname: string): boolean {
	return ONBOARDING_EXEMPT_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export const load: ServerLoad = async ({ locals: { supabase, safeGetSession }, cookies, url, route, depends }) => {
	// クライアント側で認証状態が変わった（例：メール確認リンク着地時のハッシュ
	// トークン検出）ときに invalidate("supabase:auth") でこの load ごと再実行し、
	// session / profile を再取得できるようにする。宣言がないと +layout.ts しか
	// 再実行されず、ここで計算した古い session が使い回されてしまう。
	depends("supabase:auth");
	const { session, user } = await safeGetSession();

	// 二段階認証のコード待ち。ここに来るのはコード入力や規約などの画面だけ（ほかは hooks が /auth/mfa へ回す）。
	// DB はコードを入れるまで何も返さない（migration 212）ので、問い合わせずに返す
	const mfaPending = user ? needsMfaChallenge(await getAssuranceLevel(supabase)) : false;

	const { data: profile, error: profileError } =
		user && !mfaPending ? await getProfileById(supabase, user.id) : { data: null, error: null };

	if (profileError) {
		error(500, "プロフィールの取得に失敗しました");
	}

	// プロフィールがまだない OAuth ユーザーは、公開プロフィールを作成する前に
	// オンボーディングで名前とアイコンを確認してもらう。
	if (user && !profile && !mfaPending && !isOnboardingExempt(url.pathname)) {
		const next = `${url.pathname}${url.search}`;
		redirect(303, `/onboarding?next=${encodeURIComponent(next)}`);
	}

	// 放送通知の生成は migration 070 の pg_cron ジョブ（毎分）に移行済み
	// 通知の既読化は /notifications ページの load でタブ（カテゴリ）単位に行う

	const filteredCookies = cookies.getAll().filter(({ name }) => /^sb-.+-auth-token/.test(name));
	const storedExtraAccounts = getExtraAccounts(cookies);
	let extraAccounts: StoredAccount[] = [];

	if (!user) {
		if (storedExtraAccounts.length > 0) setExtraAccounts(cookies, []);
	} else if (!mfaPending) {
		// コード待ちの間は確かめられないので、覚えているアカウントは Cookie に残したまま画面には出さない
		const nonSelfExtraAccounts = storedExtraAccounts.filter((account) => account.userId !== user.id);
		extraAccounts = nonSelfExtraAccounts;

		if (nonSelfExtraAccounts.length > 0) {
			const linkedUserIds = [...new Set(nonSelfExtraAccounts.map((account) => account.userId))];
			const { data: links, error: linksError } = await supabase
				.from("linked_accounts")
				.select("linked_user_id")
				.eq("owner_user_id", user.id)
				.in("linked_user_id", linkedUserIds);

			if (!linksError) {
				const validLinkedUserIds = new Set(
					(links ?? [])
						.map((link: { linked_user_id?: unknown }) => link.linked_user_id)
						.filter((id: unknown): id is string => typeof id === "string"),
				);
				extraAccounts = nonSelfExtraAccounts.filter((account) => validLinkedUserIds.has(account.userId));
			}
		}

		if (
			extraAccounts.length !== storedExtraAccounts.length ||
			extraAccounts.some((account, index) => account.userId !== storedExtraAccounts[index]?.userId)
		) {
			setExtraAccounts(cookies, extraAccounts);
		}
	}

	// ── 通知カウントを deferred Promise として返す ─────────────────
	// await せずに Promise のまま返すことで SvelteKit のストリーミング機能を
	// 利用し、子ルートの load（page.server.ts）が parent() を await した際に
	// これらのカウント取得を待たずに開始できるようにする。
	// バッジ表示はページコンテンツより後から描画されてよい副次情報のため
	// ストリーミングが適切。
	// ただしストリーミングの応答はステータスを付けられず、エラーのページも 200 になる。
	// 未ログインはカウントが無いので Promise にせず、存在しない URL（route.id が無い）は待ってから返して、
	// 404 などが正しく返るようにする（ログイン中にページの load が 404 にした場合は 200 のまま）
	const unreadNotificationCount = user && !mfaPending ? getUnreadNotificationCount(supabase, user.id) : 0;
	const roomReminders = user && !mfaPending ? getActiveRoomReminders(supabase, user.id) : [];
	const pendingReportsCount = profile?.is_admin ? getPendingReportsCount(supabase) : 0;
	const stream = route.id !== null;
	return {
		session,
		user,
		profile,
		mfaPending,
		cookies: filteredCookies,
		unreadNotificationCount: stream ? unreadNotificationCount : await unreadNotificationCount,
		roomReminders: stream ? roomReminders : await roomReminders,
		pendingReportsCount: stream ? pendingReportsCount : await pendingReportsCount,
		// リフレッシュトークンは画面に渡さない（Cookie の中だけに置く。LinkedAccountSummary のコメント参照）
		extraAccounts: extraAccounts.map(
			({ userId, profile: linkedProfile }): LinkedAccountSummary => ({ userId, profile: linkedProfile }),
		),
	};
};
