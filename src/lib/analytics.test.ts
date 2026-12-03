import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const posthog = vi.hoisted(() => {
	// PostHog が localStorage に持つ結び付き（前回の訪問から残ることがある）
	const state = { distinctId: "anon-1", identified: false };
	return {
		state,
		init: vi.fn(),
		capture: vi.fn(),
		identify: vi.fn((id: string) => {
			state.distinctId = id;
			state.identified = true;
		}),
		reset: vi.fn(() => {
			state.distinctId = "anon-2";
			state.identified = false;
		}),
		_isIdentified: vi.fn(() => state.identified),
		get_distinct_id: vi.fn(() => state.distinctId),
		onFeatureFlags: vi.fn((callback: () => void) => callback()),
		getFeatureFlagResult: vi.fn(),
	};
});
vi.mock("posthog-js", () => ({ posthog }));

import type { CaptureResult } from "posthog-js";
import {
	featureVariant,
	identifyUser,
	initAnalytics,
	resetAnalyticsForTest,
	sanitizeAnalyticsEvent,
	sanitizeAnalyticsUrl,
	track,
} from "./analytics.ts";

const room = { room_kind: "episode_room", room_id: "r1", anime_id: "1", episode_number: 3, on_air: true } as const;

/** 動的 import と then の連鎖が終わるのを待つ */
async function flush() {
	for (let i = 0; i < 5; i++) await Promise.resolve();
	await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
	vi.stubGlobal("window", {});
	resetAnalyticsForTest();
	for (const value of Object.values(posthog)) if (typeof value === "function") value.mockClear();
	posthog.state.distinctId = "anon-1";
	posthog.state.identified = false;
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
				before_send: sanitizeAnalyticsEvent,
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

	it("前回の訪問の結び付きが残っていても、未ログインで来たら最初のイベントより前に外す", async () => {
		posthog.state.distinctId = "user-1";
		posthog.state.identified = true;
		const order: string[] = [];
		posthog.reset.mockImplementationOnce(() => {
			order.push("reset");
			posthog.state.identified = false;
		});
		posthog.capture.mockImplementationOnce(() => order.push("capture"));
		track("room_entered", room);
		identifyUser(null);
		initAnalytics({ key: "phc_test", region: "us" });
		await flush();
		expect(order).toEqual(["reset", "capture"]);
		expect(posthog.identify).not.toHaveBeenCalled();
	});

	it("前回と同じ人なら結び付け直さない", async () => {
		posthog.state.distinctId = "user-1";
		posthog.state.identified = true;
		identifyUser("user-1");
		initAnalytics({ key: "phc_test", region: "us" });
		await flush();
		expect(posthog.reset).not.toHaveBeenCalled();
		expect(posthog.identify).not.toHaveBeenCalled();
	});

	it("起動より前に聞かれた実験の振り分けも、起動を待って返す", async () => {
		posthog.getFeatureFlagResult.mockReturnValueOnce({
			key: "a",
			enabled: true,
			variant: "test",
			payload: undefined,
		});
		const variant = featureVariant("a");
		initAnalytics({ key: "phc_test", region: "us" });
		await expect(variant).resolves.toBe("test");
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

	it("URL の ? 以降・# 以降とプロフィールのユーザー名を落とす", () => {
		expect(sanitizeAnalyticsUrl("https://anipolis.net/profile/haru/likes?tab=1#top")).toBe(
			"https://anipolis.net/profile/:username/likes",
		);
		expect(sanitizeAnalyticsUrl("https://anipolis.net/auth?invite=ABCD")).toBe("https://anipolis.net/auth");
		expect(sanitizeAnalyticsUrl("/search?q=haru")).toBe("/search");
		expect(sanitizeAnalyticsUrl("/profile/haru")).toBe("/profile/:username");
		expect(sanitizeAnalyticsUrl("/profiles/haru")).toBe("/profiles/haru");
		expect(sanitizeAnalyticsUrl("https://x.com/someone/status/1?s=20")).toBe("https://x.com/someone/status/1");
		expect(sanitizeAnalyticsUrl("$direct")).toBe("$direct");
	});

	it("送る前に URL・参照元・パスとタイトルを削る（人の属性の中も）", () => {
		const event = {
			uuid: "u",
			event: "$pageview",
			properties: {
				$current_url: "https://anipolis.net/profile/haru?x=1",
				$pathname: "/profile/haru",
				$referrer: "https://anipolis.net/search?q=haru",
				$prev_pageview_pathname: "/profile/other",
				title: "はる (@haru) - Anipolis",
				$initial_person_info: { u: "https://anipolis.net/profile/haru", r: "https://x.com/?q=1" },
				room_kind: "episode_room",
			},
			$set_once: { $initial_current_url: "https://anipolis.net/auth?invite=ABCD" },
		} as unknown as CaptureResult;
		const result = sanitizeAnalyticsEvent(event);
		expect(result?.properties).toEqual({
			$current_url: "https://anipolis.net/profile/:username",
			$pathname: "/profile/:username",
			$referrer: "https://anipolis.net/search",
			$prev_pageview_pathname: "/profile/:username",
			$initial_person_info: { u: "https://anipolis.net/profile/:username", r: "https://x.com/" },
			room_kind: "episode_room",
		});
		expect(result?.$set_once).toEqual({ $initial_current_url: "https://anipolis.net/auth" });
	});
});
