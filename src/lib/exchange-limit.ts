import { jstDateKey } from "#lib/utils/jst.ts";

/** アニメトレードの1日の回数の上限（migration 226 の create_anime_exchange の daily_limit と同じ値） */
export const EXCHANGE_DAILY_LIMIT = 10;

/** 回数を数え始める時刻。1日の区切りは日本時間の 0 時（DB の関数と同じ） */
export function exchangeDayStartIso(now: Date | number = Date.now()): string {
	return `${jstDateKey(now)}T00:00:00+09:00`;
}

/** 今日あと何回トレードできるか（数えられなかったときは null。押せるままにして、DB の判定に任せる） */
export function exchangeRemainingToday(todayCount: number | null): number | null {
	if (todayCount == null) return null;
	return Math.max(0, EXCHANGE_DAILY_LIMIT - todayCount);
}
