import { json } from "@sveltejs/kit";
import { logQueryFailure, QUERY_FAILED_MESSAGE } from "#lib/server/query-failure.ts";
import type { TimelineCursor } from "#lib/timeline-cursor.ts";

/**
 * 「さらに読み込む」で下に足す1ページを返す入口（/api/timeline など）の、共通の返し方。
 * 先頭のページはそれぞれの画面の load が返し、ここで返すのは続きの一覧だけ（右の列などは返さない）。
 */

// 見る人によって中身が変わるので、共有のキャッシュに載せない（#722）
const HEADERS = { "Cache-Control": "private, no-store" };

/** before / before_id が無い・形が違うときの文言。PostgREST のフィルタに埋め込むので、形は厳密に確かめる（#243） */
export const LIST_CURSOR_INVALID_MESSAGE = "before / before_id が不正です";

/** 断るときの応答（未ログイン・目印の不備・見せられない相手） */
export function listPageRefusal(status: number, message: string): Response {
	return json({ message }, { status, headers: HEADERS });
}

/**
 * 続きの1ページの応答。取得に失敗していたら 503 にする
 * （失敗を「続きはありません」と見せない。画面は「読み込めませんでした」を出して、押し直せるようにする）
 */
export function listPageResponse(
	label: string,
	page: { items: unknown[]; error?: unknown; nextCursor: TimelineCursor | null },
): Response {
	if (page.error) {
		logQueryFailure(label, page.error);
		return listPageRefusal(503, QUERY_FAILED_MESSAGE);
	}
	return json({ items: page.items, nextCursor: page.nextCursor }, { headers: HEADERS });
}
