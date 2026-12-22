import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionResult } from "$app/forms";

const refreshAll = vi.fn(async () => {});
vi.mock("$app/navigation", () => ({ refreshAll }));
vi.mock("$app/forms", () => ({ enhance: vi.fn() }));

const { stayOnPageUpdate } = await import("./enhance.ts");

const reset = vi.fn();

function setup(actionUrl: string, result: ActionResult) {
	const update = vi.fn(async () => {});
	const run = stayOnPageUpdate({
		action: new URL(actionUrl),
		formElement: {} as HTMLFormElement,
		result,
		update,
	});
	return { run, update };
}

beforeEach(() => {
	refreshAll.mockClear();
	reset.mockClear();
	vi.stubGlobal("location", new URL("https://anipolis.test/schedule?week=2026-12-13"));
	vi.stubGlobal("HTMLFormElement", { prototype: { reset } });
});

describe("stayOnPageUpdate", () => {
	it("いまのページのアクションは、クエリが違っても移動しない", async () => {
		const { run, update } = setup("https://anipolis.test/schedule?/toggleBroadcastNotification", {
			type: "success",
			status: 200,
			location: "/schedule",
		});
		await run({ reset: false });
		expect(update).toHaveBeenCalledWith({ reset: false, navigate: false });
		expect(refreshAll).not.toHaveBeenCalled();
	});

	it("別のページのアクションは、移動も form の書き換えもせず、成功なら読み込み直す", async () => {
		const { run, update } = setup("https://anipolis.test/anime?/upsertWatchlist", {
			type: "success",
			status: 200,
			location: "/anime",
		});
		await run();
		expect(update).not.toHaveBeenCalled();
		expect(reset).toHaveBeenCalledTimes(1);
		expect(refreshAll).toHaveBeenCalledTimes(1);
	});

	it("別のページのアクションの失敗は、読み込み直さない", async () => {
		const { run, update } = setup("https://anipolis.test/anime?/upsertWatchlist", {
			type: "failure",
			status: 400,
			location: "/anime",
		});
		await run();
		expect(update).not.toHaveBeenCalled();
		expect(reset).not.toHaveBeenCalled();
		expect(refreshAll).not.toHaveBeenCalled();
	});

	it("リダイレクトは SvelteKit に任せる", async () => {
		const { run, update } = setup("https://anipolis.test/anime?/upsertWatchlist", {
			type: "redirect",
			status: 303,
			location: "/auth",
		});
		await run();
		expect(update).toHaveBeenCalledWith({ navigate: false });
	});

	it("navigate: true と書いたときだけ、送り先へ移動する", async () => {
		const { run, update } = setup("https://anipolis.test/schedule?/createEvent", {
			type: "success",
			status: 200,
			location: "/schedule",
		});
		await run({ navigate: true });
		expect(update).toHaveBeenCalledWith({ navigate: true });
	});
});
