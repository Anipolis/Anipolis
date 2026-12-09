import { mount, tick, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveRoomData } from "#lib/types/live-room.ts";
import type { SubmitFunction } from "$app/forms";
import { makeTimelinePosts } from "../fixtures/timeline";
import LiveRoomView from "./LiveRoomView.svelte";

const submitters = vi.hoisted(() => new Map<string, unknown>());

vi.mock("$app/forms", () => ({
	enhance: (form: HTMLFormElement, submit: unknown) => {
		submitters.set(form.getAttribute("action") ?? "", submit);
		return { destroy() {} };
	},
}));
vi.mock("$app/navigation", () => ({ invalidateAll: vi.fn() }));

/** Realtime の INSERT の通知を、テストから送れるようにしたチャンネル */
let realtimeInsert: ((payload?: { new?: { id?: unknown } }) => void) | null = null;
/** Realtime のトークンの取り直しと購読を、呼ばれた順に記録する */
let realtimeCalls: string[] = [];
const channel = {
	on(_type: string, _filter: unknown, callback: (payload?: { new?: { id?: unknown } }) => void) {
		realtimeInsert = callback;
		return this;
	},
	subscribe() {
		realtimeCalls.push("subscribe");
		return this;
	},
};

const user = {
	id: "test",
	aud: "authenticated",
	app_metadata: {},
	user_metadata: {},
	created_at: "2026-09-08T00:00:00Z",
};

function roomData(room: Partial<LiveRoomData["room"]> = {}, anime: LiveRoomData["anime"] = null): LiveRoomData {
	return {
		supabase: {
			channel: () => channel,
			removeChannel: async () => "ok",
			realtime: {
				setAuth: async () => {
					realtimeCalls.push("setAuth");
				},
			},
		} as unknown as LiveRoomData["supabase"],
		anime,
		room: {
			session_id: "test",
			date: "2026-09-08",
			kind: "global",
			hashtag: "test",
			scheduled_at: "2026-09-08T00:00:00Z",
			posting_opens_at: "2020-01-01T00:00:00Z",
			posting_closes_at: "2099-01-01T00:00:00Z",
			duration_minutes: null,
			title: "テスト",
			...room,
		},
		posts: [],
		trending: [],
		animeTrending: [],
		user,
	};
}

const emptyPage = () => new Response(JSON.stringify({ posts: [], nextCursor: null, hasMore: false }));
let fetchMock: ReturnType<typeof vi.fn>;
const roomPostFetches = () =>
	fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/rooms/posts?")).length;

let target: HTMLElement;
let component: ReturnType<typeof mount> | null = null;

async function render(data: LiveRoomData) {
	component = mount(LiveRoomView, { target, props: { data, form: null } });
	await tick();
}

function setVisibility(state: "visible" | "hidden") {
	Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
}

beforeEach(() => {
	submitters.clear();
	realtimeInsert = null;
	realtimeCalls = [];
	setVisibility("visible");
	fetchMock = vi.fn(async () => emptyPage());
	vi.stubGlobal("fetch", fetchMock);
	target = document.body.appendChild(document.createElement("div"));
});

afterEach(async () => {
	if (component) await unmount(component);
	component = null;
	target.remove();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	setVisibility("visible");
});

describe("ライブ更新", () => {
	it("Realtime のトークンを取り直してから購読する（二段階認証のコードを入れた直後に古いトークンで購読しない）", async () => {
		await render(roomData());
		await vi.waitFor(() => expect(realtimeCalls).toEqual(["setAuth", "subscribe"]));
	});

	it("取得中に投稿したら、取得が終わってからもう一度取る（自分の投稿が次の定期取得まで出ないことがない）", async () => {
		let releaseFirst: () => void = () => {};
		fetchMock.mockImplementationOnce(
			() =>
				new Promise<Response>((resolve) => {
					releaseFirst = () => resolve(emptyPage());
				}),
		);
		await render(roomData());
		expect(roomPostFetches()).toBe(1);

		const formData = new FormData();
		formData.set("content", "きた");
		const submit = submitters.get("?/createPost") as SubmitFunction;
		const finish = submit({
			cancel: () => {},
			formData,
		} as unknown as Parameters<SubmitFunction>[0]) as unknown as (input: unknown) => Promise<void>;
		await finish({ result: { type: "success", data: { success: true } }, update: async () => {} });
		// 取得中なので、まだ2回目は出さない
		expect(roomPostFetches()).toBe(1);

		releaseFirst();
		await vi.waitFor(() => expect(roomPostFetches()).toBe(2));
	});

	it("Realtime の通知が続いても、少し待ってから1回だけ取る", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
		await render(roomData());
		await vi.waitFor(() => expect(roomPostFetches()).toBe(1));
		realtimeInsert?.();
		realtimeInsert?.();
		realtimeInsert?.();
		expect(roomPostFetches()).toBe(1);
		await vi.advanceTimersByTimeAsync(1000);
		expect(roomPostFetches()).toBe(2);
	});

	it("通知の投稿がもう表示済み（投稿した直後の自分の投稿）なら、取りに行かない", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
		const [shown] = makeTimelinePosts(1);
		if (!shown) throw new Error("fixture");
		await render({ ...roomData(), posts: [shown] });
		await vi.waitFor(() => expect(roomPostFetches()).toBe(1));
		realtimeInsert?.({ new: { id: shown.id } });
		await vi.advanceTimersByTimeAsync(1000);
		expect(roomPostFetches()).toBe(1);
	});

	it("待っている間に表示済みの投稿と知らない投稿の通知が来たら、1回取る", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
		const [shown] = makeTimelinePosts(1);
		if (!shown) throw new Error("fixture");
		await render({ ...roomData(), posts: [shown] });
		await vi.waitFor(() => expect(roomPostFetches()).toBe(1));
		realtimeInsert?.({ new: { id: "someone-else" } });
		realtimeInsert?.({ new: { id: shown.id } });
		await vi.advanceTimersByTimeAsync(1000);
		expect(roomPostFetches()).toBe(2);
	});

	it("裏に回したタブでは、通知も定期取得も取りに行かない", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
		await render(roomData());
		await vi.waitFor(() => expect(roomPostFetches()).toBe(1));
		setVisibility("hidden");
		realtimeInsert?.();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(roomPostFetches()).toBe(1);
	});
});

describe("古い投稿の読み足し", () => {
	it("新しい順で一番下まで来たら、前の投稿を自動で読み足す（話数ルーム以外でも）", async () => {
		await render(
			roomData({ has_older_posts: true, older_cursor: { createdAt: "2026-09-08T00:00:00Z", id: "p1" } }),
		);
		const order = target.querySelector<HTMLSelectElement>('select[aria-label="投稿の表示順"]');
		if (!order) throw new Error("Missing order select");
		order.value = "newest";
		order.dispatchEvent(new Event("change", { bubbles: true }));
		await tick();
		target.querySelector(".room-post-list")?.dispatchEvent(new Event("scroll"));
		await vi.waitFor(() =>
			expect(fetchMock.mock.calls.some(([url]) => String(url).includes("before_created_at="))).toBe(true),
		);
	});

	it("時系列順では、ロビーでも「前の投稿を読み込む」を出す", async () => {
		await render(roomData({ has_older_posts: true, older_cursor: null }));
		expect(target.querySelector(".room-load-older")).not.toBeNull();
	});
});

describe("表示", () => {
	it("件数はルーム全体の数を出す", async () => {
		await render(roomData({ post_count: 1234 }));
		expect(target.querySelector(".event-posts-count")?.textContent).toBe("1,234件の実況");
	});

	it("数えたあとに読み込んだ既存の投稿は件数に足さず、数えたあとに作られた投稿だけを足す", async () => {
		const [existing, fresh] = makeTimelinePosts();
		if (!existing || !fresh) throw new Error("Missing fixture posts");
		const posts = [
			{ ...existing, id: "00000000-0000-4000-8000-000000000001", created_at: "2026-12-01T00:00:00.000Z" },
			{ ...fresh, id: "00000000-0000-4000-8000-000000000002", created_at: "2026-12-04T00:00:00.000Z" },
		];
		fetchMock.mockImplementationOnce(
			async () => new Response(JSON.stringify({ posts, nextCursor: null, hasMore: false })),
		);
		await render(roomData({ post_count: 200, post_count_at: "2026-12-02T00:00:00.000Z" }));
		await vi.waitFor(() => expect(target.querySelector(".event-posts-count")?.textContent).toBe("201件の実況"));
	});

	it("開場まで24時間以上あるときは、残り時間ではなく日時を出す", async () => {
		const opens = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
		await render(roomData({ kind: "episode", posting_opens_at: opens, scheduled_at: opens }));
		const timer = target.querySelector(".room-mobile-timer")?.textContent ?? "";
		expect(timer).toMatch(/^\d+\/\d+\(.\) \d\d:\d\dに開場$/);
	});

	it("開場まで24時間を切ったら、残り時間を出す", async () => {
		const opens = new Date(Date.now() + 2 * 60 * 60 * 1000 + 30_000).toISOString();
		await render(roomData({ kind: "episode", posting_opens_at: opens, scheduled_at: opens }));
		expect(target.querySelector(".room-mobile-timer")?.textContent).toMatch(/^開場まで 02:00:\d\d$/);
	});

	it("退出は前のページへ戻り、直前がサイトの外なら作品ページへ（作品の無いルームはカレンダーへ）", async () => {
		await render(roomData({}, { id: "42", title: "作品" } as LiveRoomData["anime"]));
		expect(target.querySelector<HTMLAnchorElement>(".room-mobile-exit")?.getAttribute("href")).toBe("/anime/42");
		if (component) await unmount(component);
		await render(roomData());
		expect(target.querySelector<HTMLAnchorElement>(".room-mobile-exit")?.getAttribute("href")).toBe("/schedule");
	});
});
