/**
 * 作品ページの「配信」に出す配信サービスの一覧と、作品ページの URL の形（#692）。
 *
 * DB には「サービスの key → URL」を1作品1行で持つ（anime_streaming_links.links）。
 * 取り込み（scripts/import-streaming-links.ts）と表示の両方が streamingLinkUrl を通すので、
 * 知らないサイトへのリンクや、余分なクエリの付いたリンクは保存も表示もされない。
 */
type StreamingServiceDefinition = {
	key: string;
	label: string;
	/** 作品ページの URL から作品の ID を取り出す。違うページなら null */
	workId: (url: URL) => string | null;
	/** ID から作品ページの URL を作り直す */
	workUrl: (id: string) => string;
};

function pathId(url: URL, hosts: string[], pattern: RegExp): string | null {
	return hosts.includes(url.hostname) ? (url.pathname.match(pattern)?.[1] ?? null) : null;
}

function numericQuery(url: URL, name: string): string | null {
	const value = url.searchParams.get(name);
	return value && /^\d+$/.test(value) ? value : null;
}

/** 画面に並べる順 */
export const STREAMING_SERVICES = [
	{
		key: "danime",
		label: "dアニメストア",
		workId: (url) =>
			pathId(url, ["animestore.docomo.ne.jp"], /^\/animestore\/(ci(?:_pc)?)$/)
				? numericQuery(url, "workId")
				: null,
		workUrl: (id) => `https://animestore.docomo.ne.jp/animestore/ci_pc?workId=${id}`,
	},
	{
		key: "abema",
		label: "ABEMA",
		workId: (url) => pathId(url, ["abema.tv"], /^\/video\/title\/([\w-]+)\/?$/),
		workUrl: (id) => `https://abema.tv/video/title/${id}`,
	},
	{
		key: "prime_video",
		label: "Prime Video",
		workId: (url) =>
			pathId(url, ["www.amazon.co.jp", "amazon.co.jp"], /^\/(?:gp\/video\/detail|dp)\/([A-Z0-9]{10,})(?:\/|$)/),
		workUrl: (id) => `https://www.amazon.co.jp/gp/video/detail/${id}`,
	},
	{
		key: "netflix",
		label: "Netflix",
		workId: (url) => pathId(url, ["www.netflix.com", "netflix.com"], /^\/(?:jp\/)?title\/(\d+)\/?$/),
		workUrl: (id) => `https://www.netflix.com/title/${id}`,
	},
	{
		key: "bandai_channel",
		label: "バンダイチャンネル",
		workId: (url) =>
			pathId(url, ["www.b-ch.com", "b-ch.com"], /^\/titles\/(\d+)\/?$/) ??
			(pathId(url, ["www.b-ch.com", "b-ch.com"], /^\/ttl\/(index\.php)$/) ? numericQuery(url, "ttl_c") : null),
		workUrl: (id) => `https://www.b-ch.com/ttl/index.php?ttl_c=${id}`,
	},
	{
		key: "niconico_channel",
		label: "ニコニコチャンネル",
		workId: (url) => pathId(url, ["ch.nicovideo.jp"], /^\/([\w-]+)\/?$/),
		workUrl: (id) => `https://ch.nicovideo.jp/${id}`,
	},
] as const satisfies readonly StreamingServiceDefinition[];

export type StreamingServiceKey = (typeof STREAMING_SERVICES)[number]["key"];
export type StreamingLink = { service: StreamingServiceKey; label: string; url: string };
export type StreamingLinkMap = Partial<Record<StreamingServiceKey, string>>;

/** 配信サービスの作品ページの URL なら、サービスと整えた URL を返す。それ以外は null */
export function streamingLinkUrl(value: unknown): { service: StreamingServiceKey; url: string } | null {
	if (typeof value !== "string") return null;
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	for (const service of STREAMING_SERVICES) {
		const id = service.workId(url);
		if (id) return { service: service.key, url: service.workUrl(id) };
	}
	return null;
}

/** DB の links（jsonb）を、画面に並べる順のリンクにする。形の合わないものは出さない */
export function toStreamingLinks(value: unknown): StreamingLink[] {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
	const stored = value as Record<string, unknown>;
	return STREAMING_SERVICES.flatMap(({ key, label }) => {
		const link = streamingLinkUrl(stored[key]);
		return link?.service === key ? [{ service: key, label, url: link.url }] : [];
	});
}
