import { flushSync, mount, unmount } from "svelte";
import { describe, expect, it } from "vitest";
import ActivityAnimeLine from "./ActivityAnimeLine.svelte";

function render(props: {
	title: string;
	coverUrl: string | null;
	note?: string;
	score?: number | null;
	scoreMine?: boolean;
}) {
	const target = document.createElement("div");
	document.body.appendChild(target);
	const component = mount(ActivityAnimeLine, { target, props });
	flushSync();
	return {
		target,
		cleanup: async () => {
			await unmount(component);
			target.remove();
		},
	};
}

describe("作品の1行（アクティビティ・通知で共通）", () => {
	it("作品名だけなら、下の行は出さない", async () => {
		const { target, cleanup } = render({ title: "作品A", coverUrl: null });
		expect(target.querySelector(".activity-anime-title")?.textContent).toBe("作品A");
		expect(target.querySelector(".activity-anime-sub")).toBeNull();
		// 表紙が無くても、同じ大きさの場所は取る
		expect(target.querySelector(".activity-anime-cover")).not.toBeNull();
		expect(target.querySelector("img")).toBeNull();
		await cleanup();
	});

	it("薄い文字とスコアを、作品名の下に並べる", async () => {
		const { target, cleanup } = render({
			title: "作品A",
			coverUrl: null,
			note: "を完了にしました",
			score: 8,
			scoreMine: true,
		});
		expect(target.querySelector(".activity-anime-note")?.textContent).toBe("を完了にしました");
		const score = target.querySelector(".activity-score");
		expect(score?.textContent?.trim()).toBe("★ 8");
		expect(score?.getAttribute("aria-label")).toBe("スコア 8");
		expect(score?.classList.contains("activity-score--mine")).toBe(true);
		await cleanup();
	});

	it("他の人のスコアには、自分のものの色を付けない", async () => {
		const { target, cleanup } = render({ title: "作品A", coverUrl: null, score: 6 });
		expect(target.querySelector(".activity-score")?.classList.contains("activity-score--mine")).toBe(false);
		expect(target.querySelector(".activity-anime-note")).toBeNull();
		await cleanup();
	});
});
