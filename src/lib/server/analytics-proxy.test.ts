import { afterEach, describe, expect, it, vi } from "vitest";
import {
	analyticsUpstreamHeaders,
	analyticsUpstreamUrl,
	isAnalyticsProxyPath,
	proxyAnalyticsRequest,
} from "./analytics-proxy.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("analytics proxy", () => {
	it("/relay とその下だけを中継する", () => {
		expect(isAnalyticsProxyPath("/relay")).toBe(true);
		expect(isAnalyticsProxyPath("/relay/e/")).toBe(true);
		expect(isAnalyticsProxyPath("/relayed")).toBe(false);
		expect(isAnalyticsProxyPath("/api/relay")).toBe(false);
	});

	it("スクリプトは assets、イベントは api のホストへ、地域ごとに送る", () => {
		expect(analyticsUpstreamUrl(new URL("https://anipolis.net/relay/e/?ip=0&v=1"), "us").href).toBe(
			"https://us.i.posthog.com/e/?ip=0&v=1",
		);
		expect(analyticsUpstreamUrl(new URL("https://anipolis.net/relay/static/surveys.js"), "eu").href).toBe(
			"https://eu-assets.i.posthog.com/static/surveys.js",
		);
		expect(analyticsUpstreamUrl(new URL("https://anipolis.net/relay/array/phc_x/config.js"), "us").host).toBe(
			"us-assets.i.posthog.com",
		);
	});

	it("ログインの Cookie と PostHog 以外の認証は渡さず、接続元のアドレスを付ける", () => {
		const headers = analyticsUpstreamHeaders(
			new Headers({
				cookie: "sb-access-token=secret",
				authorization: "Bearer eyJsupabase",
				"accept-encoding": "gzip",
				"content-type": "text/plain",
			}),
			"203.0.113.5",
		);
		expect(headers.get("cookie")).toBeNull();
		expect(headers.get("authorization")).toBeNull();
		expect(headers.get("accept-encoding")).toBeNull();
		expect(headers.get("content-type")).toBe("text/plain");
		expect(headers.get("x-forwarded-for")).toBe("203.0.113.5");
		expect(
			analyticsUpstreamHeaders(new Headers({ authorization: "Bearer phc_abc" }), null).get("authorization"),
		).toBe("Bearer phc_abc");
	});

	it("応答の Cookie と圧縮の印を外して返し、届かなければ 502 にする", async () => {
		const fetchMock = vi.fn(
			async () =>
				new Response("ok", {
					status: 200,
					headers: { "set-cookie": "a=b", "content-encoding": "gzip", "content-type": "application/json" },
				}),
		);
		vi.stubGlobal("fetch", fetchMock);
		const url = new URL("https://anipolis.net/relay/e/");
		const response = await proxyAnalyticsRequest(
			new Request(url, { method: "POST", body: "data" }),
			url,
			"us",
			"203.0.113.5",
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("set-cookie")).toBeNull();
		expect(response.headers.get("content-encoding")).toBeNull();
		expect(response.headers.get("content-type")).toBe("application/json");
		expect(await response.text()).toBe("ok");
		const [upstreamUrl, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
		expect(upstreamUrl.href).toBe("https://us.i.posthog.com/e/");
		expect(init.method).toBe("POST");

		fetchMock.mockRejectedValueOnce(new Error("down"));
		const failed = await proxyAnalyticsRequest(new Request(url), url, "us", null);
		expect(failed.status).toBe(502);
	});
});
