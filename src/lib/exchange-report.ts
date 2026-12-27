import type { AnimeExchangeItem } from "#lib/types.ts";

/**
 * 届いたメッセージを通報した直後の見た目。サーバーから読み直す前でも、通報した結果と同じ形にする
 * （メッセージと主観タグを出さず、通報済みにする）
 */
export function withReportedMessage(exchange: AnimeExchangeItem): AnimeExchangeItem {
	return { ...exchange, received_comment: null, received_subjective_tags: [], received_reported: true };
}
