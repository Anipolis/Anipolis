import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("$app/env/public", () => ({ PUBLIC_SUPABASE_URL: "https://project.supabase.co" }));
const sign = vi.fn(
	async (urls: string[]) =>
		new Map(
			urls.map((url) => [
				url,
				`https://project.supabase.co/storage/v1/object/sign/post-images/${url.split("/").pop()}`,
			]),
		),
);
vi.mock("#lib/server/post-image-signing.ts", () => ({ signPostImageUrls: (urls: string[]) => sign(urls) }));

import { GET } from "./+server";

const OWNER = "11111111-1111-4111-8111-111111111111";
const PATH = `${OWNER}/1760000000000-0b7c6a8e-5d4f-4a3b-9c2d-1e0f9a8b7c6d.png`;

function call(
	path: string,
	options: { viewer?: string | null; visiblePosts?: number; lookupError?: { message: string } } = {},
) {
	const headers: Record<string, string> = {};
	const limit = vi.fn(async () =>
		options.lookupError
			? { data: null, error: options.lookupError }
			: { data: Array(options.visiblePosts ?? 0).fill({ id: "p" }), error: null },
	);
	const eq = vi.fn(() => ({ contains: () => ({ limit }) }));
	const event = {
		params: { path },
		setHeaders: (h: Record<string, string>) => Object.assign(headers, h),
		locals: {
			supabase: { from: () => ({ select: () => ({ eq }) }) },
			safeGetSession: async () => ({ user: options.viewer ? { id: options.viewer } : null, session: null }),
		},
	};
	return { result: GET(event as unknown as Parameters<typeof GET>[0]), headers, limit, eq };
}

beforeEach(() => {
	sign.mockClear();
});

describe("GET /api/media/post-images/…（#316）", () => {
	it("閲覧できる投稿の画像なら、期限付き URL へ転送する（未ログインの OGP 取得を含む）", async () => {
		const { result, headers } = call(PATH, { visiblePosts: 1 });
		await expect(result).rejects.toMatchObject({
			status: 302,
			location: expect.stringContaining("https://project.supabase.co/storage/v1/object/sign/post-images/"),
		});
		expect(headers["cache-control"]).toBe("private, max-age=300");
	});

	it("画像の持ち主自身の投稿だけを探す（他人の画像を参照する投稿を経由させない）", async () => {
		const { result, eq } = call(PATH, { viewer: "22222222-2222-4222-8222-222222222222", visiblePosts: 1 });
		await expect(result).rejects.toMatchObject({ status: 302 });
		expect(eq).toHaveBeenCalledWith("user_id", OWNER);
	});

	it("閲覧できる投稿に使われていない画像（鍵・非表示・BAN・ブロック・削除）は 404", async () => {
		const { result } = call(PATH, { viewer: "22222222-2222-4222-8222-222222222222", visiblePosts: 0 });
		await expect(result).rejects.toMatchObject({ status: 404 });
		expect(sign).not.toHaveBeenCalled();
	});

	it("本人の画像は投稿前（投稿欄のプレビュー）でも見られる", async () => {
		const { result, limit } = call(PATH, { viewer: OWNER, visiblePosts: 0 });
		await expect(result).rejects.toMatchObject({ status: 302 });
		expect(limit).not.toHaveBeenCalled();
	});

	it("想定外のパス（.. やサブフォルダ）は 404", async () => {
		for (const path of [`${OWNER}/../x.png`, `${OWNER}/a/b.png`, "x.png"]) {
			await expect(call(path, { visiblePosts: 1 }).result).rejects.toMatchObject({ status: 404 });
		}
	});

	it("投稿の照会に失敗したら 500 にし、期限付き URL を発行しない（失敗を閲覧できる扱いにしない）", async () => {
		const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
		const { result } = call(PATH, {
			viewer: "22222222-2222-4222-8222-222222222222",
			lookupError: { message: "timeout" },
		});
		await expect(result).rejects.toMatchObject({ status: 500 });
		expect(sign).not.toHaveBeenCalled();
		errorLog.mockRestore();
	});

	it("期限付き URL を発行できず固定リンクが返ったら、自分自身へ転送せずに 503", async () => {
		sign.mockImplementationOnce(
			async (urls: string[]) => new Map(urls.map((url) => [url, `/api/media/post-images/${PATH}`])),
		);
		const { result } = call(PATH, { visiblePosts: 1 });
		await expect(result).rejects.toMatchObject({ status: 503 });
	});
});
