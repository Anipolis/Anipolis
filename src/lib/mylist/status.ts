import type { AnimeStatus } from "#lib/types.ts";

/**
 * 視聴ステータスの呼び名。画面ごとに同じ表を持たず、ここから使う
 * （呼び名を変えるときに直すのは、ここ1か所）
 */
export const ANIME_STATUS_LABELS: Record<AnimeStatus, string> = {
	plan_to_watch: "視聴予定",
	watching: "視聴中",
	completed: "完了",
	on_hold: "中断",
	dropped: "断念",
};

/** 選ぶときに並べる順（マイリストへの登録、ステータスの切り替え）。見始める前 → 見ている → 見終えた → やめた */
export const ANIME_STATUS_OPTIONS: readonly { value: AnimeStatus; label: string }[] = (
	["plan_to_watch", "watching", "completed", "on_hold", "dropped"] as const
).map((value) => ({ value, label: ANIME_STATUS_LABELS[value] }));

/** 視聴ステータスの色（`src/app.css` の変数） */
export const ANIME_STATUS_COLORS: Record<AnimeStatus, string> = {
	plan_to_watch: "var(--watch-status-plan)",
	watching: "var(--status-watching)",
	completed: "var(--status-completed)",
	on_hold: "var(--status-on-hold)",
	dropped: "var(--status-dropped)",
};
