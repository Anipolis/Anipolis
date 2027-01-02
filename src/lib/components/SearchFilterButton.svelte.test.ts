import { mount, tick, unmount } from "svelte";
import { afterEach, expect, it, vi } from "vitest";
import type { SearchFilters } from "#lib/search-tabs.ts";
import SearchFilterButton from "./SearchFilterButton.svelte";

let cleanup: (() => Promise<void>) | null = null;
afterEach(async () => {
	await cleanup?.();
	vi.unstubAllGlobals();
	cleanup = null;
});

function render(filters: SearchFilters, disabled = false) {
	const onchange = vi.fn();
	const target = document.body.appendChild(document.createElement("div"));
	const props = $state({ filters, disabled, onchange });
	const component = mount(SearchFilterButton, { target, props });
	cleanup = async () => {
		await unmount(component);
		target.remove();
	};
	const trigger = target.querySelector<HTMLButtonElement>(".search-filter-trigger");
	const panel = () => target.querySelector(".search-filter-panel");
	return { target, trigger, panel, onchange, props };
}

it("押すと開き、選ぶたびに知らせて開いたままにし、Escape で閉じる", async () => {
	const { target, trigger, panel, onchange } = render({ period: "all", spoilers: false });
	expect(trigger?.getAttribute("aria-label")).toBe("フィルター");
	expect(panel()).toBeNull();

	trigger?.click();
	await tick();
	const week = [...target.querySelectorAll("button")].find((button) => button.textContent?.includes("1週間以内"));
	week?.click();
	target.querySelector<HTMLInputElement>('[role="switch"]')?.click();
	expect(onchange.mock.calls).toEqual([[{ period: "week" }], [{ spoilers: true }]]);
	expect(panel()).not.toBeNull();

	window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
	await tick();
	expect(panel()).toBeNull();
	expect(document.activeElement).toBe(trigger);
});

it("スマホの幅では、下から出るシートで開く", async () => {
	vi.stubGlobal("matchMedia", () => ({ matches: true }));
	const { target, trigger, panel, onchange } = render({ period: "all", spoilers: false });
	trigger?.click();
	await tick();
	expect(panel()).toBeNull();
	const sheet = target.querySelector("dialog .bottom-sheet");
	expect(sheet).not.toBeNull();
	sheet?.querySelector<HTMLInputElement>('[role="switch"]')?.click();
	expect(onchange).toHaveBeenCalledWith({ spoilers: true });

	sheet?.querySelector<HTMLButtonElement>('[aria-label="閉じる"]')?.click();
	await tick();
	expect(target.querySelector("dialog")).toBeNull();
});

it("効かないタブへ移ったら閉じ、投稿のタブへ戻っても勝手に開かない", async () => {
	vi.stubGlobal("matchMedia", () => ({ matches: true }));
	const { target, trigger, props } = render({ period: "all", spoilers: false });
	trigger?.click();
	await tick();
	expect(target.querySelector("dialog")).not.toBeNull();

	props.disabled = true;
	await tick();
	expect(target.querySelector("dialog")).toBeNull();

	props.disabled = false;
	await tick();
	expect(target.querySelector("dialog")).toBeNull();
	expect(trigger?.getAttribute("aria-expanded")).toBe("false");
});

it.each([
	{ from: "スマホ", narrow: true, shape: "dialog" },
	{ from: "PC", narrow: false, shape: ".search-filter-panel" },
])("$from の幅で開いたまま 960px をまたいだら閉じる", async ({ narrow, shape }) => {
	let matches = narrow;
	vi.stubGlobal("matchMedia", () => ({ matches }));
	const { target, trigger } = render({ period: "all", spoilers: false });
	trigger?.click();
	await tick();
	// 同じ側の中で幅や高さが変わっただけなら開いたまま
	window.dispatchEvent(new Event("resize"));
	await tick();
	expect(target.querySelector(shape)).not.toBeNull();

	matches = !narrow;
	window.dispatchEvent(new Event("resize"));
	await tick();
	expect(target.querySelector(shape)).toBeNull();
	expect(trigger?.getAttribute("aria-expanded")).toBe("false");
});

it("掛かっている条件を名前と印で伝える", () => {
	const { target, trigger } = render({ period: "week", spoilers: true });
	expect(trigger?.getAttribute("aria-label")).toBe("フィルター（1週間以内・ネタバレも表示）");
	expect(target.querySelector(".search-filter-dot")).not.toBeNull();
});

it("効かないタブでは押せず、印も出さない", () => {
	const { target, trigger } = render({ period: "week", spoilers: false }, true);
	expect(trigger?.disabled).toBe(true);
	expect(target.querySelector(".search-filter-dot")).toBeNull();
});
