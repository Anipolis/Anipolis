import { mount, tick, unmount } from "svelte";
import { afterEach, expect, it, vi } from "vitest";
import CollectionLikeButton from "./CollectionLikeButton.svelte";

afterEach(() => {
	vi.unstubAllGlobals();
	document.body.replaceChildren();
});

async function render() {
	let respond: (response: Response) => void = () => {};
	vi.stubGlobal(
		"fetch",
		vi.fn(
			() =>
				new Promise<Response>((resolve) => {
					respond = resolve;
				}),
		),
	);
	const onerror = vi.fn();
	const component = mount(CollectionLikeButton, {
		target: document.body,
		props: { collectionId: "a", liked: false, count: 2, onerror },
	});
	await tick();
	const button = document.body.querySelector("button");
	return { component, button, onerror, respond: (response: Response) => respond(response) };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const failed = () => Response.json({ message: "失敗しました" }, { status: 500 });

it("押した瞬間に変わり、失敗したら戻して知らせる", async () => {
	const { component, button, onerror, respond } = await render();
	button?.click();
	await tick();
	expect(button?.getAttribute("aria-pressed")).toBe("true");
	expect(button?.textContent?.trim()).toBe("3");

	respond(failed());
	await settle();
	expect(button?.getAttribute("aria-pressed")).toBe("false");
	expect(onerror).toHaveBeenLastCalledWith("失敗しました");
	await unmount(component);
});

it("別のコレクションへ移ったあとに届いた失敗は知らせない", async () => {
	const { component, button, onerror, respond } = await render();
	button?.click();
	await unmount(component);
	onerror.mockClear();

	respond(failed());
	await settle();
	expect(onerror).not.toHaveBeenCalled();
});
