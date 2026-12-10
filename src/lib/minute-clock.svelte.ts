import { browser } from "$app/env";

/**
 * 「3分前」のような表示を、画面を開いたままでも進めるための時計。
 * 実況ルームは開いたまま長く見るので、読んだ時点の時刻のままだと「たった今」が残り続ける。
 * 画面ごとにタイマーを持たず、ここの 1 つを全部の行で共有する
 */
const TICK_MS = 30_000;
let now = $state(Date.now());
let started = false;

/** 今の時刻（ms）。30 秒ごとに進み、読んだ場所を描き直す */
export function minuteNow(): number {
	if (browser && !started) {
		started = true;
		setInterval(() => {
			now = Date.now();
		}, TICK_MS);
	}
	return now;
}
