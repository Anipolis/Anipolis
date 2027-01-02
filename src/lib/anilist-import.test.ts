import { describe, expect, it, vi } from "vitest";
import {
	ANILIST_ENDPOINT,
	type AnilistEntry,
	AnilistImportError,
	anilistEntryToRow,
	fetchAnilistRows,
	fuzzyDateToIso,
	isValidAnilistUsername,
	normalizeAnilistUsername,
} from "./anilist-import";

function entry(overrides: Partial<AnilistEntry> & { mediaId?: number; idMal?: number | null } = {}): AnilistEntry {
	const { mediaId = 1, idMal = 1, ...rest } = overrides;
	return {
		status: "COMPLETED",
		score: 9,
		progress: 26,
		repeat: 1,
		startedAt: { year: 2020, month: 1, day: 5 },
		completedAt: { year: 2020, month: 2, day: 10 },
		media: { id: mediaId, idMal, title: { native: "カウボーイビバップ", romaji: "Cowboy Bebop" } },
		...rest,
	};
}

function respond(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function collection(entries: AnilistEntry[], hasNextChunk = false) {
	return { data: { MediaListCollection: { hasNextChunk, lists: [{ entries }] } } };
}

describe("isValidAnilistUsername", () => {
	it("英数字の名前だけを通す", () => {
		expect(isValidAnilistUsername("Josh")).toBe(true);
		expect(isValidAnilistUsername("a")).toBe(false);
		expect(isValidAnilistUsername("名前")).toBe(false);
		expect(isValidAnilistUsername("a b")).toBe(false);
	});
});

describe("normalizeAnilistUsername", () => {
	it("空白・@・プロフィールの URL からユーザー名だけを取り出す", () => {
		expect(normalizeAnilistUsername("  Josh  ")).toBe("Josh");
		expect(normalizeAnilistUsername("@Josh")).toBe("Josh");
		expect(normalizeAnilistUsername("https://anilist.co/user/Josh")).toBe("Josh");
		expect(normalizeAnilistUsername("https://anilist.co/user/Josh/animelist/Completed")).toBe("Josh");
		expect(normalizeAnilistUsername("anilist.co/user/Josh/?tab=1")).toBe("Josh");
		expect(normalizeAnilistUsername("https://www.anilist.co/user/Josh#top")).toBe("Josh");
	});

	it("ほかのサイトの URL はそのまま返す（形のチェックで弾かれる）", () => {
		expect(normalizeAnilistUsername("https://myanimelist.net/profile/Josh")).toBe(
			"https://myanimelist.net/profile/Josh",
		);
	});
});

describe("fuzzyDateToIso", () => {
	it("年月日がそろった日付だけを変換する", () => {
		expect(fuzzyDateToIso({ year: 2024, month: 3, day: 5 })).toBe("2024-03-05");
		expect(fuzzyDateToIso({ year: 2024, month: 3, day: null })).toBeNull();
		expect(fuzzyDateToIso({ year: null, month: null, day: null })).toBeNull();
		expect(fuzzyDateToIso(null)).toBeNull();
	});
});

describe("anilistEntryToRow", () => {
	it("状態・スコア・日付を Anipolis の形にする", () => {
		expect(anilistEntryToRow(entry())).toEqual({
			malId: 1,
			title: "カウボーイビバップ",
			status: "completed",
			score: 9,
			progress: 26,
			startedOn: "2020-01-05",
			finishedOn: "2020-02-10",
			rewatchCount: 1,
		});
	});

	it("見返し中は視聴中、計画中は視聴予定にする", () => {
		expect(anilistEntryToRow(entry({ status: "REPEATING" })).status).toBe("watching");
		expect(anilistEntryToRow(entry({ status: "CURRENT" })).status).toBe("watching");
		expect(anilistEntryToRow(entry({ status: "PAUSED" })).status).toBe("on_hold");
		expect(anilistEntryToRow(entry({ status: "DROPPED" })).status).toBe("dropped");
		expect(anilistEntryToRow(entry({ status: "PLANNING" })).status).toBe("plan_to_watch");
	});

	it("スコア 0 は付けていない扱い、日本語の題名が無ければローマ字", () => {
		const row = anilistEntryToRow(
			entry({ score: 0, media: { id: 2, idMal: null, title: { native: null, romaji: "Romaji" } } }),
		);
		expect(row.score).toBeNull();
		expect(row.title).toBe("Romaji");
		expect(row.malId).toBeNull();
	});
});

describe("fetchAnilistRows", () => {
	it("続きがある間は取りに行き、同じ作品は重ねない", async () => {
		const fetchFn = vi
			.fn()
			.mockResolvedValueOnce(respond(collection([entry({ mediaId: 1 }), entry({ mediaId: 2, idMal: 2 })], true)))
			.mockResolvedValueOnce(respond(collection([entry({ mediaId: 2, idMal: 2, status: "DROPPED" })])));
		const rows = await fetchAnilistRows("tester", fetchFn);
		expect(fetchFn).toHaveBeenCalledTimes(2);
		expect(fetchFn.mock.calls[0]?.[0]).toBe(ANILIST_ENDPOINT);
		const variables = JSON.parse(fetchFn.mock.calls[1]?.[1].body).variables;
		expect(variables).toMatchObject({ userName: "tester", chunk: 2 });
		expect(rows.map((row) => [row.malId, row.status])).toEqual([
			[1, "completed"],
			[2, "dropped"],
		]);
	});

	it("見つからないユーザーはユーザー名のエラーにする", async () => {
		const fetchFn = vi
			.fn()
			.mockResolvedValue(respond({ data: null, errors: [{ message: "User not found", status: 404 }] }, 404));
		await expect(fetchAnilistRows("nobody", fetchFn)).rejects.toMatchObject({
			kind: "username",
			message: "AniList にそのユーザー名が見つかりませんでした",
		});
	});

	it("回数制限は待つように伝える", async () => {
		const fetchFn = vi
			.fn()
			.mockResolvedValue(respond({ errors: [{ message: "Too Many Requests.", status: 429 }] }, 429));
		await expect(fetchAnilistRows("tester", fetchFn)).rejects.toMatchObject({ kind: "other" });
	});

	it("名前の形が違えば問い合わせない", async () => {
		const fetchFn = vi.fn();
		await expect(fetchAnilistRows("名前", fetchFn)).rejects.toBeInstanceOf(AnilistImportError);
		expect(fetchFn).not.toHaveBeenCalled();
	});

	it("通信できなければその旨を伝える", async () => {
		const fetchFn = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
		await expect(fetchAnilistRows("tester", fetchFn)).rejects.toMatchObject({
			kind: "other",
			message: "AniList に接続できませんでした。もう一度お試しください",
		});
	});
});
