/**
 * 投稿フォームに表示する添付チップ（アニメ引用・ネタバレCW）のラベル生成。
 * どちらも作品名だけを出し、記号（フィルム／目に斜線）で見分ける。
 * 表示ロジックを UI から切り離して単体テストできるようにする。
 */

export interface ChipAnime {
	title: string;
	title_en?: string | null;
}

/** チップに載せる作品名。日本語題が空なら英題、それもなければ汎用表記に落とす。 */
export function chipAnimeTitle(anime: ChipAnime): string {
	return anime.title.trim() || anime.title_en?.trim() || "作品名不明";
}
