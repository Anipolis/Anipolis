import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("$app/env", () => ({ browser: true }));

import {
	ANIME_LIST_CACHE_TTL_MS,
	animeListCacheToken,
	clearAnimeListCache,
	clearAnimeListCacheOnReturn,
	clearAnimeListCacheOnSubmit,
	isAnimeListCacheArea,
	peekAnimeList,
	storeAnimeList,
} from "./anime-list-cache.ts";
import type { AnimeListPageData } from "./server/anime-list-page.ts";

function pageData(userId: string | null, title = "作品"): AnimeListPageData {
	return {
		userId,
		animes: [{ id: "1", title } as AnimeListPageData["animes"][number]],
		total: 1,
		page: 1,
		pageSize: 50,
		isAdmin: false,
		tab: "popular",
		search: "",
		genres: [],
		genre: "",
		season: "",
		broadcastYear: "",
		broadcastSeason: "",
		broadcastSeasons: [],
		studio: "",
		producer: "",
		source: "",
	};
}

function submitForm(method: string, submitterMethod?: string) {
	const form = document.createElement("form");
	form.setAttribute("method", method);
	const button = document.createElement("button");
	if (submitterMethod) button.setAttribute("formmethod", submitterMethod);
	form.appendChild(button);
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		clearAnimeListCacheOnSubmit(event as SubmitEvent);
	});
	form.dispatchEvent(new SubmitEvent("submit", { submitter: button, bubbles: true }));
}

beforeEach(() => {
	clearAnimeListCache();
});

describe("作品一覧のキャッシュ", () => {
	it("同じ人・同じクエリなら期限内は覚えた結果を返す", () => {
		const data = pageData("user-a");
		storeAnimeList("?tab=trending", data, animeListCacheToken());

		expect(peekAnimeList("user-a", "?tab=trending")).toBe(data);
		expect(peekAnimeList("user-a", "?tab=trending&page=2")).toBeNull();
	});

	it("別の人には返さない（サーバーが返したユーザー ID で覚える）", () => {
		storeAnimeList("", pageData("user-a"), animeListCacheToken());

		expect(peekAnimeList("user-b", "")).toBeNull();
		expect(peekAnimeList(null, "")).toBeNull();
		expect(peekAnimeList("user-a", "")).not.toBeNull();
	});

	it("期限が切れた結果は返さない", () => {
		const now = Date.now();
		storeAnimeList("", pageData("user-a"), animeListCacheToken(), now);

		expect(peekAnimeList("user-a", "", now + ANIME_LIST_CACHE_TTL_MS - 1)).not.toBeNull();
		expect(peekAnimeList("user-a", "", now + ANIME_LIST_CACHE_TTL_MS)).toBeNull();
	});

	it("取得中に捨てられた結果は覚えない", () => {
		const token = animeListCacheToken();
		clearAnimeListCache();
		storeAnimeList("", pageData("user-a"), token);

		expect(peekAnimeList("user-a", "")).toBeNull();
	});

	it("覚えるページ数を超えたら古いものから捨てる", () => {
		for (let page = 1; page <= 31; page += 1) {
			storeAnimeList(`?page=${page}`, pageData("user-a"), animeListCacheToken());
		}

		expect(peekAnimeList("user-a", "?page=1")).toBeNull();
		expect(peekAnimeList("user-a", "?page=2")).not.toBeNull();
		expect(peekAnimeList("user-a", "?page=31")).not.toBeNull();
	});

	it("フォームの送信（POST）で捨て、検索フォーム（GET）では捨てない", () => {
		storeAnimeList("", pageData("user-a"), animeListCacheToken());
		submitForm("GET");
		expect(peekAnimeList("user-a", "")).not.toBeNull();

		submitForm("POST");
		expect(peekAnimeList("user-a", "")).toBeNull();
	});

	it("ボタンの formmethod が POST なら捨てる", () => {
		storeAnimeList("", pageData("user-a"), animeListCacheToken());
		submitForm("GET", "post");
		expect(peekAnimeList("user-a", "")).toBeNull();
	});

	it("別のタブやアプリから戻ってきたら捨てる", () => {
		storeAnimeList("", pageData("user-a"), animeListCacheToken());
		Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
		clearAnimeListCacheOnReturn();
		expect(peekAnimeList("user-a", "")).not.toBeNull();

		Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
		clearAnimeListCacheOnReturn();
		expect(peekAnimeList("user-a", "")).toBeNull();
	});

	it("作品一覧と作品ページの間では覚えたままにする", () => {
		expect(isAnimeListCacheArea("/anime")).toBe(true);
		expect(isAnimeListCacheArea("/anime/123")).toBe(true);
		expect(isAnimeListCacheArea("/animes")).toBe(false);
		expect(isAnimeListCacheArea("/rooms/anime/123/ep/1")).toBe(false);
		expect(isAnimeListCacheArea("/mylist")).toBe(false);
	});
});
