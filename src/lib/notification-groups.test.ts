import { describe, expect, it } from "vitest";
import { collapseActivityLikes, summarizeActivityLikeGroups } from "./notification-groups";
import type { Notification } from "./types";

function notif(id: string, type: Notification["type"], activityId: string | null = null): Notification {
	return { id, type, activity_id: activityId } as Notification;
}

const shown = (list: Notification[]) => list.map((n) => [n.id, n.activity_like_others ?? null]);

describe("summarizeActivityLikeGroups（#664）", () => {
	it("記録ごとに一番新しい通知と、いいねした人の数（同じ人は1人）を出す", () => {
		const groups = summarizeActivityLikeGroups([
			{ id: "n1", activity_id: "a", actor_id: "u1" },
			{ id: "n2", activity_id: "b", actor_id: "u2" },
			{ id: "n3", activity_id: "a", actor_id: "u3" },
			{ id: "n4", activity_id: "a", actor_id: "u1" },
		]);
		expect(groups.get("a")).toEqual({ headId: "n1", actorCount: 2 });
		expect(groups.get("b")).toEqual({ headId: "n2", actorCount: 1 });
	});
});

describe("collapseActivityLikes（#664）", () => {
	it("同じ記録へのいいねは一番新しい1件にまとめ、ページをまたいだ全員で数える。ほかの通知はそのまま", () => {
		const groups = summarizeActivityLikeGroups([
			{ id: "1", activity_id: "a", actor_id: "u1" },
			{ id: "3", activity_id: "b", actor_id: "u3" },
			{ id: "4", activity_id: "a", actor_id: "u4" },
			// 次のページにある、同じ記録へのいいね
			{ id: "99", activity_id: "a", actor_id: "u9" },
		]);
		const list = collapseActivityLikes(
			[
				notif("1", "activity_like", "a"),
				notif("2", "like"),
				notif("3", "activity_like", "b"),
				notif("4", "activity_like", "a"),
			],
			groups,
		);
		expect(shown(list)).toEqual([
			["1", 2],
			["2", null],
			["3", 0],
		]);
	});

	it("一番新しいいいねが前のページにある記録は、次のページでもう出さない（同じまとめが2件にならない）", () => {
		const groups = summarizeActivityLikeGroups([
			{ id: "1", activity_id: "a", actor_id: "u1" },
			{ id: "60", activity_id: "a", actor_id: "u2" },
		]);
		// 2ページ目: 60 は前のページの 1 にまとめて数えてある
		const list = collapseActivityLikes([notif("59", "like"), notif("60", "activity_like", "a")], groups);
		expect(shown(list)).toEqual([["59", null]]);
	});

	it("まとめを取れなかった記録は、そのページの中でまとめる", () => {
		const list = collapseActivityLikes(
			[notif("1", "activity_like", "a"), notif("2", "activity_like", "a"), notif("3", "activity_like", "a")],
			new Map(),
		);
		expect(shown(list)).toEqual([["1", 2]]);
	});
});
