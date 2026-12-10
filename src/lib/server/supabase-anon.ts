import { createClient } from "@supabase/supabase-js";
import type { Database } from "#lib/supabase/database.types.ts";
import { PUBLIC_SUPABASE_ANON_KEY, PUBLIC_SUPABASE_PUBLISHABLE_KEY, PUBLIC_SUPABASE_URL } from "$app/env/public";

/**
 * cookie を持たない（誰としてもログインしていない）Supabase クライアント。
 * 共有キャッシュに入れる応答など、閲覧者によって中身が変わってはいけない読み込みに使う（#722）。
 * リクエストごとのクライアント（locals.supabase）で読むと、RLS が閲覧者を見て結果を変える
 * （例: 管理者には、管理者が非表示にした作品も返る）。
 */
export function createAnonClient() {
	const key = PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? PUBLIC_SUPABASE_ANON_KEY;
	if (!PUBLIC_SUPABASE_URL || !key) throw new Error("Supabase public environment variables are not configured");
	return createClient<Database>(PUBLIC_SUPABASE_URL, key, {
		auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
	});
}
