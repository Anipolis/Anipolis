import { afterEach, expect, it, vi } from "vitest";
import { timelineScroll } from "./timelineScroll";

afterEach(() => {
	vi.unstubAllGlobals();
	document.body.innerHTML = "";
});

it("preserves a paused reader's visible post when earlier content grows", async () => {
	let resize = () => {};
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(callback: () => void) {
				resize = callback;
			}
			observe() {}
			disconnect() {}
		},
	);
	const list = document.body.appendChild(document.createElement("div"));
	const content = list.appendChild(document.createElement("div"));
	const post = content.appendChild(document.createElement("div"));
	post.dataset["postId"] = "first";
	let postTop = 120;
	list.scrollTop = 100;
	Object.defineProperty(list, "scrollHeight", { get: () => 1000 });
	vi.spyOn(list, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, 600, 400));
	vi.spyOn(post, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, postTop - list.scrollTop, 600, 46));
	const action = timelineScroll(list, { following: false, newestFirst: false });
	try {
		postTop += 80;
		resize();
		expect(list.scrollTop).toBe(180);
		expect(post.getBoundingClientRect().top).toBe(20);
		// Resuming follow by scrolling near the latest edge must not snap to it.
		action.update({ following: true, newestFirst: false });
		await Promise.resolve();
		expect(list.scrollTop).toBe(180);
		// The next content change brings a following list to the latest post.
		resize();
		expect(list.scrollTop).toBe(1000);
		// An unchanged render must not pull a user back during the first frames of scrolling away.
		list.scrollTop = 970;
		action.update({ following: true, newestFirst: false });
		await Promise.resolve();
		expect(list.scrollTop).toBe(970);
	} finally {
		action.destroy();
	}
});

it("keeps following the latest post when only the viewport shrinks", () => {
	const observed = new Set<Element>();
	let resize = () => {};
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(callback: () => void) {
				resize = callback;
			}
			observe(target: Element) {
				observed.add(target);
			}
			disconnect() {}
		},
	);
	const list = document.body.appendChild(document.createElement("div"));
	list.appendChild(document.createElement("div"));
	// Content height is fixed; the composer growing only shrinks the list itself.
	Object.defineProperty(list, "scrollHeight", { get: () => 1000 });
	const action = timelineScroll(list, { following: true, newestFirst: false });
	try {
		list.scrollTop = 600;
		expect(observed.has(list)).toBe(true);
		resize();
		expect(list.scrollTop).toBe(1000);
	} finally {
		action.destroy();
	}
});

it("opens a clicked row downward even while following the latest post", () => {
	let resize = () => {};
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(callback: () => void) {
				resize = callback;
			}
			observe() {}
			disconnect() {}
		},
	);
	const list = document.body.appendChild(document.createElement("div"));
	const content = list.appendChild(document.createElement("div"));
	const post = content.appendChild(document.createElement("div"));
	post.dataset["postId"] = "middle";
	let contentHeight = 1000;
	let postHeight = 46;
	const postTop = 700;
	list.scrollTop = 600;
	Object.defineProperty(list, "scrollHeight", { get: () => contentHeight });
	vi.spyOn(list, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, 600, 400));
	vi.spyOn(post, "getBoundingClientRect").mockImplementation(
		() => new DOMRect(0, postTop - list.scrollTop, 600, postHeight),
	);
	const action = timelineScroll(list, { following: true, newestFirst: false });
	try {
		// 行を押して操作と返信が開く: 最新へ寄せず、行の上端は動かない（下へ開く）
		post.click();
		postHeight = 126;
		contentHeight = 1080;
		resize();
		expect(list.scrollTop).toBe(600);
		// 返信が後から読み込まれて入りきらなくなったら、入りきらない分だけ送る
		postHeight = 346;
		contentHeight = 1300;
		resize();
		expect(list.scrollTop).toBe(646);
		// 行の高さが変わらない変化（新しい投稿）は、今までどおり最新へ寄せる
		contentHeight = 1400;
		resize();
		expect(list.scrollTop).toBe(1400);
	} finally {
		action.destroy();
	}
});
