import { mount, tick, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveRoomData } from "#lib/types/live-room.ts";
import type { SubmitFunction } from "$app/forms";
import { makeTimelinePosts } from "../fixtures/timeline";
import LiveRoomView from "./LiveRoomView.svelte";

const submitters = vi.hoisted(() => new Map<string, unknown>());

vi.mock("#lib/enhance.ts", () => ({
	enhance: (form: HTMLFormElement, submit: unknown) => {
		submitters.set(form.getAttribute("action") ?? "", submit);
		return { destroy() {} };
	},
}));
vi.mock("$app/navigation", () => ({ invalidateAll: vi.fn() }));
// 右の列のトレンドも fetch を呼ぶ。ここではルームの投稿の取得だけを数えたいので、取りに行かせない
vi.mock("#lib/trending-cache.svelte.ts", () => ({
	loadTrending: async () => null,
	peekTrending: () => null,
	trendingCacheGeneration: () => 0,
}));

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
		const newest = [...target.querySelectorAll<HTMLButtonElement>('[aria-label="投稿の表示順"] button')].find(
			(button) => button.textContent?.trim() === "新しい順",
		);
		if (!newest) throw new Error("Missing order button");
		newest.click();
		await tick();
		expect(newest.getAttribute("aria-pressed")).toBe("true");
		target.querySelector(".room-post-list")?.dispatchEvent(new Event("scroll"));
		await vi.waitFor(() =>
			expect(fetchMock.mock.calls.some(([url]) => String(url).includes("before_created_at="))).toBe(true),
		);
	});

	it("古い順では、一番上まで来たら前の投稿を自動で読み足す（ボタンは出さない）", async () => {
		await render(
			roomData({ has_older_posts: true, older_cursor: { createdAt: "2026-09-08T00:00:00Z", id: "p1" } }),
		);
		expect(target.querySelector(".room-load-older")).toBeNull();
		target.querySelector(".room-post-list")?.dispatchEvent(new Event("scroll"));
		await vi.waitFor(() =>
			expect(fetchMock.mock.calls.some(([url]) => String(url).includes("before_created_at="))).toBe(true),
		);
	});
});

describe("表示", () => {
	it("件数はルーム全体の数を出す", async () => {
		await render(roomData({ post_count: 1234 }));
		expect(target.querySelector(".event-posts-count")?.textContent).toBe("1,234件の投稿");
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
		await vi.waitFor(() => expect(target.querySelector(".event-posts-count")?.textContent).toBe("201件の投稿"));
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

	it("特番ルームは名前が長いので、見出しでは作品名の下の行に置き、入力欄の案内は「特番の感想を投稿」にする", async () => {
		const anime = { id: "7", title: "作品", cover_url: null };
		const label = "特番：10月スタート アニメ『作品』見どころ徹底紹介SP!";
		await render(
			roomData({ kind: "episode_room", title: `作品 ${label}` }, anime as unknown as LiveRoomData["anime"]),
		);
		const title = target.querySelector(".room-header-title");
		expect(title?.classList.contains("room-header-title--stacked")).toBe(true);
		expect(title?.querySelector(".room-name-label")?.textContent).toBe(label);
		expect(title?.querySelector(".room-name-label")?.getAttribute("title")).toBe(label);
		expect(target.querySelector("textarea")?.getAttribute("placeholder")).toBe("特番の感想を投稿");
	});

	it("話数ルームは「作品名 第2話」を1行に並べたままにする", async () => {
		const anime = { id: "7", title: "作品", cover_url: null };
		await render(
			roomData(
				{ kind: "episode_room", title: "作品 第2話", episode_number: 2 },
				anime as unknown as LiveRoomData["anime"],
			),
		);
		const title = target.querySelector(".room-header-title");
		expect(title?.classList.contains("room-header-title--stacked")).toBe(false);
		expect(title?.querySelector(".room-name-label")?.hasAttribute("title")).toBe(false);
		expect(target.querySelector("textarea")?.getAttribute("placeholder")).toBe("第2話の感想を投稿");
	});

	it("前後の話・局・件数は見出しにまとめ、右の列にルームのカードは出さない", async () => {
		const anime = { id: "7", title: "作品", cover_url: null, broadcast_station: ["TOKYO MX"] };
		await render(
			roomData(
				{ kind: "episode_room", title: "作品 第2話", episode_neighbors: { prev: 1, next: 3 } },
				anime as unknown as LiveRoomData["anime"],
			),
		);
		const header = target.querySelector(".room-header");
		expect(header?.querySelector(".room-name-label")?.textContent).toBe("第2話");
		expect(header?.querySelector(".room-episode-step--prev")?.getAttribute("href")).toBe("/rooms/anime/7/ep/1");
		expect(header?.querySelector(".room-episode-step--next")?.getAttribute("href")).toBe("/rooms/anime/7/ep/3");
		expect(header?.querySelector(".room-header-station")?.textContent).toBe("TOKYO MX");
		expect(header?.querySelector(".event-posts-count")).not.toBeNull();
		expect(header?.querySelector(".post-order")).not.toBeNull();
		expect(target.querySelector(".sidebar-column .room-summary-card")).toBeNull();
	});

	const watching = { status: "watching", score: null, progress: 9 };
	const listed = { id: "7", title: "作品", cover_url: "https://example.test/c.avif", user_entry: watching };

	it("右の列のカバーの横に、マイリストとコレクションのボタンを出す", async () => {
		await render(roomData({ kind: "episode_room" }, listed as unknown as LiveRoomData["anime"]));
		const actions = [...target.querySelectorAll(".room-side-work .room-side-action")];
		expect(actions.map((button) => button.getAttribute("aria-label"))).toEqual([
			"マイリスト: 視聴中",
			"コレクションに追加",
		]);
	});

	const notifyUrl = "/api/anime/7/broadcast-notification";
	const bell = () => target.querySelector<HTMLButtonElement>('.room-side-action[aria-label="放送前リマインダー"]');
	const airingAnime = { ...listed, status: "airing", computed_broadcast_status: "airing" };
	function stubNotify(initial: boolean, post: () => Response) {
		fetchMock.mockImplementation(async (url: unknown, init?: RequestInit) => {
			if (String(url) !== notifyUrl) return emptyPage();
			return init?.method === "POST" ? post() : new Response(JSON.stringify({ subscribed: initial }));
		});
	}

	it("放送中の作品では、カバーの横に通知のベルを出し、押すと切り替わる", async () => {
		stubNotify(false, () => new Response(JSON.stringify({ subscribed: true })));
		await render(roomData({ kind: "episode_room" }, airingAnime as unknown as LiveRoomData["anime"]));
		await vi.waitFor(() => expect(bell()).not.toBeNull());
		expect(bell()?.getAttribute("aria-pressed")).toBe("false");

		bell()?.click();
		await vi.waitFor(() => expect(bell()?.getAttribute("aria-pressed")).toBe("true"));
		expect(fetchMock.mock.calls.some(([url, init]) => url === notifyUrl && init?.method === "POST")).toBe(true);
		expect(bell()?.querySelector(".i-lucide-alarm-clock-check")).not.toBeNull();
	});

	it("通知の切り替えに失敗したら、元の状態に戻す", async () => {
		stubNotify(false, () => new Response(JSON.stringify({ message: "失敗" }), { status: 500 }));
		await render(roomData({ kind: "episode_room" }, airingAnime as unknown as LiveRoomData["anime"]));
		await vi.waitFor(() => expect(bell()).not.toBeNull());

		bell()?.click();
		await vi.waitFor(() =>
			expect(fetchMock.mock.calls.some(([url, init]) => url === notifyUrl && init?.method === "POST")).toBe(true),
		);
		await vi.waitFor(() => expect(bell()?.getAttribute("aria-pressed")).toBe("false"));
	});

	it("放送が終わった作品では、登録していなければベルを出さない", async () => {
		stubNotify(false, () => emptyPage());
		const finished = { ...listed, status: "finished", computed_broadcast_status: "finished" };
		await render(roomData({ kind: "episode_room" }, finished as unknown as LiveRoomData["anime"]));
		await vi.waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url === notifyUrl)).toBe(true));
		await tick();
		expect(bell()).toBeNull();
	});

	it("ログインしていなければ、カバーだけを出す", async () => {
		await render({ ...roomData({ kind: "episode_room" }, listed as unknown as LiveRoomData["anime"]), user: null });
		expect(target.querySelector(".room-side-cover")).not.toBeNull();
		expect(target.querySelector(".room-side-action")).toBeNull();
	});

	it("投稿で進んだ話数を、マイリストのモーダルに引き継ぐ", async () => {
		await render(
			roomData({ kind: "episode_room", episode_number: 10 }, listed as unknown as LiveRoomData["anime"]),
		);
		const submit = submitters.get("?/createPost") as SubmitFunction;
		const done = await submit({ formData: new FormData() } as unknown as Parameters<SubmitFunction>[0]);
		await (done as (input: unknown) => Promise<void>)({
			result: { type: "success", data: { progressAdvance: { from: 9, to: 10, total: 12 } } },
			update: async () => {},
		});
		target.querySelector<HTMLButtonElement>(".room-side-action")?.click();
		await tick();
		expect(document.querySelector<HTMLInputElement>('input[name="progress"]')?.value).toBe("10");
	});

	it("放送前の話数ルームでは「いつでも投稿できます」と言わない", async () => {
		const opens = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
		await render(roomData({ kind: "episode_room", posting_opens_at: opens, scheduled_at: opens }));
		const empty = target.querySelector(".anime-room-empty")?.textContent ?? "";
		expect(empty).toContain("まだ投稿はありません");
		expect(empty).not.toContain("いつでも投稿できます");
		expect(target.querySelector("textarea")).toBeNull();
	});

	it("話数ルームの日時には「初回放送」を添える", async () => {
		const airing = {
			id: "a",
			airing_kind: "first",
			scheduled_at: "2021-01-01T00:00:00Z",
			ends_at: "2021-01-01T00:30:00Z",
		};
		await render(
			roomData({
				kind: "episode_room",
				posting_closes_at: "2021-01-02T00:00:00Z",
				airings: [airing] as unknown as NonNullable<LiveRoomData["room"]["airings"]>,
			}),
		);
		expect(target.querySelector(".room-header-when")?.textContent?.replace(/\s+/g, " ").trim()).toMatch(
			/^初回放送 \d+\/\d+\(.\) \d\d:\d\d$/,
		);
	});

	function airingAround(startOffsetMs: number, endOffsetMs: number) {
		const iso = (offset: number) => new Date(Date.now() + offset).toISOString();
		return {
			id: "a",
			airing_kind: "first",
			channel_name: "TOKYO MX",
			scheduled_at: iso(startOffsetMs),
			ends_at: iso(endOffsetMs),
			posting_opens_at: iso(startOffsetMs - 5 * 60_000),
			posting_closes_at: iso(endOffsetMs + 60 * 60_000),
		};
	}
	const withAirings = (airing: ReturnType<typeof airingAround>, posts: LiveRoomData["posts"]) => ({
		...roomData({
			kind: "episode_room",
			scheduled_at: airing.scheduled_at,
			airings: [airing] as unknown as NonNullable<LiveRoomData["room"]["airings"]>,
		}),
		posts,
	});
	const lines = () =>
		[...target.querySelectorAll(".room-post-list-content > *")].map((row) =>
			row.classList.contains("room-airing-line")
				? `${row.getAttribute("data-airing-edge")}${row.classList.contains("room-airing-line--live") ? ":live" : ""}`
				: "post",
		);

	it("放送中は、並び順の左に「放送中」を足し、日時は出したまま、開始の線を赤くする", async () => {
		const posts = makeTimelinePosts(2).map((post, index) => ({
			...post,
			created_at: new Date(Date.now() - (index === 0 ? 20 : 2) * 60_000).toISOString(),
		}));
		posts.sort((a, b) => a.created_at.localeCompare(b.created_at));
		await render(withAirings(airingAround(-10 * 60_000, 20 * 60_000), posts));
		expect(target.querySelector(".room-header .room-on-air")?.textContent?.trim()).toBe("放送中");
		expect(target.querySelector(".room-header-date")).not.toBeNull();
		expect(target.querySelector(".room-mobile-timer")).toBeNull();
		expect(lines()).toEqual(["post", "start:live", "post"]);
	});

	it("終わった放送は、開始と終了の線を灰色で入れ、「放送中」は出さない", async () => {
		const minutesAgo = [200, 150, 10];
		const posts = makeTimelinePosts(3).map((post, index) => ({
			...post,
			created_at: new Date(Date.now() - (minutesAgo[index] ?? 0) * 60_000).toISOString(),
		}));
		await render(withAirings(airingAround(-180 * 60_000, -120 * 60_000), posts));
		expect(target.querySelector(".room-on-air")).toBeNull();
		expect(lines()).toEqual(["post", "start", "post", "end", "post"]);
		// 「ライブ開始地点へ」のボタンは無く、見出しの日時を押して開始の線へ飛ぶ
		expect(target.querySelector("button.room-header-when--jump")?.textContent).toContain("初回放送");
	});

	it("放送が始まる前は、見出しの日時を押せない文字のままにする", async () => {
		await render(withAirings(airingAround(3 * 60_000, 33 * 60_000), makeTimelinePosts(1)));
		expect(target.querySelector("button.room-header-when--jump")).toBeNull();
		expect(target.querySelector("span.room-header-when")).not.toBeNull();
	});

	it("終わったルームは、見出しに「終了」と放送の日時を出す", async () => {
		await render(roomData({ kind: "episode", posting_closes_at: "2021-01-01T00:00:00Z" }));
		expect(target.querySelector(".room-header-ended")?.textContent).toBe("終了");
		expect(target.querySelector(".room-header-date")?.textContent).toMatch(/^\d+\/\d+\(.\) \d\d:\d\d$/);
	});

	it("放送していない話数ルームは、見出しに状態の文言を出さず、投稿が無いときの案内で伝える", async () => {
		await render(roomData({ kind: "episode_room" }));
		expect(target.querySelector(".room-mobile-timer")).toBeNull();
		expect(target.querySelector(".anime-room-empty")?.textContent).toContain("いつでも投稿できます");
	});
});
