import { ANALYTICS_PROXY_PATH, type AnalyticsRegion } from "#lib/analytics.ts";

/**
 * 計測（PostHog）の送信を自前のドメインで受けて PostHog へ中継する。
 * PostHog のドメインへ直接送ると広告ブロッカーに止められやすいため（PostHog の推奨する形）。
 * /relay/static/・/relay/array/ は読み込むスクリプト（アンケートなど）、それ以外はイベントの送信。
 */

const HOSTS: Record<AnalyticsRegion, { api: string; assets: string }> = {
	us: { api: "us.i.posthog.com", assets: "us-assets.i.posthog.com" },
	eu: { api: "eu.i.posthog.com", assets: "eu-assets.i.posthog.com" },
};

export function isAnalyticsProxyPath(pathname: string): boolean {
	return pathname === ANALYTICS_PROXY_PATH || pathname.startsWith(`${ANALYTICS_PROXY_PATH}/`);
}

/** 中継先の URL。/relay を外し、スクリプトは assets、それ以外は api のホストへ */
export function analyticsUpstreamUrl(url: URL, region: AnalyticsRegion): URL {
	const path = url.pathname.slice(ANALYTICS_PROXY_PATH.length) || "/";
	const hosts = HOSTS[region];
	const host = path.startsWith("/static/") || path.startsWith("/array/") ? hosts.assets : hosts.api;
	return new URL(`https://${host}${path}${url.search}`);
}

/** 中継するヘッダー。Anipolis のログインの Cookie は渡さない */
export function analyticsUpstreamHeaders(headers: Headers, clientAddress: string | null): Headers {
	const next = new Headers(headers);
	next.delete("cookie");
	next.delete("host");
	// 圧縮されて届くと、fetch が展開した本文と content-encoding が食い違うので、圧縮しないで受け取る
	next.delete("accept-encoding");
	const authorization = next.get("authorization");
	if (authorization && !/^Bearer ph[csx]_/.test(authorization)) next.delete("authorization");
	// 利用者の国・地域の推定に使われる。中継するとサーバーのアドレスに見えるので、接続元のアドレスを渡す
	if (clientAddress) next.set("x-forwarded-for", clientAddress);
	return next;
}

export async function proxyAnalyticsRequest(
	request: Request,
	url: URL,
	region: AnalyticsRegion,
	clientAddress: string | null,
): Promise<Response> {
	const hasBody = request.method !== "GET" && request.method !== "HEAD";
	try {
		const upstream = await fetch(analyticsUpstreamUrl(url, region), {
			method: request.method,
			headers: analyticsUpstreamHeaders(request.headers, clientAddress),
			body: hasBody ? await request.arrayBuffer() : null,
			redirect: "manual",
		});
		// fetch の応答のヘッダーは書き換えられないので、SvelteKit がヘッダーを足せるよう作り直す
		const headers = new Headers(upstream.headers);
		headers.delete("set-cookie");
		// fetch は本文を展開して渡すので、圧縮の印と長さは外す
		headers.delete("content-encoding");
		headers.delete("content-length");
		return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
	} catch {
		// 計測が届かなくてもサービスには影響させない
		return new Response(null, { status: 502 });
	}
}
