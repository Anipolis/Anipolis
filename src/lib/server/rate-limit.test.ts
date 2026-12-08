import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isApiRateLimited, isRateLimited, isRoomPostsRateLimited } from "./rate-limit";

describe("isRateLimited", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("allows requests within the limit", () => {
		const key = `test-${Math.random()}`;
		expect(isRateLimited(key, 3, 1000)).toBe(false);
		expect(isRateLimited(key, 3, 1000)).toBe(false);
		expect(isRateLimited(key, 3, 1000)).toBe(false);
	});

	it("blocks requests over the limit", () => {
		const key = `test-${Math.random()}`;
		for (let i = 0; i < 3; i += 1) isRateLimited(key, 3, 1000);
		expect(isRateLimited(key, 3, 1000)).toBe(true);
	});

	it("resets counts after the window", () => {
		const key = `test-${Math.random()}`;
		for (let i = 0; i < 4; i += 1) isRateLimited(key, 3, 1000);
		expect(isRateLimited(key, 3, 1000)).toBe(true);
		vi.advanceTimersByTime(1001);
		expect(isRateLimited(key, 3, 1000)).toBe(false);
	});

	it("counts each key independently", () => {
		const keyA = `test-a-${Math.random()}`;
		const keyB = `test-b-${Math.random()}`;
		for (let i = 0; i < 4; i += 1) isRateLimited(keyA, 3, 1000);
		expect(isRateLimited(keyB, 3, 1000)).toBe(false);
	});
});

describe("isApiRateLimited", () => {
	it("does not limit unmatched paths", () => {
		for (let i = 0; i < 100; i += 1) {
			expect(isApiRateLimited("/api/unknown", "GET", "ip-x")).toBe(false);
		}
	});

	it("does not apply method-specific rules to other methods", () => {
		for (let i = 0; i < 100; i += 1) {
			expect(isApiRateLimited("/api/posts", "GET", "ip-method-test")).toBe(false);
		}
	});

	it("limits uploads over 10 requests per minute", () => {
		const ip = `ip-${Math.random()}`;
		for (let i = 0; i < 10; i += 1) {
			expect(isApiRateLimited("/api/upload", "POST", ip)).toBe(false);
		}
		expect(isApiRateLimited("/api/upload", "POST", ip)).toBe(true);
	});

	it("limits notification read marking to 30 POSTs per minute", () => {
		const ip = `ip-notification-read-${Math.random()}`;
		for (let i = 0; i < 30; i += 1) {
			expect(isApiRateLimited("/api/notifications/read", "POST", ip)).toBe(false);
		}
		expect(isApiRateLimited("/api/notifications/read", "POST", ip)).toBe(true);
		expect(isApiRateLimited("/api/notifications/read", "GET", ip)).toBe(false);
	});

	it("keeps search limits isolated by IP", () => {
		const ipA = `ip-a-${Math.random()}`;
		const ipB = `ip-b-${Math.random()}`;
		for (let i = 0; i < 31; i += 1) isApiRateLimited("/api/anime/search", "GET", ipA);
		expect(isApiRateLimited("/api/anime/search", "GET", ipA)).toBe(true);
		expect(isApiRateLimited("/api/anime/search", "GET", ipB)).toBe(false);
	});

	it("ルームの新着取得は、IP 単位では毎秒1回のペース（60回/分）で止めない", () => {
		const ip = `ip-${Math.random()}`;
		for (let i = 0; i < 120; i += 1) {
			expect(isApiRateLimited("/api/rooms/posts", "GET", ip)).toBe(false);
		}
	});
});

describe("isRoomPostsRateLimited", () => {
	it("ログイン中は、同じ IP でもユーザーごとに数える", () => {
		const ip = `ip-${Math.random()}`;
		const userA = `user-a-${Math.random()}`;
		const userB = `user-b-${Math.random()}`;
		for (let i = 0; i < 120; i += 1) {
			expect(isRoomPostsRateLimited(userA, ip)).toBe(false);
		}
		expect(isRoomPostsRateLimited(userA, ip)).toBe(true);
		expect(isRoomPostsRateLimited(userB, ip)).toBe(false);
	});

	it("未ログインは IP 単位で数え、ログイン中の人の分とは分ける", () => {
		const ip = `ip-${Math.random()}`;
		for (let i = 0; i < 120; i += 1) {
			expect(isRoomPostsRateLimited(null, ip)).toBe(false);
		}
		expect(isRoomPostsRateLimited(null, ip)).toBe(true);
		expect(isRoomPostsRateLimited(null, `ip-${Math.random()}`)).toBe(false);
		expect(isRoomPostsRateLimited(`user-${Math.random()}`, ip)).toBe(false);
	});
});
