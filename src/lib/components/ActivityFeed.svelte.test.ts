import { flushSync, mount, unmount } from "svelte";
import { describe, expect, it } from "vitest";
import type { MylistActivity } from "#lib/activity.ts";
import ActivityFeed from "./ActivityFeed.svelte";

const USER = { id: "u1", username: "alice", display_name: "ありす", avatar_url: null };

/** 同じ人が1分おきに視聴予定へ入れた作品（新しい順）。30分以内なので1つにまとまる */
function activities(count: number): MylistActivity[] {
	return Array.from({ length: count }, (_, index) => ({
		id: `a${index}`,
		created_at: new Date(Date.UTC(2026, 11, 24, 12, 30 - index)).toISOString(),
		status: "plan_to_watch" as const,
		score: null,
		user: USER,
		anime: { id: String(index + 1), title: `作品${index + 1}`, cover_url: null },
		like_count: 0,
		liked: false,
	}));
}

function render(count: number) {
	const target = document.createElement("div");
	document.body.appendChild(target);
	const component = mount(ActivityFeed, { target, props: { items: activities(count), canLike: true } });
	flushSync();
	return {
		target,
		titles: () => Array.from(target.querySelectorAll(".activity-anime-title"), (title) => title.textContent),
		cleanup: async () => {
			await unmount(component);
			target.remove();
		},
	};
}

describe("アクティビティのまとまり", () => {
	it("3作品までは、たたまずに作品ごとの行を並べる", async () => {
		const { target, titles, cleanup } = render(3);
		expect(target.querySelector(".activity-text")?.textContent).toContain("3作品を");
		expect(titles()).toEqual(["作品1", "作品2", "作品3"]);
		// 作品ごとにいいねできる。「広げる」「たたむ」は出さない
		expect(target.querySelectorAll(".activity-like-btn")).toHaveLength(3);
		expect(target.querySelector(".activity-collapsed")).toBeNull();
		expect(target.querySelector(".activity-toggle")).toBeNull();
		await cleanup();
	});

	it("4作品以上は表紙の並びにたたみ、広げると作品ごとの行になる", async () => {
		const { target, titles, cleanup } = render(7);
		const collapsed = target.querySelector<HTMLButtonElement>(".activity-collapsed");
		expect(collapsed?.getAttribute("aria-label")).toBe("7作品を広げる");
		expect(titles()).toEqual([]);
		// 表紙は5つまで、残りは「+2」
		expect(target.querySelectorAll(".activity-cover")).toHaveLength(5);
		expect(target.querySelector(".activity-cover-more")?.textContent).toBe("+2");

		collapsed?.click();
		flushSync();
		expect(titles()).toHaveLength(7);
		const toggle = target.querySelector<HTMLButtonElement>(".activity-toggle");
		expect(toggle?.textContent).toContain("たたむ");

		toggle?.click();
		flushSync();
		expect(titles()).toEqual([]);
		await cleanup();
	});

	it("4作品ちょうどから、たたむ", async () => {
		const { target, titles, cleanup } = render(4);
		expect(target.querySelector(".activity-collapsed")).not.toBeNull();
		expect(titles()).toEqual([]);
		await cleanup();
	});
});
