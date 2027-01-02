import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ goto: vi.fn(async () => {}), replaceState: vi.fn() }));

vi.mock("$app/navigation", () => navigation);
vi.mock("$app/forms", () => ({ enhance: () => ({ destroy() {} }) }));
// 右の列のトレンドは /api/trending を呼ぶ。このテストには関係ないので取りに行かせない
vi.mock("#lib/trending-cache.svelte.ts", () => ({
	loadTrending: async () => null,
	peekTrending: () => null,
	trendingCacheGeneration: () => 0,
}));
vi.mock("$app/state", () => ({
	page: {
		get url() {
			return new URL(window.location.href);
		},
		state: {},
		data: {},
	},
	navigating: { type: null, from: null, to: null },
}));

import HomePage from "./+page.svelte";

const USER = { id: "u2", username: "bob", display_name: "ぼぶ", avatar_url: null };

/** n が大きいほど新しい記録。1件ずつ別の行になるよう、1時間おきにする（30分以内はまとめられる） */
function activity(n: number) {
	return {
		id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
		created_at: new Date(Date.UTC(2026, 11, 1, n)).toISOString(),
		status: "watching" as const,
		score: null,
		user: USER,
		anime: { id: String(n), title: `作品${n}`, cover_url: null },
		like_count: 0,
		liked: false,
	};
}
function activityPage(from: number, to: number, more: boolean) {
	const items = [];
	for (let n = from; n >= to; n -= 1) items.push(activity(n));
	const last = items[items.length - 1];
	return { items, nextCursor: more && last ? { createdAt: last.created_at, id: last.id } : null };
}

function pageData(first: ReturnType<typeof activityPage>) {
	return {
		profile: { id: "me", username: "me", avatar_url: null },
		session: { access_token: "t" },
		user: { id: "me" },
		tab: "activity",
		before: null,
		timeline: Promise.resolve({ posts: [], nextCursor: null }),
		activity: Promise.resolve(first),
		pageExtras: Promise.resolve({
			guestPopularAnime: [],
			liveRooms: [],
			initialAnime: null,
			initialExchangeId: null,
			initialExchangeShare: null,
			initialCollectionShare: null,
			initialContent: "",
			watchingAnime: [],
			welcome: { show: false, listEmpty: false, followsNobody: false, suggestions: [] },
		}),
	};
}

async function settle() {
	for (let i = 0; i < 10; i += 1) await Promise.resolve();
	flushSync();
}

describe("ホームの「さらに読み込む」", () => {
	beforeEach(() => {
		window.history.replaceState({}, "", "/?tab=activity");
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("押すと別のページへ移らず、続きが下に足される。最後まで読んだらボタンを消す", async () => {
		const fetchMock = vi.fn(
			async (_url: string) => new Response(JSON.stringify(activityPage(2, 1, false)), { status: 200 }),
		);
		vi.stubGlobal("fetch", fetchMock);
		const target = document.createElement("div");
		document.body.appendChild(target);
		const component = mount(HomePage, { target, props: { data: pageData(activityPage(4, 3, true)) } as never });
		await settle();

		const titles = () => Array.from(target.querySelectorAll(".activity-anime-title"), (title) => title.textContent);
		const button = () => target.querySelector<HTMLButtonElement>("button.load-more-btn");
		expect(titles()).toEqual(["作品4", "作品3"]);
		// リンクではなくボタン（ページを移らない）
		expect(target.querySelector("a.load-more-btn")).toBeNull();
		expect(button()?.textContent?.trim()).toBe("さらに読み込む");

		button()?.click();
		flushSync();
		expect(button()?.disabled).toBe(true);
		expect(button()?.textContent?.trim()).toBe("読み込み中…");
		await settle();

		// 取りに行くのは一覧の続きだけ。いま出ている最後の行を目印にする
		const requested = new URL(String(fetchMock.mock.calls[0]?.[0]), "http://localhost");
		expect(requested.pathname).toBe("/api/timeline");
		expect(requested.searchParams.get("tab")).toBe("activity");
		expect(requested.searchParams.get("before_id")).toBe(activity(3).id);
		expect(titles()).toEqual(["作品4", "作品3", "作品2", "作品1"]);
		expect(button()).toBeNull();
		expect(navigation.goto).not.toHaveBeenCalled();

		await unmount(component);
		target.remove();
	});

	it("読み込めなかったら、その場で伝えて押し直せる", async () => {
		const fetchMock = vi
			.fn<() => Promise<Response>>()
			.mockResolvedValueOnce(new Response("{}", { status: 503 }))
			.mockResolvedValueOnce(new Response(JSON.stringify(activityPage(2, 1, false)), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		const target = document.createElement("div");
		document.body.appendChild(target);
		const component = mount(HomePage, { target, props: { data: pageData(activityPage(4, 3, true)) } as never });
		await settle();

		const button = () => target.querySelector<HTMLButtonElement>("button.load-more-btn");
		button()?.click();
		await settle();
		expect(target.querySelector(".load-more-error")?.textContent).toContain("続きを読み込めませんでした");
		expect(target.querySelectorAll(".activity-anime-title")).toHaveLength(2);
		expect(button()?.disabled).toBe(false);

		button()?.click();
		await settle();
		expect(target.querySelector(".load-more-error")).toBeNull();
		expect(target.querySelectorAll(".activity-anime-title")).toHaveLength(4);

		await unmount(component);
		target.remove();
	});
});
