import { jstDateKey } from "#lib/utils/jst.ts";

/**
 * 未ログインの人のアニメボトル（おためし）。主観タグだけを添えて流せて、運営の在庫から1本届く。
 * 回数はこの端末で数えるだけの目安（接続元ごとの制限は、サーバーの入口と CDN でかける）
 */
export const GUEST_BOTTLE_DAILY_LIMIT = 3;

/** 前に届いた作品を覚えておく数（同じ作品が続けて届かないように、サーバーへ渡す） */
export const GUEST_BOTTLE_SEEN_LIMIT = 40;

export const GUEST_BOTTLE_STORAGE_KEY = "anipolis:guest-bottle";

export interface GuestBottleState {
	/** 日本時間の日付（YYYY-MM-DD）。日が変わったら回数を数え直す */
	day: string;
	/** その日に流した本数 */
	count: number;
	/** 前に届いた作品の ID（新しいものが後ろ） */
	seen: string[];
}

/** 保存してあった値を読む。壊れていたら空から始める。日が変わっていたら回数だけ戻す */
export function parseGuestBottleState(raw: string | null, now: Date | number = Date.now()): GuestBottleState {
	const today = jstDateKey(now);
	const empty: GuestBottleState = { day: today, count: 0, seen: [] };
	if (!raw) return empty;
	try {
		const value = JSON.parse(raw) as Partial<GuestBottleState> | null;
		if (!value || typeof value !== "object") return empty;
		const seen = Array.isArray(value.seen)
			? value.seen.filter((id): id is string => typeof id === "string" && /^\d+$/.test(id))
			: [];
		const count =
			value.day === today && typeof value.count === "number" && Number.isInteger(value.count) && value.count > 0
				? value.count
				: 0;
		return { day: today, count, seen: seen.slice(-GUEST_BOTTLE_SEEN_LIMIT) };
	} catch {
		return empty;
	}
}

/** 1本流して、作品が届いたあとの状態 */
export function recordGuestBottle(
	state: GuestBottleState,
	receivedAnimeId: string,
	now: Date | number = Date.now(),
): GuestBottleState {
	const today = jstDateKey(now);
	const seen = [...state.seen.filter((id) => id !== receivedAnimeId), receivedAnimeId];
	return {
		day: today,
		count: (state.day === today ? state.count : 0) + 1,
		seen: seen.slice(-GUEST_BOTTLE_SEEN_LIMIT),
	};
}

/** 今日あと何本流せるか */
export function guestBottleRemaining(state: GuestBottleState, now: Date | number = Date.now()): number {
	const count = state.day === jstDateKey(now) ? state.count : 0;
	return Math.max(0, GUEST_BOTTLE_DAILY_LIMIT - count);
}
