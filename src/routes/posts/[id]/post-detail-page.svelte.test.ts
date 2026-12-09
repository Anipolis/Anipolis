import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTimelinePosts } from "#lib/components/fixtures/timeline.ts";
import type { Post } from "#lib/types.ts";

vi.mock("$app/forms", () => ({ enhance: () => ({ destroy() {} }) }));
vi.mock("$app/navigation", () => ({ goto: vi.fn(), replaceState: vi.fn(), invalidateAll: vi.fn() }));
// 右の列のトレンドは /api/trending を呼ぶ。このテストには関係ないので取りに行かせない
vi.mock("#lib/trending-cache.svelte.ts", () => ({
	loadTrending: async () => null,
	peekTrending: () => null,
	trendingCacheGeneration: () => 0,
}));
vi.mock("$app/state", () => ({
	page: { url: new URL("http://localhost/posts/post-0"), params: { id: "post-0" }, state: {}, data: {} },
}));

import PostPage from "./+page.svelte";

type Thread = { post: Post; parentPost: Post | null };

function fixture(index: number): Post {
	const post = makeTimelinePosts()[index];
	if (!post) throw new Error("Missing fixture post");
	return post;
}

function pageData(enrichedData: Promise<Thread>) {
	return {
		post: { content: "本文" },
		enrichedData,
		meta: { title: "投稿 - Anipolis", description: "本文", image: null },
		profile: { id: "me", username: "me", display_name: null, avatar_url: null },
		session: { access_token: "t" },
		currentUserId: "me",
	};
}

/** 実際の再取得はストリーミングで保留になるので、解決を外から決められる Promise を使う */
function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

async function settle() {
	for (let i = 0; i < 10; i += 1) await Promise.resolve();
	flushSync();
}

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const dispose of cleanup.splice(0)) await dispose();
	document.body.innerHTML = "";
	vi.unstubAllGlobals();
});

beforeEach(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => Response.json({ replies: [], nextCursor: null, hasMore: false })),
	);
});

async function mountPage(data: ReturnType<typeof pageData>) {
	const props = $state({ data, form: null });
	const target = document.body.appendChild(document.createElement("div"));
	const component = mount(PostPage, { target, props: props as never });
	cleanup.push(() => unmount(component));
	await settle();
	return { props, target };
}

describe("投稿 1 件のページ", () => {
	it("タイムラインと同じ行を、開いた状態で出す（専用の見た目は持たない）", async () => {
		const { target } = await mountPage(pageData(Promise.resolve({ post: fixture(0), parentPost: null })));
		const rows = target.querySelectorAll(".post-row");
		expect(rows).toHaveLength(1);
		expect(rows[0]?.classList.contains("post-row--highlight")).toBe(true);
		expect(rows[0]?.querySelector('.post-footer [aria-label="返信"]')).not.toBeNull();
		// 入力欄は返信ボタンを押すまで出さない
		expect(rows[0]?.classList.contains("post-row--selected")).toBe(true);
		expect(rows[0]?.querySelector(".post-reply-form")).toBeNull();
		expect(target.querySelector(".post-detail")).toBeNull();
	});

	it("返信のときは返信先を上に出し、指した返信だけを開いて目立たせる", async () => {
		const reply = { ...fixture(1), parent_id: fixture(0).id };
		const { target } = await mountPage(pageData(Promise.resolve({ post: reply, parentPost: fixture(0) })));
		const rows = [...target.querySelectorAll(".post-row")];
		expect(rows).toHaveLength(2);
		expect(rows[0]?.classList.contains("post-row--highlight")).toBe(false);
		expect(rows[0]?.classList.contains("post-row--selected")).toBe(false);
		expect(rows[1]?.classList.contains("post-row--highlight")).toBe(true);
		expect(rows[1]?.classList.contains("post-row--selected")).toBe(true);
	});

	it("再取得中も、表示をスケルトンに戻さない（#296）", async () => {
		const first = { post: fixture(0), parentPost: null };
		const { props, target } = await mountPage(pageData(Promise.resolve(first)));
		const row = target.querySelector(".post-row");
		expect(row).not.toBeNull();

		const reload = deferred<Thread>();
		props.data = pageData(reload.promise);
		await settle();
		expect(target.querySelector(".posts-loading-spinner")).toBeNull();
		expect(target.querySelector(".post-row")).toBe(row);

		reload.resolve(first);
		await settle();
		expect(target.querySelector(".post-row")).toBe(row);
	});

	it("最初の読み込みに失敗したら、空の表示ではなく再読み込みを出す", async () => {
		const { target } = await mountPage(pageData(Promise.reject(new Error("db down"))));
		expect(target.querySelector("[role=alert]")?.textContent).toContain("投稿を読み込めませんでした");
		expect(target.querySelector(".post-row")).toBeNull();
	});
});
