import { airingKindLabel, formatAiringTime } from "#lib/episode-room.ts";
import type { RoomAiring } from "#lib/types.ts";

/** ルームの受付の状態。開場前・受付中・終了 */
export type RoomStatus = "not_open" | "open" | "ended";

export function roomStatus(now: number, openMs: number, closeMs: number): RoomStatus {
	if (now < openMs) return "not_open";
	if (now >= closeMs) return "ended";
	return "open";
}

/** 残り時間を「時:分:秒」で出す */
export function formatHMS(ms: number): string {
	const totalSec = Math.floor(Math.abs(ms) / 1000);
	const h = Math.floor(totalSec / 3600);
	const m = Math.floor((totalSec % 3600) / 60);
	const s = totalSec % 60;
	return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 24時間を切ったら残り時間（時:分:秒）、それより先なら日時で出す（「167:59:59」のようにしない） */
function untilLabel(now: number, prefix: string, targetMs: number, farLabel: (when: string) => string): string {
	const remaining = targetMs - now;
	if (remaining < DAY_MS) return `${prefix} ${formatHMS(remaining)}`;
	return farLabel(formatAiringTime(new Date(targetMs).toISOString()));
}

/** ルームの上部に出す、受付の状態と残り時間の文言 */
export function roomTimerLabel(input: {
	kind: "episode" | "global" | "event" | "episode_room";
	now: number;
	openMs: number;
	scheduledMs: number;
	closeMs: number;
	/** 話数ルーム: 投稿を受け付け始める時刻が決まっているか */
	opensAtKnown: boolean;
	/** 話数ルーム: いま放送中の放送枠 */
	liveAiring: RoomAiring | null;
}): string {
	const { kind, now, openMs, scheduledMs, closeMs, opensAtKnown, liveAiring } = input;
	const status = roomStatus(now, openMs, closeMs);
	if (kind === "global") return "作品ルームはいつでも投稿できます";
	if (kind === "episode_room") {
		if (status === "not_open") {
			return opensAtKnown
				? untilLabel(now, "投稿受付まで", openMs, (when) => `${when}から投稿できます`)
				: "まだ放送されていません";
		}
		const airingStartMs = liveAiring ? Date.parse(liveAiring.scheduled_at) : null;
		if (liveAiring && airingStartMs != null && now < airingStartMs) {
			return `放送開始まで ${formatHMS(airingStartMs - now)}`;
		}
		// 日時と局は見出しの2段目・放送枠の見出しに出ているので、種類（初回放送・再放送など）だけ
		if (liveAiring) return `${airingKindLabel(liveAiring)}の実況中`;
		// 放送していない間は何も出さない（いつでも投稿できることは、投稿が無いときの案内で伝える）
		return "";
	}
	if (status === "not_open") return untilLabel(now, "開場まで", openMs, (when) => `${when}に開場`);
	if (status === "open" && now < scheduledMs) return `放送開始まで ${formatHMS(scheduledMs - now)}`;
	if (status === "open") return `投稿終了まで ${formatHMS(closeMs - now)}`;
	return "このルームは終了しました";
}
