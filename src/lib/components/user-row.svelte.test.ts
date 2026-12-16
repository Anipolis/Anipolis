import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FollowState } from "#lib/types.ts";
import UserRow from "./UserRow.svelte";

const user = { id: "u1", username: "alice", display_name: "ありす", avatar_url: null, bio: "アニメが好き\nです" };

function render(followState: FollowState | null) {
	const target = document.body.appendChild(document.createElement("div"));
	const component = mount(UserRow, { target, props: { user, followState } });
	flushSync();
	return {
		target,
		async cleanup() {
			await unmount(component);
			target.remove();
		},
	};
}

afterEach(() => vi.unstubAllGlobals());

describe("UserRow", () => {
	it("名前・@ID・自己紹介を出し、名前のリンクでプロフィールへ行く", async () => {
		const { target, cleanup } = render(null);
		expect(target.querySelector(".user-row-link")?.getAttribute("href")).toBe("/profile/alice");
		expect(target.querySelector(".user-row-username")?.textContent).toBe("@alice");
		// 改行は詰めて出す
		expect(target.querySelector(".user-row-bio")?.textContent).toBe("アニメが好き です");
		// 関係が分からない（自分自身・ログインしていない）ときはボタンを出さない
		expect(target.querySelector("button")).toBeNull();
		await cleanup();
	});

	it("押すと「フォローしたい」を送り、返ってきた状態に切り替える", async () => {
		const fetchMock = vi.fn(async () => Response.json({ followed: true, requestStatus: "none" }));
		vi.stubGlobal("fetch", fetchMock);
		const { target, cleanup } = render("none");
		const button = target.querySelector<HTMLButtonElement>("button");
		expect(button?.textContent?.trim()).toBe("フォローする");
		button?.click();
		await vi.waitFor(() => expect(target.querySelector("button")?.textContent?.trim()).toBe("フォロー中"));
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { body: FormData }];
		expect(url).toBe("/api/follows");
		expect(init.body.get("target_id")).toBe("u1");
		expect(init.body.get("follow")).toBe("1");
		await cleanup();
	});

	it("失敗したら状態を変えずに理由を出す。申請中は押せない", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Response.json({ message: "フォローできませんでした" }, { status: 403 })),
		);
		const failed = render("followed");
		failed.target.querySelector<HTMLButtonElement>("button")?.click();
		await vi.waitFor(() =>
			expect(failed.target.querySelector('[role="alert"]')?.textContent).toBe("フォローできませんでした"),
		);
		expect(failed.target.querySelector("button")?.textContent?.trim()).toBe("フォロー中");
		await failed.cleanup();

		const pending = render("pending");
		expect(pending.target.querySelector<HTMLButtonElement>("button")?.disabled).toBe(true);
		expect(pending.target.querySelector("button")?.textContent?.trim()).toBe("申請中");
		await pending.cleanup();
	});
});
