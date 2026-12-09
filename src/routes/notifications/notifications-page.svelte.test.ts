import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Notification } from "#lib/types.ts";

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
		trending: [],
		animeTrending: [],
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
