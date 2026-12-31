import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "#lib/supabase/database.types.ts";
import { followAction, setFollow } from "./actions.ts";
import { attachBios, attachFollowStates, getViewerFollowStates } from "./user-rows.ts";

type Result = { data: unknown; error: { message: string } | null };

/** 表ごとに決めた結果を返す。書き込み（insert・delete）は "表.insert" の結果を返し、呼ばれたかも数える */
function fakeSupabase(results: Record<string, Result>) {
	const writes: string[] = [];
	const from = vi.fn((table: string) => {
		const result = results[table] ?? { data: [], error: null };
		const chain = Promise.resolve(result) as Promise<Result> & Record<string, (...args: unknown[]) => unknown>;
		for (const method of ["select", "eq", "in"]) chain[method] = () => chain;
		chain["maybeSingle"] = () => {
			const rows = Array.isArray(result.data) ? result.data : [];
			return Promise.resolve({ data: rows[0] ?? null, error: result.error });
		};
		for (const method of ["insert", "delete"]) {
			chain[method] = () => {
				writes.push(`${table}.${method}`);
				const written = Promise.resolve(
					results[`${table}.${method}`] ?? { data: null, error: null },
				) as Promise<Result> & Record<string, () => unknown>;
				written["eq"] = () => written;
				return written;
			};
		}
		return chain;
	});
	// ブロックの関係は無い（is_blocked_between）
	const rpc = vi.fn(async () => ({ data: false, error: null }));
	return { client: { from, rpc } as unknown as SupabaseClient<Database>, from, writes };
}

describe("getViewerFollowStates", () => {
	it("ログインしていないときは null（ボタンを出さない）で、何も読まない", async () => {
		const { client, from } = fakeSupabase({});
		expect(await getViewerFollowStates(client, null, ["a"])).toBeNull();
		expect(from).not.toHaveBeenCalled();
	});

	it("フォロー中・申請中・どちらでもないを分け、自分自身は入れない", async () => {
		const { client } = fakeSupabase({
			follows: { data: [{ following_id: "a" }], error: null },
			follow_requests: { data: [{ target_id: "b" }], error: null },
		});
		const states = await getViewerFollowStates(client, "me", ["a", "b", "c", "me"]);
		expect(Object.fromEntries(states ?? [])).toEqual({ a: "followed", b: "pending", c: "none" });
	});

	it("読めなかったときは null（フォロー中の相手に「フォローする」を出さない）", async () => {
		const { client } = fakeSupabase({ follows: { data: null, error: { message: "boom" } } });
		vi.spyOn(console, "error").mockImplementation(() => {});
		expect(await getViewerFollowStates(client, "me", ["a"])).toBeNull();
	});
});

describe("attachFollowStates / attachBios", () => {
	it("自分の行と、ログインしていないときの行は follow_state が null", async () => {
		const { client } = fakeSupabase({ follows: { data: [{ following_id: "a" }], error: null } });
		const users = [{ id: "a" }, { id: "me" }];
		expect(await attachFollowStates(client, "me", users, (user) => user.id)).toEqual([
			{ id: "a", follow_state: "followed" },
			{ id: "me", follow_state: null },
		]);
		expect(await attachFollowStates(client, null, users, (user) => user.id)).toEqual([
			{ id: "a", follow_state: null },
			{ id: "me", follow_state: null },
		]);
	});

	it("自己紹介を足し、読めなかったときは自己紹介なしで一覧を返す", async () => {
		const ok = fakeSupabase({ profiles: { data: [{ id: "a", bio: "はじめまして" }], error: null } });
		expect(await attachBios(ok.client, [{ user_id: "a" }, { user_id: "b" }], (user) => user.user_id)).toEqual([
			{ user_id: "a", bio: "はじめまして" },
			{ user_id: "b", bio: null },
		]);
		const failed = fakeSupabase({ profiles: { data: null, error: { message: "boom" } } });
		vi.spyOn(console, "error").mockImplementation(() => {});
		expect(await attachBios(failed.client, [{ user_id: "a" }], (user) => user.user_id)).toEqual([
			{ user_id: "a", bio: null },
		]);
	});
});

describe("setFollow（一覧の「フォローする」ボタン）", () => {
	it("もうフォローしている相手を「フォローする」で外さない", async () => {
		const { client, writes } = fakeSupabase({ follows: { data: [{ follower_id: "me" }], error: null } });
		expect(await setFollow(client, "me", "a", true)).toEqual({ followed: true, requestStatus: "none" });
		expect(writes).toEqual([]);
	});

	it("申請中の相手への申請を「フォローする」で取り消さない", async () => {
		const { client, writes } = fakeSupabase({
			follow_requests: { data: [{ requester_id: "me" }], error: null },
			profiles: { data: [{ id: "a", is_private: true }], error: null },
		});
		expect(await setFollow(client, "me", "a", true)).toEqual({ followed: false, requestStatus: "pending" });
		expect(writes).toEqual([]);
	});

	it("「申請中」を押したら申請だけを消す。消せなかったら失敗を返す", async () => {
		const pending = { follow_requests: { data: [{ requester_id: "me" }], error: null } };
		const cancel = fakeSupabase(pending);
		expect(await setFollow(cancel.client, "me", "a", false)).toEqual({ followed: false, requestStatus: "none" });
		expect(cancel.writes).toEqual(["follow_requests.delete"]);

		const failed = fakeSupabase({
			...pending,
			"follow_requests.delete": { data: null, error: { message: "boom" } },
		});
		expect(await setFollow(failed.client, "me", "a", false)).toMatchObject({ status: 500 });
	});

	it("フォローしていない相手を「解除」でフォローしない", async () => {
		const { client, writes } = fakeSupabase({});
		expect(await setFollow(client, "me", "a", false)).toEqual({ followed: false, requestStatus: "none" });
		expect(writes).toEqual([]);
	});

	it("フォローは足すだけ・解除は消すだけ（切り替えない）", async () => {
		const target = { profiles: { data: [{ id: "a", is_private: false }], error: null } };
		const follow = fakeSupabase(target);
		expect(await setFollow(follow.client, "me", "a", true)).toEqual({ followed: true, requestStatus: "none" });
		expect(follow.writes).toEqual(["follows.insert"]);

		const unfollow = fakeSupabase({ ...target, follows: { data: [{ follower_id: "me" }], error: null } });
		expect(await setFollow(unfollow.client, "me", "a", false)).toEqual({ followed: false, requestStatus: "none" });
		expect(unfollow.writes).toEqual(["follows.delete"]);
	});

	it("確認のあとに別の画面で同じフォローが済んでいても、フォロー中として返し、消さない", async () => {
		const { client, writes } = fakeSupabase({
			profiles: { data: [{ id: "a", is_private: false }], error: null },
			"follows.insert": { data: null, error: { message: "duplicate key", code: "23505" } as { message: string } },
		});
		expect(await setFollow(client, "me", "a", true)).toEqual({ followed: true, requestStatus: "none" });
		expect(writes).toEqual(["follows.insert"]);
	});

	it("鍵アカウントには申請を足す", async () => {
		const { client, writes } = fakeSupabase({ profiles: { data: [{ id: "a", is_private: true }], error: null } });
		expect(await setFollow(client, "me", "a", true)).toEqual({ followed: false, requestStatus: "pending" });
		expect(writes).toEqual(["follow_requests.insert"]);
	});

	it("自分自身と、状態を読めなかったときは失敗を返す", async () => {
		const { client } = fakeSupabase({ follows: { data: null, error: { message: "boom" } } });
		expect(await setFollow(client, "me", "me", true)).toMatchObject({ status: 400 });
		expect(await setFollow(client, "me", "a", true)).toMatchObject({ status: 500 });
	});
});

describe("followAction（プロフィールとおすすめのボタン）", () => {
	function post(fields: Record<string, string>) {
		const body = new FormData();
		for (const [name, value] of Object.entries(fields)) body.set(name, value);
		return new Request("http://localhost/profile/a?/follow", { method: "POST", body });
	}

	it("「申請中」を押す前に相手が申請を消していても、申請し直さない", async () => {
		const { client, writes } = fakeSupabase({ profiles: { data: [{ id: "a", is_private: true }], error: null } });
		expect(await followAction(post({ target_id: "a", follow: "0" }), client, "me")).toEqual({
			followed: false,
			requestStatus: "none",
		});
		expect(writes).toEqual([]);
	});

	it("どうしたいかが付いていなければ、何も書き込まない", async () => {
		const { client, writes } = fakeSupabase({ profiles: { data: [{ id: "a", is_private: false }], error: null } });
		expect(await followAction(post({ target_id: "a" }), client, "me")).toMatchObject({ status: 400 });
		expect(writes).toEqual([]);
	});
});
