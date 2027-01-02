import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "#lib/supabase/database.types.ts";
import { getNotificationFeedPage, getNotificationPage, NOTIFICATION_PAGE_SIZE } from "./queries";

type Result = { data: unknown; error: { message: string } | null };

/** notifications へのクエリで呼ばれたメソッドを記録しつつ、await で result を返す */
function fakeSupabase(result: Result) {
	const calls: { method: string; args: unknown[] }[] = [];
	const chain = Promise.resolve(result) as Promise<Result> & Record<string, (...args: unknown[]) => unknown>;
	for (const method of ["select", "eq", "order", "limit", "in", "or", "lte"]) {
		chain[method] = (...args: unknown[]) => {
			calls.push({ method, args });
			return chain;
		};
	}
	const from = vi.fn((_table: string) => chain);
	const rpc = vi.fn();
	return { client: { from, rpc } as unknown as SupabaseClient<Database>, calls, from, rpc };
}

const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** n が大きいほど古い通知。DB の並び（created_at, id の降順）で返ってくる想定 */
function row(n: number, createdAt = new Date(Date.UTC(2026, 10, 20) - n * 60_000).toISOString()) {
	return {
		id: UUID(1000 - n),
		type: "like",
		post_id: UUID(5000 + n),
		anime_recommendation_id: null,
		broadcast_anime_id: null,
		broadcast_scheduled_at: null,
		broadcast_room_date: null,
		event_id: null,
		activity_id: null,
		collection_id: null,
		read: false,
		created_at: createdAt,
		actor: { username: `u${n}`, display_name: null, avatar_url: null },
		post: { content: `post ${n}`, image_urls: null, anime_id: null, quoted_post_id: null, exchange_share: null },
		recommendation: null,
		broadcast_anime: null,
		event: null,
		activity: null,
	};
}

const rows = (count: number) => Array.from({ length: count }, (_, i) => row(i));

describe("getNotificationPage（#249）", () => {
	it("1ページは50件。（created_at, id）の降順で、続きの有無を見るために1件多く読む", async () => {
		const { client, calls, from } = fakeSupabase({ data: [], error: null });
		await getNotificationPage(client, "me", { types: ["like", "reply"] });
		expect(NOTIFICATION_PAGE_SIZE).toBe(50);
		expect(from.mock.calls.map(([table]) => table)).toEqual(["notifications"]);
		expect(calls).toContainEqual({ method: "eq", args: ["recipient_id", "me"] });
		expect(calls).toContainEqual({ method: "in", args: ["type", ["like", "reply"]] });
		expect(calls.filter((c) => c.method === "order").map((c) => c.args)).toEqual([
			["created_at", { ascending: false }],
			["id", { ascending: false }],
		]);
		expect(calls).toContainEqual({ method: "limit", args: [51] });
		// 先頭のページはカーソルで絞らない
		expect(calls.some((c) => c.method === "or" || c.method === "lte")).toBe(false);
	});

	it("推薦された作品は「種類・時期」を、いいねされたアクティビティはそのときのスコアを付けて返す", async () => {
		const recommended = {
			...row(0),
			type: "anime_recommendation",
			post_id: null,
			post: null,
			anime_recommendation_id: UUID(1),
			recommendation: {
				anime_id: 7,
				anime: { title: "作品A", cover_url: null, type: "TV", season: "2026-spring" },
			},
		};
		const liked = {
			...row(1),
			type: "activity_like",
			post_id: null,
			post: null,
			activity_id: UUID(2),
			activity: { status: "completed", score: 8, anime: { id: 9, title: "作品B", cover_url: null } },
		};
		const { client } = fakeSupabase({ data: [recommended, liked, row(2)], error: null });
		const { notifications } = await getNotificationPage(client, "me");
		expect(notifications[0]).toMatchObject({
			recommendation_anime_id: "7",
			recommendation_anime_meta: "TV・2026年春",
		});
		expect(notifications[1]).toMatchObject({
			activity_anime_id: "9",
			activity_status: "completed",
			activity_score: 8,
		});
		// 作品もアクティビティも付かない通知は、空とスコアなし
		expect(notifications[2]).toMatchObject({ recommendation_anime_meta: "", activity_score: null });
	});

	it("0件なら空で、続きは無い", async () => {
		const { client } = fakeSupabase({ data: [], error: null });
		expect(await getNotificationPage(client, "me")).toEqual({ notifications: [], nextCursor: null });
	});

	it("ちょうど50件なら全部出し、空の続きのページは作らない", async () => {
		const { client } = fakeSupabase({ data: rows(50), error: null });
		const page = await getNotificationPage(client, "me");
		expect(page.notifications).toHaveLength(50);
		expect(page.nextCursor).toBeNull();
	});

	it("51件以上なら50件だけ出し、50件目を続きの目印にする", async () => {
		const data = rows(51);
		const { client } = fakeSupabase({ data, error: null });
		const page = await getNotificationPage(client, "me");
		expect(page.notifications).toHaveLength(50);
		expect(page.notifications.map((n) => n.id)).not.toContain(data[50]?.id);
		expect(page.nextCursor).toEqual({ createdAt: data[49]?.created_at, id: data[49]?.id });
	});

	it("カーソルがあれば、その行より前だけを読む。同じ時刻の行は id で区切る", async () => {
		const sameTime = "2026-11-20T00:00:00.123456+00:00";
		const { client, calls } = fakeSupabase({ data: [], error: null });
		await getNotificationPage(client, "me", { cursor: { createdAt: sameTime, id: UUID(7) } });
		expect(calls).toContainEqual({ method: "lte", args: ["created_at", sameTime] });
		expect(calls).toContainEqual({
			method: "or",
			args: [`created_at.lt.${sameTime},and(created_at.eq.${sameTime},id.lt.${UUID(7)})`],
		});
	});

	it("同じ時刻の行がページの境目をまたいでも、目印は時刻と id の組なので続きで重複も欠落もしない", async () => {
		const sameTime = "2026-11-20T00:00:00+00:00";
		// 3件とも同じ時刻。limit 2 なら2件目（id の大きい順で2番目）が目印になる
		const data = [row(1, sameTime), row(2, sameTime), row(3, sameTime)];
		const { client } = fakeSupabase({ data, error: null });
		const page = await getNotificationPage(client, "me", { limit: 2 });
		expect(page.notifications.map((n) => n.id)).toEqual([data[0]?.id, data[1]?.id]);
		expect(page.nextCursor).toEqual({ createdAt: sameTime, id: data[1]?.id });

		const next = fakeSupabase({ data: [data[2]], error: null });
		const nextPage = await getNotificationPage(next.client, "me", {
			limit: 2,
			cursor: page.nextCursor ?? undefined,
		});
		expect(nextPage.notifications.map((n) => n.id)).toEqual([data[2]?.id]);
		expect(nextPage.nextCursor).toBeNull();
		expect(next.calls).toContainEqual({
			method: "or",
			args: [`created_at.lt.${sameTime},and(created_at.eq.${sameTime},id.lt.${data[1]?.id})`],
		});
	});

	it("読めない投稿（削除・非表示）への通知も捨てずに数えるので、ページの件数はぶれない", async () => {
		const data = rows(51).map((r, i) => (i % 3 === 0 ? { ...r, post: null } : r));
		const { client } = fakeSupabase({ data, error: null });
		const page = await getNotificationPage(client, "me");
		expect(page.notifications).toHaveLength(50);
		expect(page.notifications.filter((n) => !n.post_available).length).toBeGreaterThan(0);
		expect(page.nextCursor).toEqual({ createdAt: data[49]?.created_at, id: data[49]?.id });
	});

	it("取得に失敗したら投げる（空の一覧と見せない）", async () => {
		const { client } = fakeSupabase({ data: null, error: { message: "boom" } });
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		await expect(getNotificationPage(client, "me")).rejects.toThrow();
		log.mockRestore();
	});
});

/** from() を呼ぶたびに、results を順に返すクエリを作る（ページ → まとめ → ページ … の順） */
function sequentialSupabase(results: Result[]) {
	const queries: { method: string; args: unknown[] }[][] = [];
	const from = vi.fn((_table: string) => {
		const calls: { method: string; args: unknown[] }[] = [];
		queries.push(calls);
		const result = results.shift() ?? { data: [], error: null };
		const chain = Promise.resolve(result) as Promise<Result> & Record<string, (...args: unknown[]) => unknown>;
		for (const method of ["select", "eq", "order", "limit", "in", "or", "lte", "range"]) {
			chain[method] = (...args: unknown[]) => {
				calls.push({ method, args });
				return chain;
			};
		}
		return chain;
	});
	return { client: { from, rpc: vi.fn() } as unknown as SupabaseClient<Database>, from, queries };
}

function activityLikeRow(n: number, activityId: string) {
	return { ...row(n), type: "activity_like", post_id: null, post: null, activity_id: activityId };
}

describe("getNotificationFeedPage（#664）", () => {
	it("同じ記録へのいいねは、一番新しい通知の位置に1件だけ出し、ページをまたいだ人数を数える", async () => {
		const page = [activityLikeRow(0, "a"), ...rows(30).slice(1), activityLikeRow(30, "a")];
		const { client, queries } = sequentialSupabase([
			{ data: page, error: null },
			// 記録 a へのいいねは、このページの2件と、次のページ以降の1件
			{
				data: [
					{ id: page[0]?.id, activity_id: "a", actor_id: "u0" },
					{ id: page[30]?.id, activity_id: "a", actor_id: "u30" },
					{ id: UUID(1), activity_id: "a", actor_id: "u99" },
				],
				error: null,
			},
		]);
		const result = await getNotificationFeedPage(client, "me");
		const likes = result.notifications.filter((n) => n.type === "activity_like");
		expect(likes.map((n) => [n.id, n.activity_like_others])).toEqual([[page[0]?.id, 2]]);
		// まとめは自分宛ての、この記録へのいいねだけを読む
		expect(queries[1]).toContainEqual({ method: "eq", args: ["recipient_id", "me"] });
		expect(queries[1]).toContainEqual({ method: "eq", args: ["type", "activity_like"] });
		expect(queries[1]).toContainEqual({ method: "in", args: ["activity_id", ["a"]] });
	});

	it("前のページでまとめた記録のいいねは出さず、表示が少なければ続きを取り足す", async () => {
		// 2ページ目: 51件のうち先頭50件がすべて、前のページでまとめた記録 a へのいいね
		const older = Array.from({ length: 51 }, (_, i) => activityLikeRow(100 + i, "a"));
		const rest = Array.from({ length: 10 }, (_, i) => row(200 + i));
		const { client, from } = sequentialSupabase([
			{ data: older, error: null },
			{ data: [{ id: "head-on-earlier-page", activity_id: "a", actor_id: "u-head" }], error: null },
			{ data: rest, error: null },
		]);
		const cursor = { createdAt: "2026-11-19T00:00:00+00:00", id: UUID(5) };
		const result = await getNotificationFeedPage(client, "me", { cursor });
		expect(result.notifications.some((n) => n.type === "activity_like")).toBe(false);
		expect(result.notifications.map((n) => n.id)).toEqual(rest.map((r) => r.id));
		// 取り足したページで続きが終わった
		expect(result.nextCursor).toBeNull();
		expect(from).toHaveBeenCalledTimes(3);
	});

	it("取り足しは最大3回まで。続きの目印は最後に読んだページのもの", async () => {
		const pageOf = (start: number) => Array.from({ length: 51 }, (_, i) => activityLikeRow(start + i, "a"));
		const head = { data: [{ id: "head-on-earlier-page", activity_id: "a", actor_id: "u-head" }], error: null };
		const pages = [pageOf(0), pageOf(100), pageOf(200), pageOf(300), pageOf(400)];
		const { client, from } = sequentialSupabase(pages.flatMap((data) => [{ data, error: null }, head]));
		const result = await getNotificationFeedPage(client, "me");
		expect(result.notifications).toEqual([]);
		// 最初の1回 + 取り足し3回（ページとまとめで2回ずつ）
		expect(from).toHaveBeenCalledTimes(8);
		const lastRead = pages[3]?.[49];
		expect(result.nextCursor).toEqual({ createdAt: lastRead?.created_at, id: lastRead?.id });
	});

	it("まとめを読めなくても一覧は出す（そのページの中でまとめる）", async () => {
		const page = [activityLikeRow(0, "a"), activityLikeRow(1, "a"), row(2)];
		const { client } = sequentialSupabase([
			{ data: page, error: null },
			{ data: null, error: { message: "boom" } },
		]);
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const result = await getNotificationFeedPage(client, "me");
		log.mockRestore();
		expect(result.notifications.map((n) => [n.id, n.activity_like_others ?? null])).toEqual([
			[page[0]?.id, 1],
			[page[2]?.id, null],
		]);
	});

	it("いいねが1000件を超える記録も、1000件ずつ読み進めて全員を数える", async () => {
		const page = [activityLikeRow(0, "a")];
		const likes = (start: number, count: number) =>
			Array.from({ length: count }, (_, i) => ({
				id: i === 0 && start === 0 ? page[0]?.id : `like-${start + i}`,
				activity_id: "a",
				actor_id: `u${start + i}`,
			}));
		const { client, queries } = sequentialSupabase([
			{ data: page, error: null },
			{ data: likes(0, 1000), error: null },
			{ data: likes(1000, 1), error: null },
		]);
		const result = await getNotificationFeedPage(client, "me");
		expect(result.notifications.map((n) => n.activity_like_others)).toEqual([1000]);
		expect(queries[1]).toContainEqual({ method: "range", args: [0, 999] });
		expect(queries[2]).toContainEqual({ method: "range", args: [1000, 1999] });
	});
});
