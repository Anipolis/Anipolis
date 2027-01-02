import { type StreamingLinkMap, streamingLinkUrl } from "./streaming-services.ts";

/**
 * Annict の作品の「情報」ページ（/works/:id/info）から、配信サービスへのリンクを読む純関数（#692）。
 *
 * 配信サービスへのリンクは Annict の API に無く、API 利用規約の第8条がサイトからの取得を認めている。
 * 作品のトップページには利用者の感想（リンクを書いている人もいる）が載るので使わない。
 * 読むのは、見出しの下に並ぶボタン（btn-outline-primary と rounded-pill が付いたリンク）だけ。
 */

const ANCHOR = /<a\b([^>]*)>/g;
const CLASS_ATTRIBUTE = /\bclass="([^"]*)"/;
const HREF_ATTRIBUTE = /\bhref="([^"]*)"/;

/** 取得したものが、その作品の情報ページか。エラーや別のページを「リンクが無い作品」と取り違えないために見る */
export function isAnnictWorkInfoPage(html: string, annictId: number): boolean {
	return html.includes(`href="/works/${annictId}/info"`) && html.includes("c-work-button-group");
}

export function parseAnnictStreamingLinks(html: string): StreamingLinkMap {
	const links: StreamingLinkMap = {};
	for (const [, attributes = ""] of html.matchAll(ANCHOR)) {
		const classes = (attributes.match(CLASS_ATTRIBUTE)?.[1] ?? "").split(/\s+/);
		if (!classes.includes("btn-outline-primary") || !classes.includes("rounded-pill")) continue;
		const link = streamingLinkUrl(attributes.match(HREF_ATTRIBUTE)?.[1]?.replaceAll("&amp;", "&"));
		// 同じサービスが2つあれば、先に並んでいる方を使う
		if (link) links[link.service] ??= link.url;
	}
	return links;
}
