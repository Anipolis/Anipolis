import { flushSync, mount, unmount } from "svelte";
import { describe, expect, it, vi } from "vitest";
import DiscardChangesConfirm from "./DiscardChangesConfirm.svelte";

function open() {
	const target = document.body.appendChild(document.createElement("div"));
	const oncontinue = vi.fn();
	const ondiscard = vi.fn();
	const component = mount(DiscardChangesConfirm, { target, props: { oncontinue, ondiscard } });
	flushSync();
	const button = (text: string) =>
		Array.from(target.querySelectorAll("button")).find((element) => element.textContent?.trim() === text);
	return {
		target,
		oncontinue,
		ondiscard,
		button,
		async cleanup() {
			await unmount(component);
			target.remove();
		},
	};
}

describe("DiscardChangesConfirm", () => {
	it("取り消せない操作の確認として開き、見出しと説明を読み上げに伝える", async () => {
		const { target, cleanup } = open();
		const dialog = target.querySelector("dialog");
		expect(dialog?.getAttribute("role")).toBe("alertdialog");
		expect(dialog?.open).toBe(true);
		expect(document.getElementById(dialog?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe(
			"変更を破棄しますか？",
		);
		expect(document.getElementById(dialog?.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
			"保存していない変更は消えます。",
		);
		await cleanup();
	});

	it("「編集を続ける」と「破棄する」で、それぞれの処理だけを呼ぶ", async () => {
		const { button, oncontinue, ondiscard, cleanup } = open();
		button("編集を続ける")?.click();
		expect(oncontinue).toHaveBeenCalledTimes(1);
		expect(ondiscard).not.toHaveBeenCalled();

		button("破棄する")?.click();
		expect(ondiscard).toHaveBeenCalledTimes(1);
		expect(oncontinue).toHaveBeenCalledTimes(1);
		await cleanup();
	});

	it("Esc で閉じると「編集を続ける」と同じ（破棄しない）", async () => {
		const { target, oncontinue, ondiscard, cleanup } = open();
		const dialog = target.querySelector("dialog");
		dialog?.dispatchEvent(new Event("cancel", { cancelable: true }));
		dialog?.close();
		expect(oncontinue).toHaveBeenCalledTimes(1);
		expect(ondiscard).not.toHaveBeenCalled();
		await cleanup();
	});
});
