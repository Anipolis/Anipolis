import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXCHANGE_DAILY_LIMIT } from "#lib/exchange-limit.ts";

const migration = readFileSync(
	new URL("../../../supabase/migrations/226_anime_exchange_shelf.sql", import.meta.url),
	"utf8",
);

function functionBody() {
	const start = migration.indexOf("CREATE OR REPLACE FUNCTION public.create_anime_exchange(");
	expect(start).toBeGreaterThanOrEqual(0);
	const end = migration.indexOf("$$ LANGUAGE plpgsql", start);
	expect(end).toBeGreaterThan(start);
	return migration.slice(start, end);
}

describe("anime exchange shelf migration (226)", () => {
	it("130 の検査（β参加・アカウントの状態）を、書き込みの前に残している", () => {
		const body = functionBody();
		const betaCheck = body.indexOf("IF NOT public.has_beta_write_access() THEN");
		const statusCheck = body.indexOf("IF NOT public.is_profile_active_for_writes(current_user_id) THEN");
		const firstWrite = body.indexOf("INSERT INTO public.anime_exchange_entries");
		expect(betaCheck).toBeGreaterThanOrEqual(0);
		expect(statusCheck).toBeGreaterThan(betaCheck);
		expect(firstWrite).toBeGreaterThan(statusCheck);
		expect(body).toContain("USING DETAIL = 'ANIME_EXCHANGE_FORBIDDEN'");
		expect(body).toContain("USING DETAIL = 'ANIME_EXCHANGE_ACCOUNT_RESTRICTED'");
		expect(body).toContain("USING DETAIL = 'ANIME_EXCHANGE_ANIME_NOT_FOUND'");
		expect(migration).toContain("$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;");
	});

	it("1日の回数の上限は画面の値と同じで、受け取りまで済んだ行だけを数える", () => {
		const body = functionBody();
		expect(body).toContain(`daily_limit CONSTANT integer := ${EXCHANGE_DAILY_LIMIT};`);
		const limitCheck = body.slice(body.indexOf("SELECT count(*)"), body.indexOf("ANIME_EXCHANGE_DAILY_LIMIT"));
		expect(limitCheck).toContain("entry.user_id = current_user_id");
		expect(limitCheck).toContain("entry.created_at >= today_start");
		expect(limitCheck).toContain("entry.received_entry_id IS NOT NULL");
		expect(body).toContain("AT TIME ZONE 'Asia/Tokyo'");
	});

	it("棚から受け取るのは他人の作品だけで、受け取れる作品がなければ自分の作品を置かずに断る", () => {
		const body = functionBody();
		const pick = body.slice(body.indexOf("INTO shelf_entry"), body.indexOf("FOR UPDATE OF entry"));
		expect(pick).toContain("entry.taken_at IS NULL");
		expect(pick).toContain("entry.status <> 'cancelled'");
		expect(pick).toContain("entry.user_id <> current_user_id");
		expect(pick).toContain("NOT anime.hidden_by_admin OR public.is_current_user_admin()");
		const emptyCheck = body.indexOf("USING DETAIL = 'ANIME_EXCHANGE_SHELF_EMPTY'");
		const firstWrite = body.indexOf("INSERT INTO public.anime_exchange_entries");
		expect(emptyCheck).toBeGreaterThan(0);
		expect(firstWrite).toBeGreaterThan(emptyCheck);
	});

	it("自分の行は受け取り済みで棚に置き、受け取った行は棚から下ろす（持ち主が受け取った作品は書き換えない）", () => {
		const body = functionBody();
		expect(body).toContain("'matched', shelf_entry.id, now())");
		const takeStart = body.indexOf("UPDATE public.anime_exchange_entries AS target");
		const take = body.slice(takeStart, body.indexOf("WHERE target.id = shelf_entry.id", takeStart));
		expect(take).toContain("taken_at = now()");
		expect(take).not.toContain("received_entry_id");
	});

	it("届いたときの通知は出さず、待機の取り消しは消す", () => {
		expect(functionBody()).not.toContain("INSERT INTO public.notifications");
		expect(migration).toContain("DROP FUNCTION IF EXISTS public.cancel_anime_exchange();");
	});

	it("実行できる役割は 130 のまま", () => {
		expect(migration).toContain(
			"REVOKE ALL ON FUNCTION public.create_anime_exchange(bigint, text, text[]) FROM PUBLIC, anon;",
		);
		expect(migration).toContain(
			"GRANT EXECUTE ON FUNCTION public.create_anime_exchange(bigint, text, text[]) TO authenticated, service_role;",
		);
	});
});
