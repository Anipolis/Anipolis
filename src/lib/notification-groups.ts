import type { Notification } from "#lib/types.ts";

/** アクティビティへのいいね（181）の、記録ごとのまとめ。通知のページをまたいで数える（#664） */
export interface ActivityLikeGroup {
	/** その記録へのいいねで一番新しい通知。まとめはこの通知の位置に1件だけ出す */
	headId: string;
	/** いいねした人の数（同じ人の重複は1人） */
	actorCount: number;
}

/** 記録へのいいねの通知の行。（created_at, id）の新しい順に並んでいること */
export interface ActivityLikeRow {
	id: string;
	activity_id: string | null;
	actor_id: string | null;
}

/** 同じ記録へのいいねの通知の行から、記録ごとに一番新しい通知と、いいねした人の数を出す */
export function summarizeActivityLikeGroups(rows: readonly ActivityLikeRow[]): Map<string, ActivityLikeGroup> {
	const groups = new Map<string, { headId: string; actors: Set<string> }>();
	for (const row of rows) {
		if (!row.activity_id) continue;
		let group = groups.get(row.activity_id);
		if (!group) {
			group = { headId: row.id, actors: new Set() };
			groups.set(row.activity_id, group);
		}
		group.actors.add(row.actor_id ?? row.id);
	}
	return new Map(
		[...groups].map(([activityId, group]) => [activityId, { headId: group.headId, actorCount: group.actors.size }]),
	);
}

/**
 * アクティビティへのいいねを、同じ記録ごとに1件へまとめる（「〇〇さんほか2人が…」）。ほかの通知はそのまま並べる。
 *
 * まとめは、その記録へのいいねで一番新しい通知（groups の headId）の位置にだけ出し、「ほか◯人」はページをまたいだ
 * 全員で数える。それより古いいいねは、どのページに来ても出さない。読んだページの中だけでまとめると、同じ記録への
 * いいねがページの境目をまたいだとき、次のページにも同じまとめがもう1件出ていた（#664）。
 * groups に無い記録（まとめを取れなかったとき）は、そのページの中でまとめる。
 */
export function collapseActivityLikes(
	notifications: readonly Notification[],
	groups: ReadonlyMap<string, ActivityLikeGroup>,
): Notification[] {
	const result: Notification[] = [];
	const inPage = new Map<string, Notification>();
	for (const notif of notifications) {
		if (notif.type !== "activity_like" || !notif.activity_id) {
			result.push(notif);
			continue;
		}
		const group = groups.get(notif.activity_id);
		if (group) {
			if (notif.id === group.headId) result.push({ ...notif, activity_like_others: group.actorCount - 1 });
			continue;
		}
		const existing = inPage.get(notif.activity_id);
		if (existing) {
			existing.activity_like_others = (existing.activity_like_others ?? 0) + 1;
			continue;
		}
		const head = { ...notif, activity_like_others: 0 };
		inPage.set(notif.activity_id, head);
		result.push(head);
	}
	return result;
}
