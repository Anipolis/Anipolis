/**
 * 待機中だったトレードが、読み直しのあとで成立に変わったかを返す。
 *
 * 待機の行は、成立すると同じ id のまま status だけが matched に変わる。取り消しでは行ごと消える。
 * そのため「待機が消えた」だけでは成立と言えず、いちばん新しい成立が、さっきまで待機していた行と
 * 同じ id のときだけ成立とみなす（取り消した直後に、前回の結果を「マッチング成立」と出さない）。
 */
export function waitingExchangeBecameMatched(
	previousWaitingId: string | null,
	currentWaitingId: string | null,
	latestMatched: { id: string; received_anime?: unknown } | null | undefined,
): boolean {
	if (!previousWaitingId || currentWaitingId) return false;
	if (!latestMatched?.received_anime) return false;
	return latestMatched.id === previousWaitingId;
}
