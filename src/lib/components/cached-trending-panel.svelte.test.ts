import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pageState = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));

vi.mock("$app/env", () => ({ browser: true }));
vi.mock("$app/state", () => ({ page: pageState }));

import { clearTrendingCache } from "#lib/trending-cache.svelte.ts";
import CachedTrendingPanel from "./CachedTrendingPanel.svelte";

let cleanup: (() => Promise<void>) | null = null;

beforeEach(() => {
	clearTrendingCache();
});

afterEach(async () => {
	await cleanup?.();
	cleanup = null;
	vi.unstubAllGlobals();
});

function stubTrendingResponse(userId: string | null, tag: string) {
	const fetcher = vi.fn(
		async () =>
			new Response(
				JSON.stringify({ userId, trending: [{ name: tag, post_count: 5 }], animeTrending: [], complete: true }),
				{
					status: 200,
				},
			),
	);
	vi.stubGlobal("fetch", fetcher);
	return fetcher;
}

async function renderPanel(userId: string | null) {
	pageState.data = { user: userId ? { id: userId } : null };
	const target = document.createElement("div");
	document.body.appendChild(target);
	const component = mount(CachedTrendingPanel, { target });
	flushSync();
	// fetch → json → 状態の更新を待つ
	for (let i = 0; i < 5; i += 1) await tick();
	flushSync();
	cleanup = async () => {
		await unmount(component);
		target.remove();
	};
	return target;
}

function tagNames(target: HTMLElement) {
	return [...target.querySelectorAll(".trending-name")].map((el) => el.textContent?.trim());
}

describe("キャッシュ付きのトレンド欄", () => {
	it("取得したトレンドを出し、次のページでは取り直さない", async () => {
		const fetcher = stubTrendingResponse("user-a", "first");
		const target = await renderPanel("user-a");
		expect(tagNames(target)).toEqual(["#first"]);

		await cleanup?.();
		const next = await renderPanel("user-a");
		expect(tagNames(next)).toEqual(["#first"]);
		expect(fetcher).toHaveBeenCalledTimes(1);
	});

	it("キャッシュを捨てたら（ブロックした等）表示中のパネルが取り直す", async () => {
		const fetcher = stubTrendingResponse("user-a", "before");
		const target = await renderPanel("user-a");
		expect(tagNames(target)).toEqual(["#before"]);

		stubTrendingResponse("user-a", "after");
		clearTrendingCache();
		flushSync();
		for (let i = 0; i < 5; i += 1) await tick();
		flushSync();

		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(tagNames(target)).toEqual(["#after"]);
	});

	it("今のユーザーと違うユーザーの集計は出さない", async () => {
		// 切り替え前のアカウントの Cookie で集計された結果が届いた場合
		stubTrendingResponse("user-a", "for-a");
		const target = await renderPanel("user-b");
		expect(target.querySelector(".trending-panel")).toBeNull();
	});
});
