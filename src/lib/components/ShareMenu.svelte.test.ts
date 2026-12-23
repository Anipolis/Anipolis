import { type ComponentProps, flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import ShareMenu from "./ShareMenu.svelte";

vi.mock("$app/state", () => ({ page: { url: new URL("http://localhost/collections/abc") } }));

type Props = ComponentProps<typeof ShareMenu>;

function render(props: Props) {
	const target = document.createElement("div");
	document.body.appendChild(target);
	const component = mount(ShareMenu, { target, props });
	flushSync();
	const trigger = target.querySelector<HTMLButtonElement>(".share-menu-trigger");
	if (!trigger) throw new Error("trigger was not rendered");
	return {
		component,
		trigger,
		items: () =>
			Array.from(target.querySelectorAll<HTMLElement>(".share-menu-item"), (item) => item.textContent?.trim()),
		item: (label: string) =>
			Array.from(target.querySelectorAll<HTMLElement>(".share-menu-item")).find(
				(item) => item.textContent?.trim() === label,
			),
		cleanup: async () => {
			await unmount(component);
			target.remove();
		},
	};
}

/** 指で操作する端末（共有シートが使える）にする */
function useTouchDevice() {
	const share = vi.fn(async () => {});
	vi.stubGlobal("navigator", { ...navigator, share });
	vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
	return share;
}

describe("共有のメニュー", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("共有の前に並べる操作（投稿でシェア）は、リンクの共有より先に出す", async () => {
		const onSelect = vi.fn();
		const { trigger, items, item, cleanup } = render({
			title: "ラブコメ",
			leadingItems: [{ icon: "i-lucide-repeat-2", label: "投稿でシェア", onSelect }],
		});
		trigger.click();
		flushSync();
		expect(items()).toEqual(["投稿でシェア", "リンクをコピー", "X でポスト"]);
		item("投稿でシェア")?.click();
		flushSync();
		expect(onSelect).toHaveBeenCalledOnce();
		// 押したら閉じる
		expect(items()).toEqual([]);
		await cleanup();
	});

	it("指で操作する端末でも、並べる操作があるときはいきなり共有シートにせず、メニューを開く", async () => {
		const share = useTouchDevice();
		const { trigger, items, item, cleanup } = render({
			title: "ラブコメ",
			leadingItems: [{ icon: "i-lucide-repeat-2", label: "投稿でシェア", onSelect: () => {} }],
		});
		trigger.click();
		flushSync();
		expect(share).not.toHaveBeenCalled();
		expect(items()).toEqual(["投稿でシェア", "共有"]);
		item("共有")?.click();
		expect(share).toHaveBeenCalledOnce();
		await cleanup();
	});

	it("共有だけのボタンは、指で操作する端末ではそのまま共有シートを開く", async () => {
		const share = useTouchDevice();
		const { trigger, items, cleanup } = render({ title: "ラブコメ" });
		trigger.click();
		await Promise.resolve();
		flushSync();
		expect(share).toHaveBeenCalledOnce();
		expect(items()).toEqual([]);
		await cleanup();
	});

	it("まだ共有できないとき、共有だけのボタンはメニューを開かずに尋ねる", async () => {
		const share = useTouchDevice();
		const onlocked = vi.fn();
		const { trigger, items, cleanup } = render({ title: "ラブコメ", onlocked });
		trigger.click();
		flushSync();
		expect(onlocked).toHaveBeenCalledOnce();
		expect(share).not.toHaveBeenCalled();
		expect(items()).toEqual([]);
		await cleanup();
	});

	it("まだ共有できないとき、「…」のメニューにはリンクのコピーを出さず、「共有」を押すと尋ねる", async () => {
		const onlocked = vi.fn();
		const { trigger, items, item, cleanup } = render({
			title: "ラブコメ",
			variant: "more",
			menuLabel: "「ラブコメ」のメニュー",
			leadingItems: [{ icon: "i-lucide-settings", label: "設定", onSelect: () => {} }],
			onlocked,
		});
		expect(trigger.getAttribute("aria-label")).toBe("「ラブコメ」のメニュー");
		trigger.click();
		flushSync();
		expect(onlocked).not.toHaveBeenCalled();
		expect(items()).toEqual(["設定", "共有"]);
		item("共有")?.click();
		flushSync();
		expect(onlocked).toHaveBeenCalledOnce();
		expect(items()).toEqual([]);
		await cleanup();
	});

	it("外からメニューを開ける（公開にした直後に、続けて共有してもらう）", async () => {
		const { component, items, cleanup } = render({
			title: "ラブコメ",
			leadingItems: [{ icon: "i-lucide-repeat-2", label: "投稿でシェア", onSelect: () => {} }],
		});
		(component as { openMenu: () => void }).openMenu();
		flushSync();
		expect(items()).toEqual(["投稿でシェア", "リンクをコピー", "X でポスト"]);
		await cleanup();
	});
});
