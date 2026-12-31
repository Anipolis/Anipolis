import { mount, tick, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Post } from "#lib/types.ts";
import { makeTimelinePosts } from "./fixtures/timeline";
import LiveRoomPostCard from "./LiveRoomPostCard.svelte";
import PostComposer from "./PostComposer.svelte";
import PostRow from "./PostRow.svelte";

vi.mock("$app/forms", () => ({ enhance: () => ({ destroy() {} }) }));
vi.mock("$app/navigation", () => ({ goto: vi.fn(), replaceState: vi.fn() }));
vi.mock("$app/state", () => ({ page: { url: new URL("http://localhost/") } }));

function fixturePost(index: number) {
	const post = makeTimelinePosts()[index];
	if (!post) throw new Error("Missing fixture post");
	return post;
}

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const dispose of cleanup.splice(0)) await dispose();
	document.body.innerHTML = "";
});

describe("shared reaction rows", () => {
	it("opens the list of quotes and reposters from the repost menu", async () => {
		const quote = { ...fixturePost(1), id: "quote-1", quoted_post: fixturePost(0).quoted_post };
		const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
			String(input).includes("/quotes")
				? Response.json({ quotes: [quote] })
				: Response.json({
						users: [
							{ user_id: "u1", username: "reposter", display_name: "リポストした人", avatar_url: null },
						],
					}),
		);
		vi.stubGlobal("fetch", fetchMock);
		cleanup.push(async () => {
			vi.unstubAllGlobals();
		});
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(PostRow, {
			target,
			props: { post: { ...fixturePost(0), repost_count: 2 }, currentUserId: "preview-user-1" },
		});
		cleanup.push(() => unmount(component));
		await tick();
		// リポストの件数は押せない数字。一覧はリポストのメニューから開く
		expect(target.querySelector(".post-footer .post-repost-count")).toBeNull();
		target.querySelector<HTMLButtonElement>('.post-footer button[aria-label="リポスト"]')?.click();
		await tick();
		[...target.querySelectorAll<HTMLButtonElement>(".repost-menu-item")]
			.find((item) => item.textContent?.trim() === "リポストした人")
			?.click();
		// 引用があれば引用のタブから開き、引用した投稿を行で出す
		await vi.waitFor(() => expect(target.querySelectorAll(".post-reposts-panel .post-row")).toHaveLength(1));
		expect(target.querySelector('.post-reposts-tabs [aria-selected="true"]')?.textContent?.trim()).toBe("引用");
		target.querySelector<HTMLButtonElement>("#post-reposts-tab-reposts")?.click();
		await tick();
		expect(target.querySelector(".post-reposts-panel .user-row")?.textContent).toContain("@reposter");
	});
	it("hides the reposters item while the post has no reposts or quotes", async () => {
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(PostRow, {
			target,
			props: { post: { ...fixturePost(0), repost_count: 0 }, currentUserId: "preview-user-1" },
		});
		cleanup.push(() => unmount(component));
		await tick();
		target.querySelector<HTMLButtonElement>('.post-footer button[aria-label="リポスト"]')?.click();
		await tick();
		const items = [...target.querySelectorAll(".repost-menu-item")].map((item) => item.textContent?.trim());
		expect(items).toEqual(["リポスト", "引用リポスト"]);
	});
	it("opens the repost menu downward only when it would not fit above", async () => {
		// 上端からの位置だけを変えて、上に入るとき・入らないときを作る
		let top = 300;
		const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
			this: HTMLElement,
		) {
			const height = this.classList.contains("repost-dropdown") ? 130 : 28;
			return new DOMRect(0, top, 180, height);
		});
		cleanup.push(async () => rect.mockRestore());
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(PostRow, { target, props: { post: fixturePost(0), currentUserId: "preview-user-1" } });
		cleanup.push(() => unmount(component));
		await tick();
		const button = target.querySelector<HTMLButtonElement>('.post-footer button[aria-label="リポスト"]');
		button?.click();
		await tick();
		expect(target.querySelector(".repost-dropdown")?.classList.contains("repost-dropdown--below")).toBe(false);
		button?.click();
		await tick();

		top = 40;
		button?.click();
		await tick();
		expect(target.querySelector(".repost-dropdown")?.classList.contains("repost-dropdown--below")).toBe(true);
	});
	it("moves the like from the right edge into the action row while a room row is open", async () => {
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(PostRow, { target, props: { post: fixturePost(0), insideRoom: true } });
		cleanup.push(() => unmount(component));
		await tick();
		// 閉じているあいだ、いいねは本文の右。操作の行は出ていない
		expect(target.querySelector(".post-row-main .post-like-btn")).not.toBeNull();
		expect(target.querySelector(".post-row-actions")).toBeNull();
		target.querySelector<HTMLButtonElement>('[aria-label="投稿の返信を表示"]')?.click();
		await tick();
		// 開くと、いいねは操作の行へ移る
		expect(target.querySelector(".post-row-main .post-like-btn")).toBeNull();
		expect(target.querySelector(".post-row-actions .post-like-btn")).not.toBeNull();
		// もう一度行を押すと閉じて、いいねは右へ戻る
		target.querySelector<HTMLButtonElement>('[aria-label="投稿の返信を表示"]')?.click();
		await tick();
		expect(target.querySelector(".post-row-main .post-like-btn")).not.toBeNull();
		expect(target.querySelector(".post-row-actions")).toBeNull();
	});
	it("実況ルームの閉じた行は、返信が付いているときだけ「2件の返信」と出す", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Response.json({ replies: [], nextCursor: null, hasMore: false })),
		);
		cleanup.push(async () => {
			vi.unstubAllGlobals();
		});
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(PostRow, {
			target,
			props: { post: { ...fixturePost(0), reply_count: 2, like_count: 0, liked_by_me: false }, insideRoom: true },
		});
		cleanup.push(() => unmount(component));
		await tick();
		// 閉じていても件数が文字で出る。操作の行は出さず、いいねは本文の右のまま
		const label = target.querySelector(".post-row-reply-count");
		expect(label?.textContent?.trim()).toBe("2件の返信");
		// 文字はボタンにしない（行のどこを押しても開く）
		expect(label?.closest("button, a")).toBeNull();
		expect(target.querySelector(".post-row-actions")).toBeNull();
		expect(target.querySelector(".post-row-main .post-like-btn")).not.toBeNull();
		// まだ付いていないいいねは、薄い色にする印が付く
		expect(target.querySelector(".post-row")?.classList.contains("post-row--no-likes")).toBe(true);
		// 文字を押しても行が開き、文字は操作の行に置き換わる（件数は返信の記号の横）
		(label as HTMLElement).click();
		await tick();
		expect(target.querySelector(".post-row-reply-count")).toBeNull();
		expect(target.querySelectorAll(".post-row-actions .post-footer-item")).toHaveLength(3);
		expect(
			target.querySelector(".post-row-actions .post-footer-item .reaction-count-static")?.textContent?.trim(),
		).toBe("2");
	});
	it("実況ルームの閉じた行は、返信が無ければ何も足さない", async () => {
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(PostRow, {
			target,
			props: { post: { ...fixturePost(0), reply_count: 0 }, insideRoom: true },
		});
		cleanup.push(() => unmount(component));
		await tick();
		expect(target.querySelector(".post-row-reply-count")).toBeNull();
		expect(target.querySelector(".post-row-actions")).toBeNull();
	});
	it("実況ルームの行は、同じ人の投稿が続いてもアイコン・名前・いいねを毎回出す", async () => {
		const target = document.body.appendChild(document.createElement("div"));
		const first = { ...fixturePost(0), like_count: 3 };
		const second = { ...fixturePost(0), id: "same-author-next", like_count: 0, liked_by_me: false };
		const rows = [first, second].map((post) => mount(PostRow, { target, props: { post, insideRoom: true } }));
		cleanup.push(async () => {
			for (const row of rows) await unmount(row);
		});
		await tick();
		const mounted = [...target.querySelectorAll(".post-row")];
		expect(mounted).toHaveLength(2);
		for (const row of mounted) {
			expect(row.querySelector(".post-row-head .post-row-avatar")).not.toBeNull();
			expect(row.querySelector(".post-row-head .post-row-name")).not.toBeNull();
			expect(row.querySelector(".post-row-main .post-like-btn")).not.toBeNull();
		}
		// いいねが付いている行は薄くしない
		expect(mounted.map((row) => row.classList.contains("post-row--no-likes"))).toEqual([false, true]);
	});
	it("keeps the same action row before and after opening, with the rest in the more menu", async () => {
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(PostRow, {
			target,
			props: { post: fixturePost(0), currentUserId: "preview-user-0" },
		});
		cleanup.push(() => unmount(component));
		await tick();
		// タイムラインの行は、閉じていても返信・リポスト・いいねが出ている。「…」は名前の行の右端
		const labels = () =>
			[...target.querySelectorAll(".post-row-actions button[aria-label]")].map((el) =>
				el.getAttribute("aria-label"),
			);
		const closed = labels();
		// いいねの件数は、自分の投稿でも押せない数字（他人の投稿と同じ形）
		expect(closed).toEqual(["返信", "リポスト", "いいね"]);
		expect(target.querySelector(".post-footer-like button.reaction-count-button")).toBeNull();
		expect(target.querySelector('.post-row-head [aria-label="その他の操作"]')).not.toBeNull();
		expect(target.querySelector(".post-reply-form")).toBeNull();
		expect(target.querySelector(".anime-quote-card .anime-quote-title")?.textContent).toContain("星をめぐる旅");
		// 返信が 0 件のタイムラインの行は、押しても開くものが無いので押せる形にしない
		expect(target.querySelector(".post-row-hitarea")).toBeNull();
		expect(target.querySelector(".post-row")?.classList.contains("post-row--static")).toBe(true);
		target.querySelector<HTMLElement>(".post-row-body")?.click();
		await tick();
		expect(target.querySelector(".post-row")?.classList.contains("post-row--selected")).toBe(false);
		// 返信ボタンを押すと入力欄が出る。操作の行の中身は変わらない
		target.querySelector<HTMLButtonElement>('.post-footer button[aria-label="返信"]')?.click();
		await tick();
		expect(target.querySelector(".post-reply-form")).not.toBeNull();
		expect(labels()).toEqual(closed);
		// ブックマーク・共有・削除は「…」のメニューの中
		target.querySelector<HTMLButtonElement>('[aria-label="その他の操作"]')?.click();
		await tick();
		const items = [...target.querySelectorAll('.post-more-menu [role="menuitem"]')].map((el) =>
			el.textContent?.trim(),
		);
		// 自分の投稿にいいねが付いていれば、「いいねした人」もメニューから開く
		expect(items).toEqual(["ブックマーク", "リンクをコピー", "X でポスト", "いいねした人", "削除"]);
		// メニューが開いているあいだの Esc は、メニューだけを閉じる
		window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		await tick();
		expect(target.querySelector(".post-more-menu")).toBeNull();
		expect(target.querySelector(".post-reply-form")).not.toBeNull();
		expect(target.querySelector("time")?.getAttribute("datetime")).toBe("2026-09-08T12:00:00.000Z");
		window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		await tick();
		expect(target.querySelector(".post-reply-form")).toBeNull();
		expect(labels()).toEqual(closed);
	});
	it("puts the author on the first line and the like in the action row", async () => {
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(PostRow, { target, props: { post: fixturePost(0) } });
		cleanup.push(() => unmount(component));
		await tick();
		expect(target.querySelector(".post-row-head .post-row-name")).not.toBeNull();
		expect(target.querySelector(".post-row-main .post-content")).not.toBeNull();
		expect(target.querySelector('.post-row-main [aria-label="いいね"]')).toBeNull();
		expect(target.querySelector('.post-footer [aria-label="いいね"]')).not.toBeNull();
	});
	it.each([["timeline", PostRow]] as const)(
		"lays %s images out in rows of two sized by each image's own ratio",
		async (_, Component) => {
			const urls = ["https://example.com/a.png", "https://example.com/b.png", "https://example.com/c.png"];
			const target = document.body.appendChild(document.createElement("div"));
			const component = mount(Component, {
				target,
				props: { post: { ...fixturePost(0), image_urls: urls } },
			});
			cleanup.push(() => unmount(component));
			await tick();
			const rows = [...target.querySelectorAll<HTMLElement>(".post-image-row")];
			expect(rows.map((row) => row.querySelectorAll("img").length)).toEqual([2, 1]);
			const img = rows[0]?.querySelector("img");
			if (!img) throw new Error("Missing image");
			Object.defineProperty(img, "naturalWidth", { value: 600 });
			Object.defineProperty(img, "naturalHeight", { value: 1200 });
			img.dispatchEvent(new Event("load"));
			await tick();
			expect(img.parentElement?.style.aspectRatio).toBe("0.5 / 1");
			// 行の中で合計 1 になるよう割るので、隣（測る前は 4:3）と縦横比の割合で幅を分ける
			expect(Number(img.parentElement?.style.flexGrow)).toBeCloseTo(0.5 / (0.5 + 4 / 3));
		},
	);
	it("keeps a measured image ratio when the signed URL is reissued on reload", async () => {
		const signed = (token: string) =>
			`https://example.supabase.co/storage/v1/object/sign/post-images/u/a.png?token=${token}`;
		const props = $state({ post: { ...fixturePost(0), image_urls: [signed("first")] } });
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(PostRow, { target, props });
		cleanup.push(() => unmount(component));
		await tick();
		const img = target.querySelector<HTMLImageElement>(".post-image-row img");
		if (!img) throw new Error("Missing image");
		let loaded = true;
		Object.defineProperty(img, "naturalWidth", { get: () => (loaded ? 600 : 0) });
		Object.defineProperty(img, "naturalHeight", { get: () => (loaded ? 1200 : 0) });
		img.dispatchEvent(new Event("load"));
		await tick();

		// タイムラインを読み直すと、同じ画像でも token だけが違う URL になる。新しい URL はまだ読み込み中
		loaded = false;
		props.post = { ...props.post, image_urls: [signed("second")] };
		await tick();
		const link = target.querySelector<HTMLElement>(".post-image-natural-link");
		expect(link?.querySelector("img")?.getAttribute("src")).toBe(signed("second"));
		expect(link?.style.aspectRatio).toBe("0.5 / 1");
	});
	it("keeps images and per-post likes in the room while suppressing repeated anime context", async () => {
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(LiveRoomPostCard, {
			target,
			props: { post: fixturePost(18), currentUserId: "preview-user-0" },
		});
		cleanup.push(() => unmount(component));
		await tick();
		expect(target.querySelector(".post-row-room")).toBeNull();
		expect(target.querySelector(".post-image-row img[alt='投稿画像 1']")).not.toBeNull();
		expect(target.querySelector('[aria-label="いいね"]')).not.toBeNull();
		target.querySelector<HTMLButtonElement>('[aria-label="投稿の返信を表示"]')?.click();
		await tick();
		expect(target.querySelector(".post-footer")).not.toBeNull();
	});
	it("protects spoiler text until explicitly revealed in the room", async () => {
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(LiveRoomPostCard, { target, props: { post: fixturePost(22) } });
		cleanup.push(() => unmount(component));
		await tick();
		expect(target.querySelector(".post-cw-content")?.getAttribute("aria-hidden")).toBe("true");
		target.querySelector<HTMLButtonElement>(".post-cw-banner")?.click();
		await tick();
		expect(target.querySelector(".post-content")?.textContent).toContain("音楽も最高");
	});
	it("closes the quote modal on a backdrop click without opening the post", async () => {
		const { goto } = await import("$app/navigation");
		vi.mocked(goto).mockClear();
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(PostRow, {
			target,
			props: { post: fixturePost(0), currentUserId: "preview-user-0" },
		});
		cleanup.push(() => unmount(component));
		await tick();
		target.querySelector<HTMLButtonElement>('[aria-label="投稿の返信を表示"]')?.click();
		await tick();
		target.querySelector<HTMLButtonElement>('[aria-label="リポスト"]')?.click();
		await tick();
		target.querySelector<HTMLButtonElement>(".repost-menu-item-quote")?.click();
		await tick();
		// 共通の Modal（<dialog>）では、カードの外（= <dialog> 自身）を押すと閉じる
		const dialog = target.querySelector<HTMLDialogElement>("dialog:has(.quote-modal-card)");
		if (!dialog) throw new Error("Missing quote modal");
		dialog.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
		dialog.click();
		await tick();
		expect(target.querySelector(".quote-modal-card")).toBeNull();
		expect(goto).not.toHaveBeenCalled();
	});
	it("starts the composer on one line with its tools visible and a counter near the limit", async () => {
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(PostComposer, { target, props: { username: "viewer", avatarUrl: null } });
		cleanup.push(() => unmount(component));
		await tick();
		const textarea = target.querySelector("textarea");
		if (!textarea) throw new Error("Missing composer textarea");
		expect(textarea.getAttribute("rows")).toBe("1");
		expect(target.querySelector(".char-count")).toBeNull();
		// d42d1e2 で添付・引用・CW・ルームの道具は「+」メニューをやめて常時表示になった
		expect(target.querySelector('[aria-label="画像を添付"]')).not.toBeNull();
		expect(target.querySelector('[aria-label="画像・作品などを追加"]')).toBeNull();
		textarea.value = "あ".repeat(250);
		textarea.dispatchEvent(new Event("input", { bubbles: true }));
		await tick();
		expect(target.querySelector(".char-count")?.textContent).toBe("30");
	});
});

describe("CW（ネタバレ注意）の保護（#317〜#319）", () => {
	const quoted = {
		id: "quoted-1",
		content: "最終回で主人公が旅を終える",
		user_id: "preview-user-9",
		created_at: "2026-09-08T11:00:00.000Z",
		username: "spoiler_author",
		display_name: null,
		avatar_url: null,
		cw_anime_id: "42",
		cw_anime: { title: "星をめぐる旅" },
		image_urls: ["https://signed.example/spoiler.png"],
		anime_id: null,
		anime: null,
		quoted_post_id: null,
	};

	async function render(component: typeof PostRow, post: ReturnType<typeof fixturePost>) {
		const target = document.body.appendChild(document.createElement("div"));
		const instance = mount(component, { target, props: { post } });
		cleanup.push(() => unmount(instance));
		await tick();
		return target;
	}

	for (const [name, component] of [["タイムライン", PostRow]] as const) {
		it(`${name}: 折り畳み中は本文だけでなく画像・引用も隠し、展開すると見せる`, async () => {
			const post = { ...fixturePost(22), image_urls: ["https://example.com/spoiler.png"], quoted_post: null };
			const target = await render(component, post);

			const hidden = target.querySelector(".post-cw-content");
			expect(hidden?.getAttribute("aria-hidden")).toBe("true");
			expect(hidden?.hasAttribute("inert")).toBe(true);
			// 画像は折り畳みの中にある（外に出ていない）
			expect(target.querySelector(".post-cw-content img[alt='投稿画像 1']")).not.toBeNull();
			expect(target.querySelectorAll("img[alt='投稿画像 1']")).toHaveLength(1);

			target.querySelector<HTMLButtonElement>(".post-cw-banner")?.click();
			await tick();
			expect(target.querySelector(".post-cw-content")?.getAttribute("aria-hidden")).toBe("false");
			expect(target.querySelector(".post-cw-content")?.hasAttribute("inert")).toBe(false);
			// 押した文字は消え、隠し直す操作は出さない
			expect(target.querySelector(".post-cw-banner")).toBeNull();
			expect(document.activeElement).toBe(target.querySelector(".post-cw-content-body"));
		});
	}

	it("作品の情報が取れなくても CW の ID があれば折り畳む（通常の本文として出さない）", async () => {
		const post = { ...fixturePost(22), cw_anime: null };
		const target = await render(PostRow, post);
		expect(target.querySelector(".post-cw-banner")?.textContent).toContain("ネタバレを表示");
		expect(target.querySelector(".post-cw-content")?.getAttribute("aria-hidden")).toBe("true");
	});

	it("CW の無い投稿は折り畳まない", async () => {
		const target = await render(PostRow, fixturePost(0));
		expect(target.querySelector(".post-cw-banner")).toBeNull();
		expect(target.querySelector(".post-content")).not.toBeNull();
	});

	it("引用元に CW があれば、引用枠は本文の代わりに警告を出す", async () => {
		const post = { ...fixturePost(0), quoted_post_id: quoted.id, quoted_post: quoted };
		const target = await render(PostRow, post);
		const quote = target.querySelector(".quoted-post");
		expect(quote?.textContent).toContain("『星をめぐる旅』のネタバレを含む投稿");
		expect(quote?.textContent).not.toContain("最終回");
		// 引用元の画像も出さない（#290）
		expect(quote?.querySelector("img.quoted-post-image")).toBeNull();
		// 本文を読むには元の投稿（CW で折り畳まれる）を開く
		expect(quote?.getAttribute("href")).toBe("/posts/quoted-1");
	});

	for (const [name, component] of [["タイムライン", PostRow]] as const) {
		it(`${name}: 引用リポストの作成画面でも、CW 付き投稿の本文をプレビューに出さない`, async () => {
			const target = document.body.appendChild(document.createElement("div"));
			const instance = mount(component, {
				target,
				props: { post: fixturePost(22), currentUserId: "preview-user-0" },
			});
			cleanup.push(() => unmount(instance));
			await tick();
			// CW を折り畳んだまま 投稿の操作 → リポスト → 引用リポスト
			target.querySelector<HTMLButtonElement>('[aria-label="投稿の返信を表示"]')?.click();
			await tick();
			target.querySelector<HTMLButtonElement>('[aria-label="リポスト"]')?.click();
			await tick();
			target.querySelector<HTMLButtonElement>(".repost-menu-item-quote")?.click();
			await tick();

			const preview = target.querySelector(".quote-preview-content");
			expect(target.querySelector(".post-cw-content")?.getAttribute("aria-hidden")).toBe("true");
			expect(preview?.textContent).toContain("『星をめぐる旅』のネタバレを含む投稿");
			expect(preview?.textContent).not.toContain("音楽も最高");
		});
	}

	it("引用リポストの作成画面で、画像だけの投稿は縮小画像を出し、押すと拡大できる", async () => {
		const post = {
			...fixturePost(0),
			content: "",
			image_urls: ["https://signed.example/a.png", "https://signed.example/b.png"],
			anime_quote: null,
			quoted_post_id: null,
			quoted_post: null,
		};
		const target = document.body.appendChild(document.createElement("div"));
		const instance = mount(PostRow, { target, props: { post, currentUserId: "preview-user-0" } });
		cleanup.push(() => unmount(instance));
		await tick();
		target.querySelector<HTMLButtonElement>('[aria-label="投稿の返信を表示"]')?.click();
		await tick();
		target.querySelector<HTMLButtonElement>('[aria-label="リポスト"]')?.click();
		await tick();
		target.querySelector<HTMLButtonElement>(".repost-menu-item-quote")?.click();
		await tick();

		const preview = target.querySelector(".quote-preview");
		// 本文が無ければ空の段落は出さず、画像を出す
		expect(preview?.querySelector(".quote-preview-content")).toBeNull();
		const images = preview?.querySelectorAll<HTMLImageElement>("img.quoted-post-image") ?? [];
		expect([...images].map((img) => img.getAttribute("src"))).toEqual([
			"https://signed.example/a.png",
			"https://signed.example/b.png",
		]);
		preview?.querySelector<HTMLButtonElement>('[aria-label="引用元の画像 2 を拡大"]')?.click();
		await tick();
		expect(target.querySelector("img.lightbox-image")?.getAttribute("src")).toBe("https://signed.example/b.png");
		// 拡大を閉じても、作成画面は開いたまま
		target.querySelector<HTMLButtonElement>(".lightbox-close")?.click();
		await tick();
		expect(target.querySelector("img.lightbox-image")).toBeNull();
		expect(target.querySelector(".quote-preview")).not.toBeNull();
	});

	it("引用元に CW が無ければ、引用枠は本文を出す", async () => {
		const post = {
			...fixturePost(0),
			quoted_post_id: quoted.id,
			quoted_post: { ...quoted, cw_anime_id: null, cw_anime: null },
		};
		const target = await render(PostRow, post);
		expect(target.querySelector(".quoted-post")?.textContent).toContain("最終回で主人公が旅を終える");
	});
});

describe("引用枠の画像・作品名（#290）", () => {
	function quotedPost(overrides: Partial<NonNullable<Post["quoted_post"]>> = {}): NonNullable<Post["quoted_post"]> {
		return {
			id: "quoted-290",
			content: "",
			user_id: "preview-user-8",
			created_at: "2026-09-08T11:00:00.000Z",
			username: "image_author",
			display_name: null,
			avatar_url: null,
			cw_anime_id: null,
			cw_anime: null,
			image_urls: [],
			anime_id: null,
			anime: null,
			quoted_post_id: null,
			...overrides,
		};
	}

	async function renderQuote(
		component: typeof PostRow | typeof LiveRoomPostCard,
		quoted: NonNullable<Post["quoted_post"]>,
		base: Post = fixturePost(0),
	) {
		const target = document.body.appendChild(document.createElement("div"));
		const instance = mount(component, {
			target,
			props: { post: { ...base, quoted_post_id: quoted.id, quoted_post: quoted } },
		});
		cleanup.push(() => unmount(instance));
		await tick();
		const quote = target.querySelector<HTMLAnchorElement>(".quoted-post");
		if (!quote) throw new Error("引用枠が出ていない");
		return { target, quote };
	}

	for (const [name, component] of [
		["タイムライン", PostRow],
		["実況ルーム", LiveRoomPostCard],
	] as const) {
		it(`${name}: 画像だけの投稿の引用は、縮小した画像を出し（ラベルは出さない）、押すと元の投稿へ`, async () => {
			const { quote } = await renderQuote(
				component,
				quotedPost({ image_urls: ["https://signed.example/a.png", "https://signed.example/b.png"] }),
			);
			const images = quote.querySelectorAll<HTMLImageElement>("img.quoted-post-image");
			expect([...images].map((img) => img.getAttribute("src"))).toEqual([
				"https://signed.example/a.png",
				"https://signed.example/b.png",
			]);
			expect(quote.querySelector(".quoted-post-placeholder")).toBeNull();
			// 画像は拡大のボタンにせず、引用枠ごと元の投稿へのリンクにする
			expect(quote.querySelector("button")).toBeNull();
			expect(quote.getAttribute("href")).toBe("/posts/quoted-290");
		});
	}

	it("作品引用だけの投稿の引用は、作品名を出す", async () => {
		const { quote } = await renderQuote(
			PostRow,
			quotedPost({ anime_id: "7", anime: { id: "7", title: "夜空のレコード" } }),
		);
		expect(quote.querySelector(".quoted-post-anime-title")?.textContent).toBe("夜空のレコード");
		expect(quote.querySelector(".quoted-post-placeholder")).toBeNull();
	});

	it("本文がある引用は、本文と画像・作品名を並べて出す（ラベルは出さない）", async () => {
		const { quote } = await renderQuote(
			PostRow,
			quotedPost({
				content: "このカット最高",
				image_urls: ["https://signed.example/a.png"],
				anime_id: "7",
				anime: { id: "7", title: "夜空のレコード" },
			}),
		);
		expect(quote.querySelector(".quoted-post-content")?.textContent).toBe("このカット最高");
		expect(quote.querySelector(".quoted-post-placeholder")).toBeNull();
		expect(quote.querySelectorAll("img.quoted-post-image")).toHaveLength(1);
		expect(quote.querySelector(".quoted-post-anime-title")?.textContent).toBe("夜空のレコード");
	});

	it("何も添付の無い空の引用でも、空の枠にしない", async () => {
		const { quote } = await renderQuote(PostRow, quotedPost());
		expect(quote.querySelector(".quoted-post-placeholder")?.textContent).toBe("投稿を表示");
	});

	it("引用元に CW があれば、画像・作品名を出さずに警告だけを出す", async () => {
		const { quote } = await renderQuote(
			PostRow,
			quotedPost({
				cw_anime_id: "42",
				cw_anime: { title: "星をめぐる旅" },
				image_urls: ["https://signed.example/spoiler.png"],
				anime_id: "42",
				anime: { id: "42", title: "星をめぐる旅" },
			}),
		);
		expect(quote.textContent).toContain("『星をめぐる旅』のネタバレを含む投稿");
		expect(quote.querySelector("img")).toBeNull();
		expect(quote.querySelector(".quoted-post-anime")).toBeNull();
	});

	it("引用した側の投稿に CW があれば、引用枠の画像も折り畳みの中に入る", async () => {
		const { target } = await renderQuote(
			PostRow,
			quotedPost({ image_urls: ["https://signed.example/a.png"] }),
			fixturePost(22),
		);
		expect(target.querySelector(".post-cw-content")?.getAttribute("aria-hidden")).toBe("true");
		expect(target.querySelector(".post-cw-content .quoted-post-image")).not.toBeNull();
	});
});

describe("実況ルームの返信の続き（#325）", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function reply(index: number) {
		const base = fixturePost(0);
		const id = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
		const second = String(index % 60).padStart(2, "0");
		const minute = String(Math.floor(index / 60)).padStart(2, "0");
		return {
			...base,
			id,
			parent_id: base.id,
			content: `返信${index}`,
			created_at: `2026-10-13T12:${minute}:${second}.000Z`,
		};
	}

	it("展開して返信を読み込んだ後に返信が付いたら、増えた分を一覧に取り足す（#324）", async () => {
		const all = [reply(0), reply(1)];
		let available = 1;
		const fetchMock = vi.fn(async (input: string) => {
			const url = new URL(input, "http://localhost");
			const limit = Number(url.searchParams.get("limit") ?? "3");
			// mode=recent は公開済みの返信のうち新しい limit 件を古い順に返す
			return Response.json({ replies: all.slice(0, available).slice(-limit) });
		});
		vi.stubGlobal("fetch", fetchMock);

		const props = $state({ post: { ...fixturePost(18), reply_count: 1 }, currentUserId: "preview-user-0" });
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(LiveRoomPostCard, { target, props });
		cleanup.push(() => unmount(component));
		await tick();
		target.querySelector<HTMLButtonElement>('[aria-label="投稿の返信を表示"]')?.click();
		await vi.waitFor(() => expect(target.querySelectorAll(".live-reply")).toHaveLength(1));

		// ルームの再確認で返信数だけが 2 に更新される
		available = 2;
		props.post = { ...props.post, reply_count: 2 };
		await vi.waitFor(() => expect(target.querySelectorAll(".live-reply")).toHaveLength(2));
		expect(target.querySelector(".live-reply:last-of-type")?.textContent).toContain("返信1");
		// 増えた1件だけを取り足し、一覧を出したまま更新する（読み込み中の表示に戻さない）
		const lastUrl = new URL(String(fetchMock.mock.calls.at(-1)?.[0]), "http://localhost");
		expect(lastUrl.searchParams.get("mode")).toBe("recent");
		expect(lastUrl.searchParams.get("limit")).toBe("1");
		expect(target.querySelector(".live-more-replies")).toBeNull();
	});

	it("101件目以降も「さらに表示する」で辿れ、最新の返信を失わない", async () => {
		const all = Array.from({ length: 150 }, (_, i) => reply(i));
		const fetchMock = vi.fn(async (input: string) => {
			const url = new URL(input, "http://localhost");
			if (url.searchParams.get("mode") === "recent") return Response.json({ replies: all.slice(-3) });
			const afterId = url.searchParams.get("after_id");
			const start = afterId ? all.findIndex((r) => r.id === afterId) + 1 : 0;
			const page = all.slice(start, start + 100);
			const last = page[page.length - 1];
			return Response.json({
				replies: page,
				nextCursor: last ? { createdAt: last.created_at, id: last.id } : null,
				hasMore: start + 100 < all.length,
			});
		});
		vi.stubGlobal("fetch", fetchMock);

		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(LiveRoomPostCard, {
			target,
			props: { post: { ...fixturePost(18), reply_count: 150 }, currentUserId: "preview-user-0" },
		});
		cleanup.push(() => unmount(component));
		await tick();
		target.querySelector<HTMLButtonElement>('[aria-label="投稿の返信を表示"]')?.click();
		await vi.waitFor(() => expect(target.querySelectorAll(".live-reply")).toHaveLength(3));
		expect(target.querySelector(".live-more-replies")?.textContent).toContain("残り147件");

		target.querySelector<HTMLButtonElement>(".live-more-replies")?.click();
		await vi.waitFor(() => expect(target.querySelectorAll(".live-reply")).toHaveLength(150));
		// 取り切ったら追加のボタンは出さない。最新の返信も残っている
		expect(target.querySelector(".live-more-replies")).toBeNull();
		expect(target.querySelector(".live-reply:last-of-type")?.textContent).toContain("返信149");
		// 2ページ目は1ページ目の境界から続けて取る
		const allModeCalls = fetchMock.mock.calls
			.map(([input]) => new URL(input, "http://localhost"))
			.filter((u) => u.searchParams.get("mode") === "all");
		expect(allModeCalls).toHaveLength(2);
		expect(allModeCalls[1]?.searchParams.get("after_id")).toBe(all[99]?.id);
	});

	it("最新の返信がミュートなどで全部隠れても、「さらに表示する」で古い返信へ進める", async () => {
		const older = [reply(0), reply(1)];
		const fetchMock = vi.fn(async (input: string) => {
			const url = new URL(input, "http://localhost");
			// 最新3件はミュートした人の返信で、サーバーが除いて空になった
			if (url.searchParams.get("mode") === "recent") return Response.json({ replies: [] });
			return Response.json({ replies: older, nextCursor: null, hasMore: false });
		});
		vi.stubGlobal("fetch", fetchMock);

		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(LiveRoomPostCard, {
			target,
			props: { post: { ...fixturePost(18), reply_count: 5 }, currentUserId: "preview-user-0" },
		});
		cleanup.push(() => unmount(component));
		await tick();
		target.querySelector<HTMLButtonElement>('[aria-label="投稿の返信を表示"]')?.click();
		await vi.waitFor(() => expect(target.querySelector(".live-more-replies")).not.toBeNull());
		expect(target.querySelectorAll(".live-reply")).toHaveLength(0);

		target.querySelector<HTMLButtonElement>(".live-more-replies")?.click();
		await vi.waitFor(() => expect(target.querySelectorAll(".live-reply")).toHaveLength(2));
	});
	it("ルームの再確認で見えなくなった返信は、開いている返信欄から外す（#559）", async () => {
		const all = [reply(0), reply(1), reply(2)];
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Response.json({ replies: all })),
		);
		const reported: [string, string[]][] = [];
		const props = $state({
			post: { ...fixturePost(18), reply_count: 3 },
			currentUserId: "preview-user-0",
			hiddenPostIds: new Set<string>() as ReadonlySet<string>,
			onOpenRepliesChange: (postId: string, ids: string[]) => reported.push([postId, ids]),
		});
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(LiveRoomPostCard, { target, props });
		cleanup.push(() => unmount(component));
		await tick();
		const toggle = target.querySelector<HTMLButtonElement>('[aria-label="投稿の返信を表示"]');
		toggle?.click();
		await vi.waitFor(() => expect(target.querySelectorAll(".live-reply")).toHaveLength(3));
		// 表示中の返信を新しい順に知らせ、ルームが再確認に含められるようにする
		expect(reported.at(-1)).toEqual([props.post.id, [all[2]?.id, all[1]?.id, all[0]?.id]]);

		// 返信者をミュートした・返信が削除されたなどで、再確認の結果に返信1が無かった
		props.hiddenPostIds = new Set([all[1]?.id ?? ""]);
		await vi.waitFor(() => expect(target.querySelectorAll(".live-reply")).toHaveLength(2));
		expect(target.querySelector(".live-replies")?.textContent).not.toContain("返信1");
		expect(reported.at(-1)).toEqual([props.post.id, [all[2]?.id, all[0]?.id]]);

		// 閉じたら再確認の対象から外す
		toggle?.click();
		await tick();
		expect(reported.at(-1)).toEqual([props.post.id, []]);
	});

	it("返信が消えて返信数が減った後に付いた返信も取り込む（#559）", async () => {
		const all = [reply(0), reply(1)];
		const fetchMock = vi.fn(async (input: string) => {
			const url = new URL(input, "http://localhost");
			const limit = Number(url.searchParams.get("limit") ?? "3");
			return Response.json({ replies: all.slice(-limit) });
		});
		vi.stubGlobal("fetch", fetchMock);
		const props = $state({
			post: { ...fixturePost(18), reply_count: 2 },
			currentUserId: "preview-user-0",
			hiddenPostIds: new Set<string>() as ReadonlySet<string>,
		});
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(LiveRoomPostCard, { target, props });
		cleanup.push(() => unmount(component));
		await tick();
		target.querySelector<HTMLButtonElement>('[aria-label="投稿の返信を表示"]')?.click();
		await vi.waitFor(() => expect(target.querySelectorAll(".live-reply")).toHaveLength(2));

		// 返信0が削除され、再確認で見えなくなり返信数も 1 に減る
		all.shift();
		props.hiddenPostIds = new Set([reply(0).id]);
		props.post = { ...props.post, reply_count: 1 };
		await vi.waitFor(() => expect(target.querySelectorAll(".live-reply")).toHaveLength(1));

		// その後に新しい返信が付いて、返信数が 2 に戻る
		all.push(reply(2));
		props.post = { ...props.post, reply_count: 2 };
		await vi.waitFor(() => expect(target.querySelectorAll(".live-reply")).toHaveLength(2));
		expect(target.querySelector(".live-reply:last-of-type")?.textContent).toContain("返信2");
		expect(target.querySelector(".live-replies")?.textContent).not.toContain("返信0");
	});
	it("opens replies and the reply input in place on a timeline row", async () => {
		const parent = { ...fixturePost(0), reply_count: 1 };
		const reply = (id: string, content: string) => ({
			...fixturePost(1),
			id,
			parent_id: parent.id,
			content,
			reply_count: 0,
		});
		let sent: FormData | null = null;
		const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
			if (init?.method === "POST") {
				sent = init.body as FormData;
				return Response.json({ success: true, postId: "new-reply" });
			}
			const url = new URL(String(input), "http://localhost");
			return url.searchParams.get("mode") === "recent"
				? Response.json({ replies: [reply("new-reply", "送った返信")] })
				: Response.json({ replies: [reply("old-reply", "前からある返信")], nextCursor: null, hasMore: false });
		});
		vi.stubGlobal("fetch", fetchMock);
		cleanup.push(async () => {
			vi.unstubAllGlobals();
		});
		const target = document.body.appendChild(document.createElement("div"));
		const component = mount(PostRow, { target, props: { post: parent, currentUserId: "preview-user-0" } });
		cleanup.push(() => unmount(component));
		await tick();
		// 「…」も投稿のページへのリンクも無く、行を押すとその場に開く
		expect(target.querySelector(".post-row-menu")).toBeNull();
		expect(target.querySelector("a.post-row-hitarea")).toBeNull();
		target.querySelector<HTMLButtonElement>('[aria-label="投稿の返信を表示"]')?.click();
		await vi.waitFor(() => expect(target.querySelectorAll(".post-replies .post-row")).toHaveLength(1));
		// 行を押して開いたときは返信の一覧だけ。入力欄は返信ボタンを押したときに出して、そこへ移す
		expect(target.querySelector(".post-reply-form")).toBeNull();
		const replyButton = target.querySelector<HTMLButtonElement>('.post-footer button[aria-label="返信"]');
		replyButton?.click();
		await tick();
		const input = target.querySelector<HTMLTextAreaElement>(".post-reply-input");
		if (!input) throw new Error("Missing reply input");
		expect(document.activeElement).toBe(input);
		// もう一度押すと入力欄だけをしまう（返信の一覧は開いたまま）。書きかけは残る
		input.value = "書きかけ";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await tick();
		replyButton?.click();
		await tick();
		expect(target.querySelector(".post-reply-form")).toBeNull();
		expect(target.querySelectorAll(".post-replies .post-row")).toHaveLength(1);
		replyButton?.click();
		await tick();
		expect(target.querySelector<HTMLTextAreaElement>(".post-reply-input")?.value).toBe("書きかけ");
		const reopened = target.querySelector<HTMLTextAreaElement>(".post-reply-input");
		if (!reopened) throw new Error("Missing reply input");
		reopened.value = "送った返信";
		reopened.dispatchEvent(new Event("input", { bubbles: true }));
		await tick();
		target.querySelector<HTMLFormElement>(".post-reply-form")?.requestSubmit();
		await vi.waitFor(() => expect(target.querySelectorAll(".post-replies .post-row")).toHaveLength(2));
		expect((sent as FormData | null)?.get("parent_id")).toBe(parent.id);
		expect(reopened.value).toBe("");
		expect(target.querySelector(".post-footer .reaction-count-static")?.textContent).toBe("2");
	});
});

describe("ルームのミュート（投稿の「…」）", () => {
	function openMoreMenu(target: HTMLElement) {
		target.querySelector<HTMLButtonElement>('[aria-label="その他の操作"]')?.click();
	}
	const muteItem = (target: HTMLElement) =>
		[...target.querySelectorAll<HTMLButtonElement>(".post-kebab-item")].find(
			(item) => item.textContent?.trim() === "このルームをミュート",
		);

	it("タイムラインのルームの投稿からミュートすると、同じルームの行をその場で隠す", async () => {
		let sent: FormData | null = null;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
				sent = init?.body as FormData;
				return Response.json({ ok: true });
			}),
		);
		cleanup.push(async () => {
			vi.unstubAllGlobals();
		});
		const target = document.body.appendChild(document.createElement("div"));
		const other = document.body.appendChild(document.createElement("div"));
		// 他人のルームの投稿（作品 42）を2件。片方からミュートすると、もう片方も隠れる
		const first = mount(PostRow, { target, props: { post: fixturePost(2), currentUserId: "preview-user-0" } });
		const second = mount(PostRow, {
			target: other,
			props: { post: fixturePost(4), currentUserId: "preview-user-0" },
		});
		cleanup.push(() => unmount(first));
		cleanup.push(() => unmount(second));
		await tick();
		openMoreMenu(target);
		await tick();
		muteItem(target)?.click();
		await tick();
		// 確認は出さず、押したらすぐ送る。結果は項目の文字で見せる
		await vi.waitFor(() =>
			expect(target.querySelector(".post-more-menu")?.textContent).toContain("ミュートしました"),
		);
		await vi.waitFor(
			() => expect(other.querySelector(".post-row")?.classList.contains("post-row--muted-away")).toBe(true),
			{ timeout: 3000 },
		);
		expect(target.querySelector(".post-row")?.classList.contains("post-row--muted-away")).toBe(true);
		const body = sent as FormData | null;
		expect(body?.get("kind")).toBe("anime");
		expect(body?.get("id")).toBe("42");
		expect(body?.has("mode")).toBe(false);
	});

	it("ルームの中の投稿と自分の投稿には出さない", async () => {
		const target = document.body.appendChild(document.createElement("div"));
		const inRoom = mount(PostRow, {
			target,
			props: { post: fixturePost(2), currentUserId: "preview-user-0", insideRoom: true, defaultOpen: true },
		});
		cleanup.push(() => unmount(inRoom));
		await tick();
		openMoreMenu(target);
		await tick();
		expect(target.querySelector(".post-kebab-item")).not.toBeNull();
		expect(muteItem(target)).toBeUndefined();

		const own = document.body.appendChild(document.createElement("div"));
		const ownRow = mount(PostRow, {
			target: own,
			props: { post: fixturePost(0), currentUserId: "preview-user-0" },
		});
		cleanup.push(() => unmount(ownRow));
		await tick();
		openMoreMenu(own);
		await tick();
		expect(own.querySelector(".post-kebab-item")).not.toBeNull();
		expect(muteItem(own)).toBeUndefined();
	});
});
