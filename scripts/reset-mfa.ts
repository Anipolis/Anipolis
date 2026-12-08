import { createClient } from "@supabase/supabase-js";

// 二段階認証を解除する。認証アプリを失くしてログインできなくなった人を戻すためのもの（docs/mfa.md）。
// DB はコードを入れるまで何も返さない（migration 212）ので、失くした本人には何もできない。
//
//   pnpm mfa:reset -- <ユーザー名 または ユーザー ID>            # 確認だけ（解除しない）
//   pnpm mfa:reset -- <ユーザー名 または ユーザー ID> --apply    # 解除する
//
// 本番（.env）につなぐ。ステージングで試すときは
//   node --env-file=.env.staging --experimental-strip-types scripts/reset-mfa.ts <...>
//
// 解除すると、その人はパスワード（や Discord など）だけでログインできるようになる。
// 本人からの依頼であることを確かめてから流し、済んだら本人に設定し直してもらう。

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const target = args.find((arg) => !arg.startsWith("--"));
if (!target) throw new Error("ユーザー名かユーザー ID を指定してください: pnpm mfa:reset -- <ユーザー名>");

const supabaseUrl = process.env["PUBLIC_SUPABASE_URL"] ?? process.env["SUPABASE_URL"];
const secretKey = process.env["SUPABASE_SECRET_KEY"] ?? process.env["SUPABASE_SERVICE_ROLE_KEY"];
if (!supabaseUrl || !secretKey) {
	throw new Error(
		"Set PUBLIC_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY).",
	);
}
const supabase = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });

let userId = target;
if (!UUID_RE.test(target)) {
	const { data: profile, error } = await supabase
		.from("profiles")
		.select("id, username")
		.eq("username", target.replace(/^@/, ""))
		.maybeSingle();
	if (error) throw new Error(error.message);
	if (!profile) throw new Error(`ユーザー名 ${target} のアカウントが見つかりません`);
	userId = profile.id;
}

const { data, error: listError } = await supabase.auth.admin.mfa.listFactors({ userId });
if (listError) throw new Error(listError.message);
const factors = data?.factors ?? [];

console.log(`${apply ? "APPLY" : "DRY RUN"}: ${new URL(supabaseUrl).host} / user ${userId}`);
if (factors.length === 0) {
	console.log("二段階認証は設定されていません。");
} else {
	for (const factor of factors) {
		console.log(`- ${factor.factor_type} ${factor.status} (登録 ${factor.created_at}) ${factor.id}`);
		if (!apply) continue;
		const { error } = await supabase.auth.admin.mfa.deleteFactor({ userId, id: factor.id });
		if (error) throw new Error(`解除できませんでした: ${error.message}`);
		console.log("  解除しました");
	}
	if (!apply) console.log("解除するには --apply を付けて流してください。");
}
