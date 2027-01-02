import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("$app/env", () => ({ browser: true }));

import { clearAnimeListCache } from "#lib/anime-list-cache.ts";
import { load } from "./+page.ts";

type LoadEvent = Parameters<typeof load>[0];

function respond(body: unknown, status = 200) {
	return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

function event(search: string, userId: string | null, fetcher: ReturnType<typeof vi.fn>): LoadEvent {
	return {
		url: new URL(`https://anipolis.test/anime${search}`),
		fetch: fetcher,
		parent: async () => ({ user: userId ? { id: userId } : null }),
	} as unknown as LoadEvent;
}

beforeEach(() => {
	clearAnimeListCache();
});

describe("作品一覧の load", () => {
	it("同じクエリに戻ったときは取り直さない", async () => {
		const fetcher = respond({ userId: "user-a", animes: [], total: 0 });

		const first = await load(event("?tab=trending", "user-a", fetcher));
		const second = await load(event("?tab=trending", "user-a", fetcher));

		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(fetcher).toHaveBeenCalledWith("/api/anime/list?tab=trending");
		expect(second).toBe(first);
	});

	it("別のクエリ・別のユーザーなら取り直す", async () => {
		const fetcher = respond({ userId: "user-a", animes: [], total: 0 });
		await load(event("?tab=trending", "user-a", fetcher));

		await load(event("?tab=trending&page=2", "user-a", fetcher));
		await load(event("?tab=trending", "user-b", respond({ userId: "user-b", animes: [], total: 0 })));

		expect(fetcher).toHaveBeenCalledTimes(2);
	});

	it("読めなかったらエラーページにし、覚えない", async () => {
		await expect(load(event("", "user-a", respond({ message: "x" }, 503)))).rejects.toMatchObject({ status: 500 });

		const fetcher = respond({ userId: "user-a", animes: [], total: 0 });
		await load(event("", "user-a", fetcher));
		expect(fetcher).toHaveBeenCalledTimes(1);
	});

	it("二段階認証のコード待ちなら、コード入力の画面へ回す", async () => {
		const fetcher = respond({ code: "mfa_required", message: "x" }, 403);

		await expect(load(event("?tab=trending", "user-a", fetcher))).rejects.toMatchObject({
			status: 303,
			location: `/auth/mfa?next=${encodeURIComponent("/anime?tab=trending")}`,
		});
	});

	it("取得中に捨てられた結果は表示には使うが、覚えない", async () => {
		let resolveResponse: (response: Response) => void = () => {};
		const fetcher = vi.fn(
			() =>
				new Promise<Response>((resolve) => {
					resolveResponse = resolve;
				}),
		);
		const pending = load(event("", "user-a", fetcher));
		await vi.waitFor(() => expect(fetcher).toHaveBeenCalled());

		clearAnimeListCache();
		resolveResponse(new Response(JSON.stringify({ userId: "user-a", animes: [], total: 0 })));
		expect(await pending).toMatchObject({ userId: "user-a" });

		const next = respond({ userId: "user-a", animes: [], total: 0 });
		await load(event("", "user-a", next));
		expect(next).toHaveBeenCalledTimes(1);
	});

	it("切り替え前のアカウントの結果が届いても、今のアカウントの分としては覚えない", async () => {
		// 画面は user-b に切り替わったが、届いたのは user-a の Cookie で読んだ結果
		await load(event("", "user-b", respond({ userId: "user-a", animes: [], total: 0 })));

		const fetcher = respond({ userId: "user-b", animes: [], total: 0 });
		await load(event("", "user-b", fetcher));
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
});
