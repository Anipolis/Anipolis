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
 * - ネタバレ指定（CW）付きの投稿は、ふだんは出さない（本文が隠れて出るので、なぜ出たかも分からない）。
 *   「ネタバレあり」を選ぶと、本文一致も作品一致（引用・ネタバレの対象の作品）も出す（#300）
 * - 「関連度順」タブの並びは2段。先に「本文一致と引用投稿」を新しい順に出し、枠が余ったときだけルームへの投稿で埋める。
 *   実況の短い投稿（「ほう」「わくわく」）は数が多く、新しい順に混ぜると、作品について書いた投稿が
 *   放送のたびに枠の外へ押し出されるため
 * - 余った枠は、見せない投稿（ミュート・ブロック・まだ見ていない話数の実況）を除いた後の数で決める。
 *   除く前の数で決めると、先に出す投稿がすべて隠れたとき、見せられるルームへの投稿があっても0件になる
 * - 「最新」タブは分けずに、本文一致・引用・ルームへの投稿を混ぜて新しい順に出す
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

function validAnimeIds(animeIds: readonly number[]): number[] {
	return [...new Set(animeIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
}

type SpoilerOption = { includeSpoilers?: boolean };

/**
 * 作品一致の条件。ネタバレありのときは、引用した作品が無くても、ネタバレの対象の作品が一致すれば拾う。
 */
function animeMatchCondition(ids: readonly number[], conditions: string[], includeSpoilers: boolean): string {
	const list = `(${ids.join(",")})`;
	if (!includeSpoilers) return `and(${[`anime_id.in.${list}`, ...conditions, "cw_anime_id.is.null"].join(",")})`;
	return `and(${[`or(anime_id.in.${list},cw_anime_id.in.${list})`, ...conditions].join(",")})`;
}

/**
 * 「最新」タブの .or() フィルター。分けずに新しい順で出す。
 * 本文一致 OR（一致作品の引用・ルームへの投稿 AND イベント・ネタバレ指定の投稿ではない）。
 * 作品 ID が無ければ本文一致だけ。
 */
export function buildPostSearchFilter(
	query: string,
	animeIds: readonly number[],
	{ includeSpoilers = false }: SpoilerOption = {},
): string {
	const content = `content.ilike.${quoteFilterValue(`%${escapeIlikePattern(query)}%`)}`;
	const ids = validAnimeIds(animeIds);
	if (ids.length === 0) return content;
	return `${content},${animeMatchCondition(ids, ["event_id.is.null"], includeSpoilers)}`;
}

/**
 * 先に出す投稿の .or() フィルター。
 * 本文一致 OR（一致作品の引用 AND ルーム・イベント・ネタバレ指定の投稿ではない）。
 * 作品 ID が無ければ本文一致だけ。
 */
export function buildPriorityPostSearchFilter(
	query: string,
	animeIds: readonly number[],
	{ includeSpoilers = false }: SpoilerOption = {},
): string {
	const content = `content.ilike.${quoteFilterValue(`%${escapeIlikePattern(query)}%`)}`;
	const ids = validAnimeIds(animeIds);
	if (ids.length === 0) return content;
	const outsideRooms = ["broadcast_room_session_id.is.null", "episode_room_id.is.null", "event_id.is.null"];
	return `${content},${animeMatchCondition(ids, outsideRooms, includeSpoilers)}`;
}

/**
 * 残りの枠を埋める投稿の .or() フィルター。
 * 一致作品のルーム（話数ルーム・特番ルーム・作品ルーム）への投稿 AND イベント・ネタバレ指定の投稿ではない。
 * 作品 ID が無ければ null（埋める投稿は無い）。本文も一致する投稿は先に出す側にも入るので、重ねるときに除く。
 */
export function buildRoomPostSearchFilter(
	animeIds: readonly number[],
	{ includeSpoilers = false }: SpoilerOption = {},
): string | null {
	const ids = validAnimeIds(animeIds);
	if (ids.length === 0) return null;
	const inRooms = ["event_id.is.null", "or(broadcast_room_session_id.not.is.null,episode_room_id.not.is.null)"];
	return animeMatchCondition(ids, inRooms, includeSpoilers);
}

/** 先に出す投稿の後ろに、まだ出していない投稿を足して、上限で切る */
export function mergePrioritizedPosts<T extends { id: string }>(
	priority: readonly T[],
	rest: readonly T[],
	limit: number,
): T[] {
	const seen = new Set(priority.map((post) => post.id));
	return [...priority, ...rest.filter((post) => !seen.has(post.id))].slice(0, limit);
}

/** 一致した作品のうち、投稿検索に使う ID（多すぎるときは使わない） */
export function quotedAnimeIdsForSearch(animeIds: readonly number[]): number[] {
	if (animeIds.length > MAX_ANIME_MATCHES) return [];
	return [...animeIds];
}
