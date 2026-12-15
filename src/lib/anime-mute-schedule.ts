import { dateKeyWeekday, jstBroadcastDateKey } from "#lib/utils/jst.ts";

/**
 * アニメのミュート期間の判定（#326）。
 * 日数を選ぶミュートは新しくは作れない（今のミュートは常にミュートだけ）。以前に設定した分のために残している。
 *
 * サービスの「放送日」は JST の午前4時で日付が変わる（深夜25時台の放送は前日扱い）。
 * 以前はサーバーの時刻帯の getDay() や `${roomDate}T00:00:00` を使っていたため、UTC で動く
 * Cloudflare と JST の開発環境で結果が変わり、深夜放送ではミュートが放送前に切れることがあった。
 * どちらも JST の放送日で決める。
 */

/**
 * 毎週くり返すミュートが今効いているか。放送曜日から数えて period_days 日（放送日単位）の間ミュートする。
 * 例: 水曜放送・1日なら、水曜 04:00 JST 〜 木曜 04:00 JST。
 */
export function isRepeatMuteActive(broadcastDay: number, periodDays: number, now: Date | number = Date.now()): boolean {
	const today = dateKeyWeekday(jstBroadcastDateKey(now));
	if (today === null) return false;
	const daysSince = (today - broadcastDay + 7) % 7;
	return daysSince < periodDays;
}
