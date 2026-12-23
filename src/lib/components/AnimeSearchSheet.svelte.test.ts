import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AnimeSearchSheet from "./AnimeSearchSheet.svelte";

const RESULTS = [
	{ id: 1, title: "けいおん!", cover_url: null, aired_from: "2009-04-03", type: "TV" },
	{ id: 2, title: "けいおん!!", cover_url: null, aired_from: "2010-04-07", type: "TV" },
];

async function settle() {
	await vi.advanceTimersByTimeAsync(300);
	for (let i = 0; i < 10; i += 1) await Promise.resolve();
	flushSync();
}

function open(props: Partial<Record<string, unknown>> = {}) {
	const target = document.createElement("div");
	document.body.appendChild(target);
	const onpick = vi.fn();
	const onclose = vi.fn();
	const component = mount(AnimeSearchSheet, {
		target,
		props: { title: "作品を足す", inputLabel: "作品を探して足す", onpick, onclose, ...props } as never,
	});
	flushSync();
	const input = target.querySelector<HTMLInputElement>("input[type=search]");
	if (!input) throw new Error("search input was not rendered");
	const type = async (text: string) => {
		input.value = text;
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await settle();
	};
	const rows = () => [...target.querySelectorAll<HTMLButtonElement>(".anime-search-results button")];
	return {
		target,
		input,
		type,
		rows,
		onpick,
		onclose,
		cleanup: () => unmount(component).then(() => target.remove()),
	};
}

describe("スマホの全画面の作品選び", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(JSON.stringify(RESULTS), { status: 200 })),
		);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("開いたら入力欄にフォーカスし、打つ前は案内だけを出す", async () => {
		const sheet = open({ hint: "作品名を入れて探します" });
		expect(document.activeElement).toBe(sheet.input);
		expect(sheet.target.textContent).toContain("作品名を入れて探します");
		expect(sheet.rows()).toHaveLength(0);
		await sheet.cleanup();
	});

	it("打つと候補を出し、選んでも自分からは閉じない（続けて足せる）", async () => {
		const sheet = open();
		await sheet.type("けい");
		expect(sheet.rows()).toHaveLength(2);
		expect(sheet.rows()[0]?.textContent).toContain("2009年・TV");

		sheet.rows()[0]?.click();
		flushSync();
		expect(sheet.onpick).toHaveBeenCalledWith(RESULTS[0]);
		expect(sheet.onclose).not.toHaveBeenCalled();
		expect(sheet.rows()).toHaveLength(2);
		await sheet.cleanup();
	});

	it("呼ぶ側が「追加済み」とした行は、添え書きを替えて押せなくする", async () => {
		const sheet = open({
			rowState: (anime: { id: number }) => (anime.id === 1 ? { meta: "追加済み", disabled: true } : undefined),
		});
		await sheet.type("けい");
		expect(sheet.rows()[0]?.textContent).toContain("追加済み");
		expect(sheet.rows()[0]?.disabled).toBe(true);
		expect(sheet.rows()[1]?.disabled).toBe(false);
		await sheet.cleanup();
	});

	it("見つからなければ、そう伝える", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("[]", { status: 200 })),
		);
		const sheet = open();
		await sheet.type("zzz");
		expect(sheet.target.textContent).toContain("見つかりませんでした");
		await sheet.cleanup();
	});
});
