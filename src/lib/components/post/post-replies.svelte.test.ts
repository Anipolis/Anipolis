import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Post } from "#lib/types.ts";
import { makeTimelinePosts } from "../fixtures/timeline";
import PostReplies from "./PostReplies.svelte";

vi.mock("$app/forms", () => ({ enhance: () => ({ destroy() {} }) }));
vi.mock("$app/navigation", () => ({ goto: vi.fn(), replaceState: vi.fn() }));
vi.mock("$app/state", () => ({ page: { url: new URL("http://localhost/") } }));

const base = makeTimelinePosts(1)[0] as Post;
const reply = (index: number): Post => ({
	...base,
	id: `reply-${index}`,
	content: `返信${index}`,
	created_at: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
	reply_count: 0,
	quoted_post: null,
});

let component: ReturnType<typeof mount> | null = null;
afterEach(async () => {
	if (component) await unmount(component);
	component = null;
	vi.unstubAllGlobals();
	document.body.innerHTML = "";
});

function render(server: { replies: Post[] }, fetchImpl?: () => Promise<Response>) {
	const fetchMock = vi.fn(
		fetchImpl ?? (async () => Response.json({ replies: server.replies, nextCursor: null, hasMore: false })),
	);
	vi.stubGlobal("fetch", fetchMock);
	const target = document.body.appendChild(document.createElement("div"));
	const props = $state({
		postId: "00000000-0000-4000-8000-000000000001",
		currentUserId: null,
		replyCount: server.replies.length,
		confirmedCount: server.replies.length,
		refreshKey: 0,
	});
	component = mount(PostReplies, { target, props });
	const texts = () => [...target.querySelectorAll(".post-content")].map((node) => node.textContent?.trim());
	return { props, target, texts, fetchMock };
}

describe("開いている返信の一覧", () => {
	it("返信数が減ったら取り直して、消えた返信を一覧から外す", async () => {
		const server = { replies: [reply(1), reply(2)] };
		const { props, texts } = render(server);
		await vi.waitFor(() => expect(texts()).toEqual(["返信1", "返信2"]));

		server.replies = [reply(2)];
		props.replyCount = 1;
		props.confirmedCount = 1;
		flushSync();
		await vi.waitFor(() => expect(texts()).toEqual(["返信2"]));
	});

	it("全部読んだあとにほかの人の返信が付いたら、一覧に足す", async () => {
		const server = { replies: [reply(1)] };
		const { props, texts } = render(server);
		await vi.waitFor(() => expect(texts()).toEqual(["返信1"]));

		server.replies = [reply(1), reply(2)];
		props.replyCount = 2;
		props.confirmedCount = 2;
		flushSync();
		await vi.waitFor(() => expect(texts()).toEqual(["返信1", "返信2"]));
	});

	it("取り直しに失敗したら、今の一覧を残す", async () => {
		const server = { replies: [reply(1), reply(2)] };
		let fail = false;
		const { props, texts, fetchMock } = render(server, async () =>
			fail
				? Response.json({ message: "失敗" }, { status: 500 })
				: Response.json({ replies: server.replies, nextCursor: null, hasMore: false }),
		);
		await vi.waitFor(() => expect(texts()).toEqual(["返信1", "返信2"]));

		fail = true;
		props.replyCount = 1;
		props.confirmedCount = 1;
		flushSync();
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
		await tick();
		expect(texts()).toEqual(["返信1", "返信2"]);
	});
});
