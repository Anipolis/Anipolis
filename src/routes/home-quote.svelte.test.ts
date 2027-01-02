import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({
	goto: vi.fn(async () => {}),
	replaceState: vi.fn(),
}));

vi.mock("$app/navigation", () => navigation);
vi.mock("$app/forms", () => ({ enhance: () => ({ destroy() {} }) }));
// 右の列のトレンドは /api/trending を呼ぶ。このテストには関係ないので取りに行かせない
vi.mock("#lib/trending-cache.svelte.ts", () => ({
	loadTrending: async () => null,
	peekTrending: () => null,
	trendingCacheGeneration: () => 0,
}));
vi.mock("$app/state", () => ({
	page: {
		get url() {
			return new URL(window.location.href);
		},
		state: {},
		data: {},
	},
	navigating: { type: null, from: null, to: null },
}));

import HomePage from "./+page.svelte";

const QUOTED_ANIME = {
	id: "5",
	title: "ぼっちざろっく",
	title_en: null,
	cover_url: null,
	official_hashtag: null,
};

const OTHER_ANIME = { ...QUOTED_ANIME, id: "6", title: "けいおん" };

const SHARED_COLLECTION = {
	id: "c1",
	title: "ラブコメの棚",
	kind: "list" as const,
	tiers: [],
	count: 0,
	items: [],
};

function extras(
	initialAnime: typeof QUOTED_ANIME | null,
	initialCollectionShare: typeof SHARED_COLLECTION | null = null,
) {
	return {
		guestPopularAnime: [],
		liveRooms: [],
		initialAnime,
		initialExchangeId: null,
		initialExchangeShare: null,
		initialCollectionShare,
		initialContent: "",
		watchingAnime: [],
		welcome: { show: false, listEmpty: false, followsNobody: false, suggestions: [] },
	};
}

function pageData(initialAnime: typeof QUOTED_ANIME | null, delayMs = 0, userId = "me") {
	return {
		profile: { id: userId, username: userId, avatar_url: null },
		session: { access_token: "t" },
		user: { id: userId },
		tab: "all",
		before: null,
		timeline: Promise.resolve({ posts: [], nextCursor: null }),
		// 実際の再読み込みはストリーミングで数百 ms 保留になる。即時解決だと待機表示を経由しないので遅らせる
		pageExtras:
			delayMs > 0
				? new Promise<ReturnType<typeof extras>>((resolve) =>
						setTimeout(() => resolve(extras(initialAnime)), delayMs),
					)
				: Promise.resolve(extras(initialAnime)),
	};
}

async function settle() {
	for (let i = 0; i < 10; i += 1) await Promise.resolve();
	flushSync();
}

function desktopComposer(target: HTMLElement) {
	const composer = target.querySelector<HTMLElement>("#compose");
	if (!composer) throw new Error("desktop composer container was not rendered");
	return composer;
}

describe("home page quote flow (#294)", () => {
	beforeEach(() => {
		navigation.goto.mockClear();
		navigation.replaceState.mockClear();
		window.history.replaceState({}, "", "/?quote_anime=5#compose");
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("keeps the quoted anime in the composer after the page data is reloaded without it", async () => {
		const props = $state({ data: pageData(QUOTED_ANIME) });
		const target = document.createElement("div");
		document.body.appendChild(target);
		const component = mount(HomePage, { target, props: props as never });
		await settle();

		expect(desktopComposer(target).textContent).toContain("ぼっちざろっく");

		// URL 掃除などで load が再実行され、quote_anime の無い pageExtras に差し替わった状況
		props.data = pageData(null, 30);
		await settle();
		// 再読み込みの保留中もフォーム（と引用）は残る
		expect(desktopComposer(target).textContent).toContain("ぼっちざろっく");

		await new Promise((resolve) => setTimeout(resolve, 60));
		await settle();
		expect(desktopComposer(target).textContent).toContain("ぼっちざろっく");

		await unmount(component);
		target.remove();
	});

	it("opens the mobile compose modal with the quote and keeps it across a reload", async () => {
		vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query }));
		// モーダルの下書き復元（#284）が作り直し後のフォームに引用を戻して不具合を覆い隠さないよう、
		// 下書きの保存先を無効にしてフォームが作り直されないこと自体を確かめる
		const noopStorage = {
			getItem: () => null,
			setItem: () => {},
			removeItem: () => {},
			clear: () => {},
			key: () => null,
			length: 0,
		};
		vi.stubGlobal("localStorage", noopStorage);
		const props = $state({ data: pageData(QUOTED_ANIME) });
		const target = document.createElement("div");
		document.body.appendChild(target);
		const component = mount(HomePage, { target, props: props as never });
		await settle();

		const modalBody = () => target.querySelector<HTMLElement>(".compose-modal-body");
		expect(modalBody()?.textContent).toContain("ぼっちざろっく");

		props.data = pageData(null, 30);
		await new Promise((resolve) => setTimeout(resolve, 60));
		await settle();
		expect(modalBody()?.textContent).toContain("ぼっちざろっく");

		await unmount(component);
		target.remove();
		const { composeOpen } = await import("#lib/stores/compose.ts");
		composeOpen.set(false);
	});

	it("does not put the quote back after the draft was discarded and the modal reopened", async () => {
		vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query }));
		const { composeOpen } = await import("#lib/stores/compose.ts");
		const props = $state({ data: pageData(QUOTED_ANIME) });
		const target = document.createElement("div");
		document.body.appendChild(target);
		const component = mount(HomePage, { target, props: props as never });
		await settle();

		const modalBody = () => target.querySelector<HTMLElement>(".compose-modal-body");
		expect(modalBody()?.textContent).toContain("ぼっちざろっく");

		// 「×」→ 書きかけ（引用）があるので尋ねる →「破棄する」
		target.querySelector<HTMLButtonElement>(".compose-modal-header button")?.click();
		await settle();
		const discard = [...target.querySelectorAll<HTMLButtonElement>(".compose-close-actions button")].find(
			(button) => button.textContent?.includes("破棄する"),
		);
		discard?.click();
		await settle();
		expect(modalBody()).toBeNull();

		// 右下のボタンで開き直す。読み込み直してはいないので、引用の初期値は手元に残ったまま
		composeOpen.set(true);
		await settle();
		expect(modalBody()).not.toBeNull();
		expect(modalBody()?.textContent).not.toContain("ぼっちざろっく");

		// 同じリンクのまま読み直しただけ（いいねのあとなど。掃除したのはアドレスバーだけなので、
		// 読み直しでも同じ引用が返ってくる）では、投稿画面を開き直さず、引用も入れ直さない
		composeOpen.set(false);
		await settle();
		props.data = pageData(QUOTED_ANIME);
		await settle();
		expect(modalBody()).toBeNull();
		composeOpen.set(true);
		await settle();
		expect(modalBody()?.textContent).not.toContain("ぼっちざろっく");

		// 別の引用リンクで開いたら、また入る
		composeOpen.set(false);
		await settle();
		props.data = pageData(OTHER_ANIME);
		await settle();
		expect(modalBody()?.textContent).toContain("けいおん");

		await unmount(component);
		target.remove();
		composeOpen.set(false);
		window.localStorage.clear();
	});

	it("does not reopen the compose modal or re-attach the shared collection when the same share comes back on a reload", async () => {
		vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query }));
		const { composeOpen } = await import("#lib/stores/compose.ts");
		const shared = () => ({
			...pageData(null),
			pageExtras: Promise.resolve(extras(null, SHARED_COLLECTION)),
		});
		const props = $state({ data: shared() });
		const target = document.createElement("div");
		document.body.appendChild(target);
		const component = mount(HomePage, { target, props: props as never });
		await settle();

		const modalBody = () => target.querySelector<HTMLElement>(".compose-modal-body");
		expect(modalBody()?.textContent).toContain("ラブコメの棚");
		expect(desktopComposer(target).textContent).toContain("ラブコメの棚");

		// 投稿できたときと同じ順: シェアが外れる → 読み直し（同じシェアが返ってくる）→ 投稿画面が閉じる
		modalBody()?.querySelector<HTMLButtonElement>('button[aria-label="コレクションのシェアを削除"]')?.click();
		await settle();
		props.data = shared();
		await settle();
		expect(modalBody()?.textContent).not.toContain("ラブコメの棚");
		expect(desktopComposer(target).textContent).not.toContain("ラブコメの棚");
		composeOpen.set(false);
		await settle();

		// そのあとの読み直し（いいねなど）でも、閉じた投稿画面は開き直さない
		props.data = shared();
		await settle();
		expect(modalBody()).toBeNull();
		expect(desktopComposer(target).textContent).not.toContain("ラブコメの棚");

		await unmount(component);
		target.remove();
		composeOpen.set(false);
		window.localStorage.clear();
	});

	it("drops the held composer when the account switches, so nothing carries over", async () => {
		const props = $state({ data: pageData(QUOTED_ANIME) });
		const target = document.createElement("div");
		document.body.appendChild(target);
		const component = mount(HomePage, { target, props: props as never });
		await settle();
		expect(desktopComposer(target).textContent).toContain("ぼっちざろっく");

		// アカウント切替: 同じページのまま別ユーザーのデータで再読み込みされる
		props.data = pageData(null, 30, "other");
		await settle();
		expect(desktopComposer(target).querySelector("[role=status]")).not.toBeNull();
		expect(desktopComposer(target).textContent).not.toContain("ぼっちざろっく");

		await new Promise((resolve) => setTimeout(resolve, 60));
		await settle();
		expect(desktopComposer(target).querySelector("[role=status]")).toBeNull();
		expect(desktopComposer(target).textContent).not.toContain("ぼっちざろっく");

		await unmount(component);
		target.remove();
	});

	it("未ログインのホームには人気の作品を並べ、ログイン中は出さない（#706）", async () => {
		const popular = [
			{ ...QUOTED_ANIME, id: "11", title: "作品A" },
			{ ...QUOTED_ANIME, id: "12", title: "作品B" },
		];
		const guestData = {
			...pageData(null),
			profile: null,
			session: null,
			user: null,
			pageExtras: Promise.resolve({ ...extras(null), guestPopularAnime: popular }),
		};
		const props = $state({ data: guestData });
		const target = document.createElement("div");
		document.body.appendChild(target);
		const component = mount(HomePage, { target, props: props as never });
		await settle();
		const links = [...target.querySelectorAll(".home-guest-popular-grid a")].map((a) => a.getAttribute("href"));
		expect(links).toEqual(["/anime/11", "/anime/12"]);

		// ログイン中は案内ごと出ない
		props.data = { ...pageData(null), pageExtras: guestData.pageExtras } as never;
		await settle();
		expect(target.querySelector(".home-guest-popular")).toBeNull();

		await unmount(component);
		target.remove();
	});

	it("leaves posting to the FAB on narrow screens only while logged in (#508)", async () => {
		const props = $state({ data: pageData(null) });
		const target = document.createElement("div");
		document.body.appendChild(target);
		const component = mount(HomePage, { target, props: props as never });
		await settle();
		// 960px 以下で隠す印（FAB と同じ条件）。ログイン中だけに付け、未ログインの案内は隠さない
		expect(desktopComposer(target).classList.contains("composer-desktop--fab")).toBe(true);

		props.data = { ...pageData(null), profile: null, session: null, user: null } as never;
		await settle();
		expect(desktopComposer(target).classList.contains("composer-desktop--fab")).toBe(false);

		await unmount(component);
		target.remove();
	});

	it("cleans the quote params from the URL without re-running the page load", async () => {
		const props = $state({ data: pageData(QUOTED_ANIME) });
		const target = document.createElement("div");
		document.body.appendChild(target);
		const component = mount(HomePage, { target, props: props as never });
		await settle();

		// goto は load を再実行するので使わない。URL だけ書き換える
		expect(navigation.goto).not.toHaveBeenCalled();
		expect(navigation.replaceState).toHaveBeenCalledTimes(1);
		const [cleaned] = navigation.replaceState.mock.calls[0] as unknown as [string];
		const url = new URL(cleaned, window.location.origin);
		expect(url.searchParams.has("quote_anime")).toBe(false);
		expect(url.hash).toBe("");

		await unmount(component);
		target.remove();
	});
});
