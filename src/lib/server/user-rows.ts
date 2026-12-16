import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "#lib/supabase/database.types.ts";
import type { FollowState } from "#lib/types.ts";

/** in 句に並べる ID の上限（URL が長くなりすぎないように分けて読む） */
const ID_CHUNK = 100;

function chunk<T>(items: T[], size: number): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
	return chunks;
}

/**
 * 人の一覧の「フォローする」ボタン用に、見ている人から見た各ユーザーとの関係を読む。
 * 自分自身は入れない。ログインしていないとき・読めなかったときは null を返す（ボタンを出さない）。
 * 読めなかったのに「フォローする」と出すと、もうフォローしている相手にも出てしまう
 */
export async function getViewerFollowStates(
	supabase: SupabaseClient<Database>,
	viewerId: string | null,
	userIds: readonly string[],
): Promise<Map<string, FollowState> | null> {
	if (!viewerId) return null;
	const ids = [...new Set(userIds)].filter((id) => id !== viewerId);
	const states = new Map<string, FollowState>(ids.map((id) => [id, "none"]));

	for (const part of chunk(ids, ID_CHUNK)) {
		const [follows, requests] = await Promise.all([
			supabase.from("follows").select("following_id").eq("follower_id", viewerId).in("following_id", part),
			supabase.from("follow_requests").select("target_id").eq("requester_id", viewerId).in("target_id", part),
		]);
		if (follows.error || requests.error) {
			console.error("[user-rows] follow state query failed:", follows.error ?? requests.error);
			return null;
		}
		for (const row of requests.data ?? []) states.set(row.target_id, "pending");
		for (const row of follows.data ?? []) states.set(row.following_id, "followed");
	}
	return states;
}

/** 一覧の各ユーザーに、見ている人から見たフォローの関係（follow_state）を足す */
export async function attachFollowStates<T>(
	supabase: SupabaseClient<Database>,
	viewerId: string | null,
	users: T[],
	idOf: (user: T) => string,
): Promise<(T & { follow_state: FollowState | null })[]> {
	const states = await getViewerFollowStates(supabase, viewerId, users.map(idOf));
	return users.map((user) => ({ ...user, follow_state: states?.get(idOf(user)) ?? null }));
}

/**
 * 自己紹介を持たずに届く一覧（いいね・リポストした人の RPC）に、自己紹介を足す。
 * 読めなかったときは自己紹介なしで返す（一覧そのものは出す）
 */
export async function attachBios<T>(
	supabase: SupabaseClient<Database>,
	users: T[],
	idOf: (user: T) => string,
): Promise<(T & { bio: string | null })[]> {
	const bios = new Map<string, string | null>();
	for (const part of chunk([...new Set(users.map(idOf))], ID_CHUNK)) {
		const { data, error } = await supabase.from("profiles").select("id, bio").in("id", part);
		if (error) {
			console.error("[user-rows] bio query failed:", error);
			break;
		}
		for (const row of data ?? []) bios.set(row.id, row.bio);
	}
	return users.map((user) => ({ ...user, bio: bios.get(idOf(user)) ?? null }));
}
