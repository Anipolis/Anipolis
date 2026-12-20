/**
 * 全体検索の投稿検索: 本文一致に加えて「検索語に一致する作品に結びつく投稿」も返す。
 * 例: 「レイアース」で検索すると、本文に作品名が無くても「魔法騎士レイアース」の引用投稿と、
 * そのルーム（話数ルーム・特番ルーム・作品ルーム）への実況投稿が出る。
 *
 * - 作品の特定は既存のアニメ検索と同じ条件（日本語題・英題・ひらがな読み）を使う
 * - 1 文字の検索語は作品が大量に一致する（「の」で 1,000 件超）ので作品一致を使わない
 * - 一致した作品が多すぎる場合も作品一致を使わず本文一致だけにする（IN 句の肥大化を避ける）
 * - ルームへの投稿も作品一致で拾う。以前は本文の末尾に公式ハッシュタグが自動で付き、本文一致で
 *   引けたが、いまは付かないので、作品一致で拾わないと作品名で実況投稿が1件も出ない
 * - イベントルームの投稿は作品一致では拾わない（従来どおり本文一致だけ）
 * - ネタバレ指定（CW）付きの投稿も作品一致では拾わない。検索設定で選べるようにするかは #300 で検討
 * - 並びは2段。先に「本文一致と引用投稿」を新しい順に出し、枠が余ったときだけルームへの投稿で埋める。
 *   実況の短い投稿（「ほう」「わくわく」）は数が多く、新しい順に混ぜると、作品について書いた投稿が
 *   放送のたびに枠の外へ押し出されるため
 */
import { escapeIlikePattern } from "#lib/utils/search.ts";

/** 作品一致を使う検索語の最小文字数（コードポイント単位で数える） */
export const MIN_ANIME_MATCH_QUERY_LENGTH = 2;
/** これを超えて作品が一致したら、作品一致は使わない */
export const MAX_ANIME_MATCHES = 50;
/** 検索結果に出す投稿の数 */
export const POST_SEARCH_LIMIT = 30;

export function shouldMatchQuotedAnime(query: string): boolean {
	return [...query.trim()].length >= MIN_ANIME_MATCH_QUERY_LENGTH;
}

/** PostgREST の .or() に埋め込む値を引用符リテラルにする（queries.ts の quoteOrFilterValue と同じ規則） */
function quoteFilterValue(value: string): string {
	return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function buildFilter(query: string, animeIds: readonly number[], animeConditions: readonly string[]): string {
	const content = `content.ilike.${quoteFilterValue(`%${escapeIlikePattern(query)}%`)}`;
	const ids = [...new Set(animeIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
	if (ids.length === 0) return content;
	return `${content},and(anime_id.in.(${ids.join(",")}),${animeConditions.join(",")})`;
}

/**
 * 投稿検索の .or() フィルター（全体）。
 * 本文一致 OR（一致作品の引用・ルームへの投稿 AND イベント・ネタバレ指定の投稿ではない）。
 * 作品 ID が無ければ本文一致だけ。
 */
export function buildPostSearchFilter(query: string, animeIds: readonly number[]): string {
	return buildFilter(query, animeIds, ["event_id.is.null", "cw_anime_id.is.null"]);
}

/**
 * 先に出す投稿の .or() フィルター。
 * 本文一致 OR（一致作品の引用 AND ルーム・イベント・ネタバレ指定の投稿ではない）。
 * 作品 ID が無ければ本文一致だけで、buildPostSearchFilter と同じ文字列になる。
 */
export function buildPriorityPostSearchFilter(query: string, animeIds: readonly number[]): string {
	return buildFilter(query, animeIds, [
		"broadcast_room_session_id.is.null",
		"episode_room_id.is.null",
		"event_id.is.null",
		"cw_anime_id.is.null",
	]);
}

/**
 * 先に出す投稿の後ろに、全体の検索結果のうちまだ出していない投稿を足して、上限で切る。
 * どちらも新しい順に上限まで取ってあれば、先に出す投稿が上限に届かないとき、残りの枠は必ず埋まる
 * （全体の先頭 `limit` 件に入る「先に出す投稿」は、先に出す投稿の総数を超えないため）。
 */
export function mergePrioritizedPosts<T extends { id: string }>(
	priority: readonly T[],
	all: readonly T[],
	limit: number,
): T[] {
	const seen = new Set(priority.map((post) => post.id));
	return [...priority, ...all.filter((post) => !seen.has(post.id))].slice(0, limit);
}

/** 一致した作品のうち、投稿検索に使う ID（多すぎるときは使わない） */
export function quotedAnimeIdsForSearch(animeIds: readonly number[]): number[] {
	if (animeIds.length > MAX_ANIME_MATCHES) return [];
	return [...animeIds];
}
