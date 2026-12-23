import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import CollectionSearch from "./CollectionSearch.svelte";

const ANIME = { id: 1, title: "けいおん!", cover_url: null, aired_from: "2009-04-03", type: "TV" };

/** 検索窓を画面の top の位置に置いたことにして、言葉を打ち、結果が出るまで待つ */
async function searchAt(top: number, direction: "up" | "down") {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Response(JSON.stringify([ANIME]), { status: 200 })),
	);
	Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
	const target = document.createElement("div");
	document.body.appendChild(target);
	const component = mount(CollectionSearch, {
		target,
		props: { addedIds: new Set<number>(), full: false, direction, label: "作品を探して足す", onpick: () => {} },
	});
	flushSync();
	const field = target.querySelector<HTMLElement>(".collection-search-field");
	if (!field) throw new Error("search field was not rendered");
	field.getBoundingClientRect = () => new DOMRect(900, top, 240, 40);
	const input = target.querySelector<HTMLInputElement>("input");
	if (!input) throw new Error("search input was not rendered");
	input.value = "けい";
	input.dispatchEvent(new Event("input", { bubbles: true }));
	flushSync();
	const results = () => target.querySelector<HTMLElement>(".collection-search-results");
	return {
		results,
		cleanup: async () => {
			await unmount(component);
			target.remove();
		},
	};
}

describe("コレクションの作品検索の、結果を出す向き", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("上へ開く指定でも、上に入りきらず下のほうが広ければ、下へ開く", async () => {
		const { results, cleanup } = await searchAt(370, "up");
		expect(results()?.classList.contains("collection-search-results--down")).toBe(true);
		// 下の空き（800 - 410 - すき間 14）に収める
		expect(results()?.style.maxHeight).toBe("376px");
		await cleanup();
	});

	it("上に入るなら、指定どおり上へ開く", async () => {
		const { results, cleanup } = await searchAt(700, "up");
		expect(results()?.classList.contains("collection-search-results--up")).toBe(true);
		expect(results()?.style.maxHeight).toBe("480px");
		await cleanup();
	});

	it("下へ開く指定は向きを変えず、高さだけ空きに合わせる", async () => {
		const { results, cleanup } = await searchAt(500, "down");
		expect(results()?.classList.contains("collection-search-results--down")).toBe(true);
		expect(results()?.style.maxHeight).toBe("246px");
		await cleanup();
	});

	it("スマホ用のボタンを押すと全画面の作品選びが開き、足しても閉じない", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(JSON.stringify([ANIME]), { status: 200 })),
		);
		const picked: number[] = [];
		const props = $state({
			addedIds: new Set<number>(),
			full: false,
			direction: "down" as const,
			label: "作品を探して足す",
			onpick: (anime: { id: number }) => {
				picked.push(anime.id);
				props.addedIds = new Set([...props.addedIds, anime.id]);
			},
		});
		const target = document.createElement("div");
		document.body.appendChild(target);
		const component = mount(CollectionSearch, { target, props });
		flushSync();

		target.querySelector<HTMLButtonElement>(".collection-search-trigger")?.click();
		flushSync();
		const sheet = () => target.querySelector<HTMLElement>(".anime-search-modal");
		expect(sheet()).not.toBeNull();

		const input = sheet()?.querySelector<HTMLInputElement>("input[type=search]");
		if (!input) throw new Error("sheet input was not rendered");
		input.value = "けい";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await new Promise((resolve) => setTimeout(resolve, 300));
		flushSync();
		const row = () => sheet()?.querySelector<HTMLButtonElement>(".anime-search-results button");
		row()?.click();
		flushSync();

		expect(picked).toEqual([ANIME.id]);
		expect(sheet()).not.toBeNull();
		expect(row()?.textContent).toContain("追加済み");
		expect(row()?.disabled).toBe(true);

		await unmount(component);
		target.remove();
	});
});
