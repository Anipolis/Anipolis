import { type ComponentProps, flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import AnimeCard from "./AnimeCard.svelte";

type AnimeCardScore = ComponentProps<typeof AnimeCard>["score"];

const anime = {
	id: "1",
	title: "テスト作品",
	title_en: null,
	cover_url: null,
	season: null,
	type: null,
	broadcast_day: null,
	computed_broadcast_status: "unknown" as const,
};

let cleanup: (() => Promise<void>) | null = null;

afterEach(async () => {
	await cleanup?.();
	cleanup = null;
});

function render(score: AnimeCardScore): HTMLElement {
	const target = document.createElement("div");
	document.body.appendChild(target);
	const component = mount(AnimeCard, { target, props: { anime, href: "/anime/1", score } });
	flushSync();
	cleanup = async () => {
		await unmount(component);
		target.remove();
	};
	return target;
}

describe("AnimeCard の自分のスコア", () => {
	it("未評価は星だけを出し、押すとスコアを付けられる", () => {
		const onclick = vi.fn();
		const target = render({ kind: "personal", value: null, label: "自分のスコア", mine: true, onclick });
		const button = target.querySelector<HTMLButtonElement>(".anime-score-btn");
		expect(button?.getAttribute("aria-label")).toBe("自分のスコアを付ける");
		expect(button?.classList.contains("anime-score--none")).toBe(true);
		expect(button?.textContent?.trim()).toBe("★");
		button?.click();
		expect(onclick).toHaveBeenCalledOnce();
	});

	it("評価済みは星と点数を出す", () => {
		const target = render({ kind: "personal", value: 8, label: "自分のスコア", mine: true, onclick: () => {} });
		const button = target.querySelector<HTMLButtonElement>(".anime-score-btn");
		expect(button?.getAttribute("aria-label")).toBe("自分のスコア: 8（変更）");
		expect(button?.classList.contains("anime-score--none")).toBe(false);
		expect(button?.textContent?.replace(/\s/g, "")).toBe("★8");
	});
});
