import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function readMigration(name: string) {
	return readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), "utf8").replaceAll(
		"\r\n",
		"\n",
	);
}

const migration = readMigration("227_anime_exchange_received_reader.sql");
const previous = readMigration("226_anime_exchange_shelf.sql");

function block(source: string, startMarker: string, endMarker: string) {
	const start = source.indexOf(startMarker);
	expect(start).toBeGreaterThanOrEqual(0);
	const end = source.indexOf(endMarker, start);
	expect(end).toBeGreaterThan(start);
	return source.slice(start, end + endMarker.length);
}

const reader = block(
	migration,
	"CREATE OR REPLACE FUNCTION public.get_received_anime_exchange_entries(p_entry_ids uuid[])",
	"$$;",
);

describe("anime exchange received reader migration (227)", () => {
	it("届いた行は、作品・メッセージ・主観タグだけを返し、流した人の ID を返さない", () => {
		const returns = block(reader, "RETURNS TABLE (", ")");
		expect(returns.replace(/\s+/g, " ")).toBe(
			"RETURNS TABLE ( entry_id uuid, anime_id bigint, comment text, subjective_tags text[] )",
		);
		const selected = reader.slice(
			reader.indexOf("SELECT received.id"),
			reader.indexOf("FROM public.anime_exchange_entries received"),
		);
		expect(selected).toContain("received.anime_id");
		expect(selected.replaceAll("public.is_profile_banned(received.user_id)", "")).not.toContain("user_id");
	});

	it("返すのは、呼んだ人の行が受け取った行だけ", () => {
		expect(reader).toContain("received.id = ANY (p_entry_ids)");
		const ownCheck = reader.slice(reader.indexOf("AND EXISTS ("));
		expect(ownCheck).toContain("own.user_id = auth.uid()");
		expect(ownCheck).toContain("own.received_entry_id = received.id");
		expect(reader).toContain("SECURITY DEFINER");
		expect(reader).toContain("SET search_path = public");
		expect(migration).toContain(
			"REVOKE ALL ON FUNCTION public.get_received_anime_exchange_entries(uuid[]) FROM PUBLIC, anon;",
		);
		expect(migration).toContain(
			"GRANT EXECUTE ON FUNCTION public.get_received_anime_exchange_entries(uuid[]) TO authenticated, service_role;",
		);
	});

	it("流した人が BAN されているときは、メッセージと主観タグを返さない", () => {
		expect(reader).toContain(
			"CASE WHEN public.is_profile_banned(received.user_id) THEN NULL ELSE received.comment END",
		);
		expect(reader.replace(/\s+/g, " ")).toContain(
			"CASE WHEN public.is_profile_banned(received.user_id) THEN ARRAY[]::text[] ELSE received.subjective_tags END",
		);
	});

	it("create_anime_exchange は、BAN の条件を足したほかは 226 と同じ", () => {
		const start = "CREATE OR REPLACE FUNCTION public.create_anime_exchange(";
		const end =
			"GRANT EXECUTE ON FUNCTION public.create_anime_exchange(bigint, text, text[]) TO authenticated, service_role;";
		const current = block(migration, start, end);
		const added = [
			"       -- BAN されたアカウントの作品は届けない（投稿などと同じ扱い。BAN が解ければまた届く）\n",
			"       AND NOT public.is_profile_banned(entry.user_id)\n",
		];
		for (const line of added) expect(current).toContain(line);
		// 棚から選ぶ SELECT の中（FOR UPDATE より前）に入っている
		const pick = current.slice(current.indexOf("INTO shelf_entry"), current.indexOf("FOR UPDATE OF entry"));
		expect(pick).toContain("AND NOT public.is_profile_banned(entry.user_id)");
		expect(added.reduce((text, line) => text.replace(line, ""), current)).toBe(block(previous, start, end));
	});
});
