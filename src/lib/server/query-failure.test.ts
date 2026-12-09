import type { SupabaseClient } from "@supabase/supabase-js";
import { isHttpError } from "@sveltejs/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "#lib/supabase/database.types.ts";
import {
	getActiveAnimeMuteIds,
	getEvent,
	getMutedWords,
	getNotificationPage,
	getOwnAnimeList,
	getUserAnimeList,
	isBlockedByMe,
	isMutedByMe,
} from "./queries";
import { failQuery, logWriteFailure, QUERY_FAILED_MESSAGE } from "./query-failure";

type Result = { data: unknown; error: { code?: string; message: string } | null };

const CHAIN = ["select", "eq", "in", "or", "order", "limit", "range", "is", "not", "maybeSingle", "single"] as const;

function chain(result: Result) {
	const promise = Promise.resolve(result) as Promise<Result> & Record<string, () => unknown>;
	for (const method of CHAIN) promise[method] = () => promise;
	return promise;
}

function fakeSupabase(result: Result) {
	return {
		from: vi.fn(() => chain(result)),
		rpc: vi.fn(async () => ({ data: [], error: null })),
	} as unknown as SupabaseClient<Database>;
}

const DB_ERROR = { code: "57014", message: "canceling statement due to statement timeout" };

/** 503（QUERY_FAILED_MESSAGE）で失敗することを確かめる */
async function expectQueryFailed(promise: Promise<unknown>) {
	const thrown = await promise.then(
		() => null,
		(reason: unknown) => reason,
	);
	expect(isHttpError(thrown)).toBe(true);
	expect(thrown).toMatchObject({ status: 503, body: { message: QUERY_FAILED_MESSAGE } });
}

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
	log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
	log.mockRestore();
});

describe("failQuery（#262）", () => {
	it("処理の名前とエラーのコード・メッセージだけを1行の JSON で残し、503 を投げる", () => {
		expect(() => failQuery("getSomething", { ...DB_ERROR, details: "secret row values" })).toThrow();
		expect(log).toHaveBeenCalledWith(
			"[query_failed]",
			JSON.stringify({ context: "getSomething", code: DB_ERROR.code, message: DB_ERROR.message }),
		);
		expect(JSON.stringify(log.mock.calls)).not.toContain("secret row values");
	});
});

describe("主要な中身の取得の失敗を、空・見つからないと区別する（#262）", () => {
	it("通知: 失敗は 503、0 件は空の配列", async () => {
		await expectQueryFailed(getNotificationPage(fakeSupabase({ data: null, error: DB_ERROR }), "me"));
		expect(await getNotificationPage(fakeSupabase({ data: [], error: null }), "me")).toEqual({
			notifications: [],
			nextCursor: null,
		});
	});

	it("イベント: 失敗は 503、見つからなければ null（404 にするのは呼び出し側）", async () => {
		await expectQueryFailed(getEvent(fakeSupabase({ data: null, error: DB_ERROR }), "event-1"));
		expect(await getEvent(fakeSupabase({ data: null, error: null }), "event-1")).toBeNull();
	});

	it("マイリスト: 失敗は 503、0 件は空の配列", async () => {
		await expectQueryFailed(getUserAnimeList(fakeSupabase({ data: null, error: DB_ERROR }), "me"));
		expect(await getUserAnimeList(fakeSupabase({ data: [], error: null }), "me")).toEqual([]);
		await expectQueryFailed(getOwnAnimeList(fakeSupabase({ data: null, error: DB_ERROR }), "me"));
	});
});

describe("ブロック・ミュートの取得の失敗を、「していない」と区別する", () => {
	it("相手をブロック・ミュートしているか: 失敗は 503、行が無ければ false、あれば true", async () => {
		await expectQueryFailed(isBlockedByMe(fakeSupabase({ data: null, error: DB_ERROR }), "me", "other"));
		await expectQueryFailed(isMutedByMe(fakeSupabase({ data: null, error: DB_ERROR }), "me", "other"));
		expect(await isBlockedByMe(fakeSupabase({ data: null, error: null }), "me", "other")).toBe(false);
		expect(await isBlockedByMe(fakeSupabase({ data: { blocked_id: "other" }, error: null }), "me", "other")).toBe(
			true,
		);
		expect(await isMutedByMe(fakeSupabase({ data: { muted_id: "other" }, error: null }), "me", "other")).toBe(true);
	});

	it("ミュートした言葉・作品: 失敗してもページは出すが、ログに残す", async () => {
		expect(await getMutedWords(fakeSupabase({ data: null, error: DB_ERROR }), "me")).toEqual([]);
		expect(log).toHaveBeenCalledWith(
			"[query_failed]",
			JSON.stringify({ context: "getMutedWords", code: DB_ERROR.code, message: DB_ERROR.message }),
		);
		expect((await getActiveAnimeMuteIds(fakeSupabase({ data: null, error: DB_ERROR }), "me")).size).toBe(0);
		expect(log).toHaveBeenCalledWith(
			"[query_failed]",
			JSON.stringify({ context: "getActiveAnimeMuteIds", code: DB_ERROR.code, message: DB_ERROR.message }),
		);
	});
});

describe("logWriteFailure", () => {
	it("失敗したときだけ、処理の名前とコード・メッセージを1行の JSON で残す", () => {
		logWriteFailure("audit log", { error: null });
		expect(log).not.toHaveBeenCalled();
		logWriteFailure("audit log", { error: { code: "42501", message: "denied", details: "secret row values" } });
		expect(log).toHaveBeenCalledWith(
			"[write_failed]",
			JSON.stringify({ context: "audit log", code: "42501", message: "denied" }),
		);
		expect(JSON.stringify(log.mock.calls)).not.toContain("secret row values");
	});
});
