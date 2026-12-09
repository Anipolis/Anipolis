import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Notification } from "#lib/types.ts";

// 右の列のトレンドは /api/trending を呼ぶ。このテストには関係ないので取りに行かせない
vi.mock("#lib/trending-cache.svelte.ts", () => ({
	loadTrending: async () => null,
	peekTrending: () => null,
	trendingCacheGeneration: () => 0,
}));

vi.mock("$app/state", () => ({
	page: { url: new URL("http://localhost/notifications"), params: {}, state: {}, data: {} },
}));

import NotificationsPage from "./+page.svelte";

function notification(id: string, read: boolean): Notification {
	return {
		id,
		type: "follow",
		read,
		created_at: "2026-12-09T00:00:00Z",
		actor_username: `user-${id}`,
		actor_display_name: `ユーザー${id}`,
		actor_avatar_url: null,
	} as Notification;
}

function pageData(notifications: Notification[], unreadCount: number) {
	return {
		notifications,
		nextCursor: null,
		isContinuation: false,
		unreadCount,
	};
}

let target: HTMLElement;
let component: ReturnType<typeof mount> | null = null;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
	target = document.createElement("div");
	document.body.append(target);
	fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
	vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
	if (component) await unmount(component);
	component = null;
	target.remove();
	vi.unstubAllGlobals();
});

describe("通知ページの未読の印", () => {
	it("開く前に未読だった通知だけに印を付け、読み上げに「未読」と伝える", async () => {
		component = mount(NotificationsPage, {
			target,
			props: { data: pageData([notification("a", false), notification("b", true)], 1) } as never,
		});
		flushSync();

		const items = [...target.querySelectorAll(".notification-item")];
		expect(items).toHaveLength(2);
		expect(items[0]?.classList.contains("notification-item--unread")).toBe(true);
		expect(items[0]?.querySelector(".sr-only")?.textContent).toBe("未読");
		expect(items[1]?.classList.contains("notification-item--unread")).toBe(false);
		expect(items[1]?.querySelector(".sr-only")).toBeNull();
	});

	it("既読にする呼び出しが済んでも、開いている間は印を残す", async () => {
		component = mount(NotificationsPage, {
			target,
			props: { data: pageData([notification("a", false)], 1) } as never,
		});
		flushSync();
		for (let i = 0; i < 5; i += 1) await Promise.resolve();
		flushSync();

		expect(fetchMock).toHaveBeenCalledWith("/api/notifications/read", expect.objectContaining({ method: "POST" }));
		expect(target.querySelector(".notification-item--unread")).not.toBeNull();
	});
});

describe("通知ページの「さらに読み込む」", () => {
	/** n が大きいほど新しい通知 */
	function numbered(n: number, activityId: string | null = null): Notification {
		return {
			...notification(String(n), true),
			id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
			created_at: new Date(Date.UTC(2026, 11, 1, n)).toISOString(),
			...(activityId ? { type: "activity_like", activity_id: activityId, activity_like_others: 0 } : {}),
		} as Notification;
	}
	const cursorOf = (notif: Notification) => ({ createdAt: notif.created_at, id: notif.id });
	const shown = () =>
		[...target.querySelectorAll(".notification-item")].map((item) =>
			item.querySelector(".notification-text")?.textContent?.replace(/\s+/g, " ").trim(),
		);
	const button = () => target.querySelector<HTMLButtonElement>("button.load-more-btn");
	async function settle() {
		for (let i = 0; i < 10; i += 1) await Promise.resolve();
		flushSync();
	}

	it("押すと別のページへ移らず、より前の通知が下に足される", async () => {
		fetchMock.mockImplementation(
			async () => new Response(JSON.stringify({ items: [numbered(2), numbered(1)], nextCursor: null })),
		);
		component = mount(NotificationsPage, {
			target,
			props: {
				data: { ...pageData([numbered(4), numbered(3)], 0), nextCursor: cursorOf(numbered(3)) },
			} as never,
		});
		flushSync();
		expect(target.querySelectorAll(".notification-item")).toHaveLength(2);
		// リンクではなくボタン（ページを移らない）
		expect(target.querySelector("a.load-more-btn")).toBeNull();

		button()?.click();
		await settle();

		const requested = new URL(String(fetchMock.mock.calls[0]?.[0]), "http://localhost");
		expect(requested.pathname).toBe("/api/notifications");
		expect(requested.searchParams.get("before_id")).toBe(numbered(3).id);
		expect(shown().map((text) => text?.slice(0, 5))).toEqual(["ユーザー4", "ユーザー3", "ユーザー2", "ユーザー1"]);
		expect(button()).toBeNull();
	});

	it("足したあとに同じ記録への新しいいいねが先頭に入ったら、足した分の前のまとまりは出さない", async () => {
		fetchMock.mockImplementation(
			async () =>
				new Response(JSON.stringify({ items: [numbered(2, "activity-x"), numbered(1)], nextCursor: null })),
		);
		const props = $state({
			data: { ...pageData([numbered(4), numbered(3)], 0), nextCursor: cursorOf(numbered(3)) },
		});
		component = mount(NotificationsPage, { target, props: props as never });
		flushSync();
		button()?.click();
		await settle();
		expect(target.querySelectorAll(".notification-item")).toHaveLength(4);

		// 読み直しで、同じ記録への新しいいいね（6）が先頭に入り、3 は先頭のページから押し出された
		props.data = {
			...pageData([numbered(6, "activity-x"), numbered(4)], 0),
			nextCursor: cursorOf(numbered(4)),
		};
		flushSync();

		// 6（まとまり）・4・3（押し出された分）・1。2 は 6 と同じ記録なので出さない
		expect(target.querySelectorAll(".notification-item")).toHaveLength(4);
		expect(shown().filter((text) => text?.includes("アクティビティにいいね"))).toHaveLength(1);
	});
});
