import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Anime, TrendingHashtag } from "#lib/types.ts";

vi.mock("$app/state", () => ({ page: { data: { user: { id: "user-1" } } } }));

import TrendingPanel from "./TrendingPanel.svelte";

let cleanup: (() => Promise<void>) | null = null;

afterEach(async () => {
	await cleanup?.();
	cleanup = null;
});

function renderPanel(animeTrending: Partial<Anime>[], trending: TrendingHashtag[] = []) {
	const target = document.createElement("div");
	document.body.appendChild(target);
	const component = mount(TrendingPanel, {
		target,
		props: { trending, animeTrending: animeTrending as Anime[] },
	});
	flushSync();
	cleanup = async () => {
		await unmount(component);
		target.remove();
	};
	return target;
}

describe("アニメトレンドの画像の並び", () => {
	it("画像だけでも順位・題名・件数を読み上げられる", () => {
		const target = renderPanel([
			{ id: "1", title: "作品A", cover_url: "https://example.com/a.avif", recent_count: 12 },
		]);
		const tile = target.querySelector(".poster-tile");
		expect(tile?.getAttribute("aria-label")).toBe("1位 作品A 12件");
		expect(tile?.getAttribute("href")).toBe("/anime/1");
	});

	it("カバーを出さない作品は題名を文字で出す枠にする", () => {
		const target = renderPanel([{ id: "1", title: "作品A", cover_url: null, recent_count: 3 }]);
		const tile = target.querySelector(".poster-tile");
		expect(tile?.classList.contains("poster-tile--no-cover")).toBe(true);
		expect(tile?.querySelector("img")).toBeNull();
		expect(tile?.textContent).toContain("作品A");
	});

	it("順位ごとに1行ずつずらして置く", () => {
		const target = renderPanel([
			{ id: "1", title: "作品A", cover_url: null, recent_count: 3 },
			{ id: "2", title: "作品B", cover_url: null, recent_count: 2 },
		]);
		const rows = [...target.querySelectorAll<HTMLElement>(".anime-trending-grid li")].map((li) => li.style.gridRow);
		expect(rows).toEqual(["1 / span 2", "2 / span 2"]);
	});
});

describe("トレンドの小見出し", () => {
	const subheadings = (target: HTMLElement) =>
		[...target.querySelectorAll(".trending-subheader")].map((el) => el.firstChild?.textContent?.trim());

	it("ハッシュタグとアニメを同じ小見出しで並べ、アニメには作品一覧のトレンドへの続きを置く", () => {
		const target = renderPanel(
			[{ id: "1", title: "作品A", cover_url: null, recent_count: 3 }],
			[{ name: "タグA", post_count: 5 } as TrendingHashtag],
		);
		expect(target.querySelector(".trending-header")?.textContent?.trim()).toBe("トレンド");
		expect(subheadings(target)).toEqual(["ハッシュタグ", "アニメ"]);
		expect(target.querySelector(".trending-more")?.getAttribute("href")).toBe("/anime?tab=trending");
	});

	it("空の小見出しは出さない", () => {
		const target = renderPanel([{ id: "1", title: "作品A", cover_url: null, recent_count: 3 }]);
		expect(subheadings(target)).toEqual(["アニメ"]);
		expect(target.querySelector(".trending-empty")).toBeNull();
	});

	it("ハッシュタグも話題の作品も無いときはパネルごと出さない", () => {
		const target = renderPanel([{ id: "1", title: "作品A", cover_url: null, recent_count: 0 }]);
		expect(target.querySelector(".trending-panel")).toBeNull();
	});
});
