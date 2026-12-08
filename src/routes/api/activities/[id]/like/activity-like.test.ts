import { describe, expect, it, vi } from "vitest";

vi.mock("#lib/server/actions.ts", () => ({ requireAccountCanWrite: vi.fn() }));

import { DELETE, POST } from "./+server";

const USER = "11111111-1111-4111-8111-111111111111";
const ACTIVITY = "22222222-2222-4222-8222-222222222222";

type Options = {
	user?: { id: string } | null;
	id?: string;
	insertError?: { code: string } | null;
	/** 数を返す関数の結果。null は「見えない記録なので行が返らない」 */
	count?: number | null;
	countError?: { code: string } | null;
};

function makeEvent(options: Options = {}) {
	const calls: { op: string; args: unknown[] }[] = [];
	// await できる（Promise そのもの）うえに .eq() をつなげられる問い合わせ
	const chain = (result: unknown) => {
		const query: Promise<unknown> & { eq: (...args: unknown[]) => typeof query } = Object.assign(
			Promise.resolve(result),
			{
				eq: (...args: unknown[]) => {
					calls.push({ op: "eq", args });
					return query;
				},
			},
		);
		return query;
	};
	const supabase = {
		from: () => ({
			insert: async (row: unknown) => {
				calls.push({ op: "insert", args: [row] });
				return { error: options.insertError ?? null };
			},
			delete: () => {
				calls.push({ op: "delete", args: [] });
				return chain({ error: null });
			},
		}),
		// いいねの数は、行を数えずに関数で取る（行は付けた本人と記録の持ち主にしか読めない）
		rpc: async (name: string, args: unknown) => {
			calls.push({ op: "rpc", args: [name, args] });
			if (options.countError) return { data: null, error: options.countError };
			const count = options.count === undefined ? 1 : options.count;
			return { data: count === null ? [] : [{ activity_id: ACTIVITY, like_count: count }], error: null };
		},
	};
	const event = {
		params: { id: options.id ?? ACTIVITY },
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

describe("アクティビティのいいね", () => {
	it("付けると、自分のいいねを足して保存後の数を返す", async () => {
		const { event, calls } = makeEvent({ count: 3 });
		const response = await POST(event);
		expect(await response.json()).toEqual({ liked: true, likeCount: 3 });
		expect(calls[0]).toEqual({ op: "insert", args: [{ activity_id: ACTIVITY, user_id: USER }] });
		expect(calls.at(-1)).toEqual({ op: "rpc", args: ["get_activity_like_counts", { p_activity_ids: [ACTIVITY] }] });
	});

	it("数が取れなかったら、0 ではなく null を返す（画面は今の数のままにする）", async () => {
		const failed = makeEvent({ countError: { code: "57014" } });
		expect(await (await POST(failed.event)).json()).toEqual({ liked: true, likeCount: null });
		const hidden = makeEvent({ count: null });
		expect(await (await DELETE(hidden.event)).json()).toEqual({ liked: false, likeCount: null });
	});

	it("もう付いていれば、付いている状態を返す", async () => {
		const { event } = makeEvent({ insertError: { code: "23505" } });
		expect(await (await POST(event)).json()).toMatchObject({ liked: true });
	});

	it("見えない記録（RLS で断られた）には 404", async () => {
		const { event } = makeEvent({ insertError: { code: "42501" } });
		expect(await statusOf(POST(event))).toBe(404);
	});

	it("外すと、自分のいいねだけを消す", async () => {
		const { event, calls } = makeEvent({ count: 0 });
		expect(await (await DELETE(event)).json()).toEqual({ liked: false, likeCount: 0 });
		expect(calls.slice(0, 3)).toEqual([
			{ op: "delete", args: [] },
			{ op: "eq", args: ["activity_id", ACTIVITY] },
			{ op: "eq", args: ["user_id", USER] },
		]);
	});

	it.each([
		["ID の形でない", { id: "nope" }, 404],
		["ログインしていない", { user: null }, 401],
	] as const)("%s", async (_label, options, status) => {
		const { event, calls } = makeEvent(options);
		expect(await statusOf(POST(event))).toBe(status);
		expect(calls).toEqual([]);
	});
});
