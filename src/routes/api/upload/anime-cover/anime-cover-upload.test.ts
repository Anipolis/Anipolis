import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	previous: { cover_url: null, cover_source_url: null } as {
		cover_url: string | null;
		cover_source_url: string | null;
	} | null,
	previousError: null as { message: string } | null,
	updateError: null as { message: string } | null,
	removeError: null as { message: string } | null,
	removeThrows: false,
	manualSaved: true,
	isAdmin: true,
	uploads: [] as { path: string; options: Record<string, unknown> }[],
	removed: [] as string[][],
	updates: [] as unknown[],
}));

vi.mock("$app/env/private", () => ({ SUPABASE_SECRET_KEY: "secret", SUPABASE_SERVICE_ROLE_KEY: undefined }));
vi.mock("$app/env/public", () => ({ PUBLIC_SUPABASE_URL: "https://example.supabase.co" }));
vi.mock("#lib/server/queries.ts", () => ({ isAdminUser: vi.fn(async () => state.isAdmin) }));
vi.mock("#lib/server/anime-admin.ts", () => ({ upsertManualSourceRecord: vi.fn(async () => state.manualSaved) }));
vi.mock("@supabase/supabase-js", () => ({
	createClient: () => ({
		from: () => ({
			select: () => ({
				eq: () => ({
					maybeSingle: async () => ({ data: state.previous, error: state.previousError }),
				}),
			}),
			update: (values: { cover_url: string }) => {
				state.updates.push(values);
				return {
					eq: () => ({
						select: () => ({
							single: async () =>
								state.updateError
									? { data: null, error: state.updateError }
									: { data: { id: 1158, mal_id: 52991, cover_url: values.cover_url }, error: null },
						}),
					}),
				};
			},
		}),
		storage: {
			from: () => ({
				remove: async (paths: string[]) => {
					state.removed.push(paths);
					if (state.removeThrows) throw new Error("network");
					return { data: [], error: state.removeError };
				},
			}),
		},
	}),
}));

import { POST } from "./+server";

const BASE = "https://example.supabase.co/storage/v1/object/public/anime-covers/";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 1, 2, 3, 4]);

async function sha12(bytes: Uint8Array<ArrayBuffer>) {
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return [...new Uint8Array(digest)]
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("")
		.slice(0, 12);
}

function makeEvent() {
	const form = new FormData();
	form.set("file", new File([PNG], "cover.png", { type: "image/png" }));
	form.set("anime_id", "1158");
	const request = new Request("http://localhost/api/upload/anime-cover", { method: "POST", body: form });
	const supabase = {
		storage: {
			from: () => ({
				upload: async (path: string, _body: unknown, options: Record<string, unknown>) => {
					state.uploads.push({ path, options });
					return { data: { path }, error: null };
				},
				getPublicUrl: (path: string) => ({ data: { publicUrl: `${BASE}${path}` } }),
			}),
		},
	};
	const event = {
		request,
		locals: { supabase, safeGetSession: async () => ({ user: { id: "admin" } }) },
	};
	return event as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
	state.previous = { cover_url: null, cover_source_url: null };
	state.previousError = null;
	state.updateError = null;
	state.removeError = null;
	state.removeThrows = false;
	state.manualSaved = true;
	state.isAdmin = true;
	state.uploads = [];
	state.removed = [];
	state.updates = [];
});

describe("管理画面のカバーのアップロード", () => {
	it("内容ハッシュ入りの名前で、長期キャッシュを付けて保存する", async () => {
		const name = `1158-${await sha12(PNG)}.png`;
		const response = await POST(makeEvent());
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ url: `${BASE}${name}`, visible: true });
		expect(state.uploads).toEqual([
			{ path: name, options: { contentType: "image/png", upsert: true, cacheControl: "31536000" } },
		]);
		expect(state.updates).toEqual([{ cover_url: `${BASE}${name}` }]);
		expect(state.removed).toEqual([]);
	});

	it("差し替えたら、その作品の古いカバーとサムネイルを消す", async () => {
		// © が無く cover_url が隠れていても、画像の実体（cover_source_url）から辿る
		state.previous = { cover_url: null, cover_source_url: `${BASE}1158.webp` };
		const response = await POST(makeEvent());
		expect(response.status).toBe(200);
		expect(state.removed).toEqual([["1158.webp", "thumbs/160/1158.avif"]]);
	});

	it("取り込みスクリプトのカバーや他の作品のファイルは消さない", async () => {
		state.previous = { cover_url: `${BASE}mal-52991-0123456789ab.avif`, cover_source_url: null };
		await POST(makeEvent());
		state.previous = { cover_url: `${BASE}11580.png`, cover_source_url: `${BASE}11580.png` };
		await POST(makeEvent());
		expect(state.removed).toEqual([]);
	});

	it("同じ画像を上げ直しても、今のカバーは消さない", async () => {
		state.previous = { cover_url: `${BASE}1158-${await sha12(PNG)}.png`, cover_source_url: null };
		const response = await POST(makeEvent());
		expect(response.status).toBe(200);
		expect(state.removed).toEqual([]);
	});

	it("古いファイルを消せなくてもアップロードは成功にする", async () => {
		state.previous = { cover_url: `${BASE}1158.jpg`, cover_source_url: `${BASE}1158.jpg` };
		state.removeError = { message: "storage" };
		const failed = await POST(makeEvent());
		expect(failed.status).toBe(200);
		state.removeThrows = true;
		const thrown = await POST(makeEvent());
		expect(thrown.status).toBe(200);
	});

	it("DB を更新できなければ新しいファイルだけ消し、古いカバーは残す", async () => {
		const name = `1158-${await sha12(PNG)}.png`;
		state.previous = { cover_url: `${BASE}1158.jpg`, cover_source_url: `${BASE}1158.jpg` };
		state.updateError = { message: "db" };
		await expect(POST(makeEvent())).rejects.toMatchObject({ status: 500 });
		expect(state.removed).toEqual([[name]]);
	});

	it("DB を更新できず、上げ直した画像が今のカバーと同じなら何も消さない", async () => {
		state.previous = { cover_url: `${BASE}1158-${await sha12(PNG)}.png`, cover_source_url: null };
		state.updateError = { message: "db" };
		await expect(POST(makeEvent())).rejects.toMatchObject({ status: 500 });
		expect(state.removed).toEqual([]);
	});

	it("保護レコードを保存できなければ古いカバーを残す", async () => {
		state.previous = { cover_url: `${BASE}1158.jpg`, cover_source_url: `${BASE}1158.jpg` };
		state.manualSaved = false;
		await expect(POST(makeEvent())).rejects.toMatchObject({ status: 500 });
		expect(state.removed).toEqual([]);
	});

	it("管理者でなければ 403 で、何も保存しない", async () => {
		state.isAdmin = false;
		await expect(POST(makeEvent())).rejects.toMatchObject({ status: 403 });
		expect(state.uploads).toEqual([]);
	});
});
