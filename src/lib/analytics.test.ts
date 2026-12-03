import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const posthog = vi.hoisted(() => ({
	init: vi.fn(),
	capture: vi.fn(),
	identify: vi.fn(),
	reset: vi.fn(),
	onFeatureFlags: vi.fn((callback: () => void) => callback()),
	getFeatureFlagResult: vi.fn(),
}));
vi.mock("posthog-js", () => ({ posthog }));

import { featureVariant, identifyUser, initAnalytics, resetAnalyticsForTest, track } from "./analytics.ts";

const room = { room_kind: "episode_room", room_id: "r1", anime_id: "1", episode_number: 3, on_air: true } as const;

/** 動的 import と then の連鎖が終わるのを待つ */
async function flush() {
	for (let i = 0; i < 5; i++) await Promise.resolve();
	await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
	vi.stubGlobal("window", {});
	resetAnalyticsForTest();
	for (const fn of Object.values(posthog)) fn.mockClear();
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe("analytics", () => {
	it("鍵が無ければ読み込まず、前後の操作も捨てる", async () => {
		track("room_entered", room);
		initAnalytics({ key: undefined, region: "us" });
		track("room_posted", room);
		await flush();
		expect(posthog.init).not.toHaveBeenCalled();
		expect(posthog.capture).not.toHaveBeenCalled();
		await expect(featureVariant("x")).resolves.toBeUndefined();
	});

	it("読み込み前（init の前も含む）の操作は、読み込んだあとに順に送る", async () => {
		identifyUser("user-1");
		track("room_entered", room);
		initAnalytics({ key: "phc_test", region: "eu" });
		track("room_left", { ...room, stayed_seconds: 10, post_count: 1 }, { beacon: true });
		await flush();
		expect(posthog.init).toHaveBeenCalledWith(
			"phc_test",
			expect.objectContaining({
				api_host: "/relay",
				ui_host: "https://eu.posthog.com",
				autocapture: false,
				disable_session_recording: true,
				person_profiles: "identified_only",
			}),
		);
		expect(posthog.identify).toHaveBeenCalledWith("user-1");
		expect(posthog.capture.mock.calls).toEqual([
			["room_entered", room, undefined],
			["room_left", { ...room, stayed_seconds: 10, post_count: 1 }, { transport: "sendBeacon" }],
		]);
	});

	it("アカウントを切り替えたら前の人との結び付きを切ってから結び付け、ログアウトでは切るだけ", async () => {
		initAnalytics({ key: "phc_test", region: "us" });
		await flush();
		identifyUser("user-1");
		identifyUser("user-1");
		identifyUser("user-2");
		identifyUser(null);
		expect(posthog.identify.mock.calls).toEqual([["user-1"], ["user-2"]]);
		expect(posthog.reset).toHaveBeenCalledTimes(2);
	});

	it("実験の振り分けは、多変量なら variant、真偽なら enabled を返す", async () => {
		initAnalytics({ key: "phc_test", region: "us" });
		posthog.getFeatureFlagResult.mockReturnValueOnce({
			key: "a",
			enabled: true,
			variant: "test",
			payload: undefined,
		});
		await expect(featureVariant("a")).resolves.toBe("test");
		posthog.getFeatureFlagResult.mockReturnValueOnce({
			key: "b",
			enabled: false,
			variant: undefined,
			payload: undefined,
		});
		await expect(featureVariant("b")).resolves.toBe(false);
		posthog.getFeatureFlagResult.mockReturnValueOnce(undefined);
		await expect(featureVariant("c")).resolves.toBeUndefined();
	});
});
