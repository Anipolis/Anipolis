import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
	getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
	getSession: vi.fn(async () => ({ data: { session: null } })),
}));

vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth }) }));
vi.mock("$app/env", () => ({ dev: false }));
vi.mock("$app/env/public", () => ({
	PUBLIC_ANIPOLIS_ENV: undefined,
	PUBLIC_POSTHOG_REGION: undefined,
	PUBLIC_SUPABASE_ANON_KEY: "anon-key",
	PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined,
	PUBLIC_SUPABASE_URL: "https://example.supabase.co",
}));
vi.mock("#lib/analytics.ts", () => ({ analyticsRegion: () => "us" }));
vi.mock("#lib/server/analytics-proxy.ts", () => ({
	isAnalyticsProxyPath: () => false,
	proxyAnalyticsRequest: vi.fn(),
}));
vi.mock("#lib/server/discord.ts", () => ({ isBetaGateEnabled: () => true, isBetaMember: () => true }));
vi.mock("#lib/server/mfa.ts", () => ({
	getAssuranceLevel: vi.fn(async () => ({ current: "aal1", next: "aal1" })),
	isAdminMfaRequired: () => false,
	isMfaExemptPath: () => false,
	needsMfaChallenge: () => false,
}));
vi.mock("#lib/server/queries.ts", () => ({ isAdminAccount: vi.fn(async () => false) }));

import { handle } from "./hooks.server.ts";

type HandleInput = Parameters<typeof handle>[0];

async function run(routeId: string, pathname: string) {
	const url = new URL(`https://anipolis.example${pathname}`);
	const event = {
		url,
		route: { id: routeId },
		request: new Request(url),
		cookies: { getAll: () => [], set: vi.fn() },
		locals: {},
		getClientAddress: () => "203.0.113.7",
	} as unknown as HandleInput["event"];
	const resolve = vi.fn(async () => new Response("ok")) as unknown as HandleInput["resolve"];
	const response = await handle({ event, resolve });
	return { response, resolve };
}

beforeEach(() => {
	auth.getUser.mockClear();
});

describe("hooks: 閲覧者によらない応答のルート（#722）", () => {
	it.each([
		["/api/anime/search", "/api/anime/search?q=a"],
		["/api/data/anime-catalog", "/api/data/anime-catalog"],
		["/og/anime/[id]", "/og/anime/123"],
	])("%s ではログインを確かめない（トークンの更新で Set-Cookie を付けない）", async (routeId, pathname) => {
		const { response, resolve } = await run(routeId, pathname);
		expect(response.status).toBe(200);
		expect(resolve).toHaveBeenCalledTimes(1);
		expect(auth.getUser).not.toHaveBeenCalled();
	});

	it("それ以外のルートでは、これまでどおりログインを確かめる", async () => {
		const { response } = await run("/api/users/search", "/api/users/search?q=a");
		expect(response.status).toBe(200);
		expect(auth.getUser).toHaveBeenCalledTimes(1);
	});
});
