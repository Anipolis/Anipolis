import { describe, expect, it, vi } from "vitest";

vi.mock("#lib/server/actions.ts", () => ({ requireAccountCanWrite: vi.fn() }));

import { DELETE, POST } from "./+server";

const USER = "11111111-1111-4111-8111-111111111111";
const COLLECTION = "22222222-2222-4222-8222-222222222222";

type Options = {
	user?: { id: string } | null;
	id?: string;
	insertError?: { code: string };
	count?: number | null;
	countError?: { code: string };
};

function makeEvent(options: Options = {}) {
	const calls: unknown[] = [];
	const supabase = {
		from: (table: string) => ({
			insert: async (row: unknown) => {
				calls.push({ insert: table, row });
				return { error: options.insertError ?? null };
			},
			delete: () => ({
				eq: (...first: unknown[]) => ({
					eq: async (...second: unknown[]) => {
						calls.push({ delete: table, where: [first, second] });
						return { error: null };
					},
				}),
			}),
		}),
		rpc: async () => ({
			data: options.countError ? null : options.count === undefined ? 1 : options.count,
			error: options.countError ?? null,
		}),
	};
	const event = {
		params: { id: options.id ?? COLLECTION },
		locals: {
			supabase,
			safeGetSession: async () => ({ user: options.user === undefined ? { id: USER } : options.user }),
		},
	};
	return { event: event as unknown as Parameters<typeof POST>[0], calls };
}

async function statusOf(promise: Response | Promise<Response>) {
	try {
		return (await promise).status;
	} catch (thrown) {
		return (thrown as { status: number }).status;
	}
}

describe("コレクションのいいね", () => {
	it("付けると、自分の行を足して保存後の数を返す", async () => {
		const { event, calls } = makeEvent({ count: 3 });
		const response = await POST(event);
		expect(await response.json()).toEqual({ liked: true, likeCount: 3 });
		expect(calls).toEqual([{ insert: "collection_likes", row: { collection_id: COLLECTION, user_id: USER } }]);
	});

	it("外すのは自分の行だけ", async () => {
		const { event, calls } = makeEvent({ count: 0 });
		const response = await DELETE(event);
		expect(await response.json()).toEqual({ liked: false, likeCount: 0 });
		expect(calls).toEqual([
			{
				delete: "collection_likes",
				where: [
					["collection_id", COLLECTION],
					["user_id", USER],
				],
			},
		]);
	});

	it("もう付いているときは、付いている状態を返す", async () => {
		const { event } = makeEvent({ insertError: { code: "23505" } });
		expect(await (await POST(event)).json()).toEqual({ liked: true, likeCount: 1 });
	});

	it("見えないもの・自分のもの・消えたものは「見つからない」にする", async () => {
		for (const code of ["42501", "23503"]) {
			expect(await statusOf(POST(makeEvent({ insertError: { code } }).event))).toBe(404);
		}
		expect(await statusOf(POST(makeEvent({ id: "x" }).event))).toBe(404);
	});

	it("数を読めなかったときは 0 と見せず null を返す", async () => {
		const { event } = makeEvent({ countError: { code: "57014" } });
		expect(await (await POST(event)).json()).toEqual({ liked: true, likeCount: null });
	});

	it("ログインしていなければ断る", async () => {
		expect(await statusOf(POST(makeEvent({ user: null }).event))).toBe(401);
	});
});
