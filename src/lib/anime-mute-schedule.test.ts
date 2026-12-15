import { describe, expect, it } from "vitest";
import { isRepeatMuteActive } from "./anime-mute-schedule";
import { dateKeyWeekday } from "./utils/jst";

/** JST の壁時計時刻（+09:00）を瞬間にする。テストの実行環境の時刻帯には依存しない */
const jst = (isoWithoutZone: string) => new Date(`${isoWithoutZone}+09:00`);

describe("isRepeatMuteActive（#326）", () => {
	const WEDNESDAY = 3;

	it("前提: 2026-10-07 は水曜日", () => {
		expect(dateKeyWeekday("2026-10-07")).toBe(WEDNESDAY);
	});

	it("水曜放送・1日は、水曜 04:00 JST から木曜 04:00 JST まで（深夜放送の25時台を含む）", () => {
		// 2026-10-07 01:00 JST は UTC では火曜。サーバーの getDay() だと曜日がずれていた
		expect(isRepeatMuteActive(WEDNESDAY, 1, jst("2026-10-07T01:00:00"))).toBe(false);
		expect(isRepeatMuteActive(WEDNESDAY, 1, jst("2026-10-07T03:59:59"))).toBe(false);
		expect(isRepeatMuteActive(WEDNESDAY, 1, jst("2026-10-07T04:00:00"))).toBe(true);
		expect(isRepeatMuteActive(WEDNESDAY, 1, jst("2026-10-07T23:30:00"))).toBe(true);
		expect(isRepeatMuteActive(WEDNESDAY, 1, jst("2026-10-08T01:30:00"))).toBe(true);
		expect(isRepeatMuteActive(WEDNESDAY, 1, jst("2026-10-08T04:00:00"))).toBe(false);
	});

	it("期間が複数日なら、放送曜日から数えた日数ぶん続き、週をまたいでも戻る", () => {
		expect(isRepeatMuteActive(WEDNESDAY, 3, jst("2026-10-09T12:00:00"))).toBe(true);
		expect(isRepeatMuteActive(WEDNESDAY, 3, jst("2026-10-10T12:00:00"))).toBe(false);
		expect(isRepeatMuteActive(WEDNESDAY, 3, jst("2026-10-14T12:00:00"))).toBe(true);
	});
});
