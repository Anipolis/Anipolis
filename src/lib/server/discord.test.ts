import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "#lib/supabase/database.types.ts";

const updateUserById = vi.fn();
vi.mock("$app/env/private", () => ({ DISCORD_BOT_TOKEN: "t", DISCORD_GUILD_ID: "g" }));
vi.mock("$app/env/public", () => ({ PUBLIC_CLOSED_BETA: "true" }));
vi.mock("#lib/server/supabase-admin.ts", () => ({
	createServiceRoleClient: () => ({ auth: { admin: { updateUserById } } }),
}));

const { grantBetaAccess } = await import("./discord.ts");

function userClient(refreshResult: { error: { message: string } | null } = { error: null }) {
	const refreshSession = vi.fn(async () => refreshResult);
	return { client: { auth: { refreshSession } } as unknown as SupabaseClient<Database>, refreshSession };
}

describe("grantBetaAccess", () => {
	beforeEach(() => {
		updateUserById.mockReset();
		vi.spyOn(console, "error").mockImplementation(() => {});
	});

	it("参加の印を付けたら、その人のログインを取り直す（古い JWT のままだと登録直後に書き込めない）", async () => {
		updateUserById.mockResolvedValue({ error: null });
		const { client, refreshSession } = userClient();
		expect(await grantBetaAccess(client, "u1")).toEqual({ error: null });
		expect(updateUserById).toHaveBeenCalledWith("u1", { app_metadata: { beta_member: true } });
		expect(refreshSession).toHaveBeenCalledTimes(1);
		// 印を付けてから取り直す（先に取り直すと、新しい JWT にも印が載らない）
		expect(updateUserById.mock.invocationCallOrder[0]).toBeLessThan(
			refreshSession.mock.invocationCallOrder[0] ?? 0,
		);
	});

	it("印を付けられなかったら、取り直さずに失敗を返す", async () => {
		updateUserById.mockResolvedValue({ error: { message: "boom" } });
		const { client, refreshSession } = userClient();
		expect(await grantBetaAccess(client, "u1")).toEqual({ error: "boom" });
		expect(refreshSession).not.toHaveBeenCalled();
	});

	it("取り直しに失敗しても、参加は成立させる（DB は auth.users も見る）", async () => {
		updateUserById.mockResolvedValue({ error: null });
		const { client } = userClient({ error: { message: "network" } });
		expect(await grantBetaAccess(client, "u1")).toEqual({ error: null });
	});
});
