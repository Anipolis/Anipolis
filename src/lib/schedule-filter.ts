import type { UserAnimeEntry } from "#lib/types.ts";

/** カレンダーに出す作品の絞り込み。「すべて」か「マイリスト」の2択 */
export const SCHEDULE_FILTERS = ["all", "mylist"] as const;
export type ScheduleFilter = (typeof SCHEDULE_FILTERS)[number];

export const SCHEDULE_FILTER_LABELS: Record<ScheduleFilter, string> = {
	all: "すべて",
	mylist: "マイリスト",
};

/**
 * 選んだ絞り込みを端末（Cookie）に覚える名前。サーバーで読めるので、開いた瞬間から絞った一覧を出せる
 * （ブラウザだけに覚えると、全件が一度見えてから絞られる）。中身は "mylist" だけで、誰のものかは入れない
 */
export const SCHEDULE_FILTER_COOKIE = "anipolis_schedule_filter";
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/** 知らない値・値なしは「すべて」 */
export function parseScheduleFilter(value: string | null | undefined): ScheduleFilter {
	return value === "mylist" ? "mylist" : "all";
}

/**
 * 「マイリスト」で出す作品か。マイリストに入っていても、視聴中止にした作品は出さない
 * （やめた作品の放送を探す人はいないため）
 */
export function isOnScheduleMylist(entry: Pick<UserAnimeEntry, "status"> | null | undefined): boolean {
	return entry != null && entry.status !== "dropped";
}

/**
 * document.cookie に入れる文字列。「すべて」は既定なので、覚えずに消す。
 * カレンダーでしか使わないので、送る先もカレンダーだけにする
 */
export function scheduleFilterCookie(filter: ScheduleFilter, secure: boolean): string {
	const attributes = `Path=/schedule; SameSite=Lax${secure ? "; Secure" : ""}`;
	if (filter === "all") return `${SCHEDULE_FILTER_COOKIE}=; Max-Age=0; ${attributes}`;
	return `${SCHEDULE_FILTER_COOKIE}=${filter}; Max-Age=${ONE_YEAR_SECONDS}; ${attributes}`;
}
