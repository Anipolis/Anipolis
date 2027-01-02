import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { getCollectionLikeState } from "#lib/server/queries.ts";
import type { Database } from "#lib/supabase/database.types.ts";

afterEach(() => vi.restoreAllMocks());

const failure = { data: null, error: { message: "timeout", code: "57014" } };

function client(count: unknown, mine: unknown) {
	const query = { select: () => query, eq: () => query, maybeSingle: async () => mine };
	return { rpc: async () => count, from: () => query } as unknown as SupabaseClient<Database>;
}

it("付けているか読めなかったときは、付けていないと見せない", async () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	expect(await getCollectionLikeState(client({ data: 2, error: null }, failure), "c", "u")).toEqual({
		count: 2,
		liked: null,
	});
	expect(await getCollectionLikeState(client(failure, { data: null, error: null }), "c", "u")).toEqual({
		count: null,
		liked: false,
	});
});
