import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXCHANGE_SUBJECTIVE_TAG_OPTIONS } from "#lib/exchange-tags.ts";

function readMigration(name: string) {
	return readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), "utf8").replaceAll(
		"\r\n",
		"\n",
	);
}

/** コメントを除いた SQL の文 */
function statements(sql: string) {
	return sql
		.split("\n")
		.filter((line) => !line.trimStart().startsWith("--"))
		.join("\n")
		.split(";")
		.map((statement) => statement.replace(/\s+/g, " ").trim())
		.filter(Boolean);
}

function block(source: string, startMarker: string, endMarker: string) {
	const start = source.indexOf(startMarker);
	expect(start).toBeGreaterThanOrEqual(0);
	const end = source.indexOf(endMarker, start);
	expect(end).toBeGreaterThan(start);
	return source.slice(start, end + endMarker.length);
}

const shape = readMigration("232_anime_exchange_guest_shape.sql");
const validate = readMigration("233_validate_anime_exchange_guest_shape.sql");
const guest = readMigration("234_anime_exchange_guest.sql");
const previous = readMigration("231_anime_exchange_random_stock.sql");

const createStart = "CREATE OR REPLACE FUNCTION public.create_anime_exchange(";
const createEnd =
	"GRANT EXECUTE ON FUNCTION public.create_anime_exchange(bigint, text, text[]) TO authenticated, service_role;";
const guestFn = block(guest, "CREATE OR REPLACE FUNCTION public.create_guest_anime_bottle(", "$$;");

describe("持ち主なしの行の形（232・233）", () => {
	it("232 は NOT VALID の制約を足すだけ、233 は検証するだけ", () => {
		expect(statements(shape)).toEqual([
			"ALTER TABLE public.anime_exchange_entries ADD CONSTRAINT anime_exchange_entries_guest_shape CHECK (user_id IS NOT NULL OR (comment IS NULL AND NOT is_stock AND received_entry_id IS NULL)) NOT VALID",
		]);
		expect(statements(validate)).toEqual([
			"ALTER TABLE public.anime_exchange_entries VALIDATE CONSTRAINT anime_exchange_entries_guest_shape",
		]);
	});
});

describe("未ログインの人のボトル（234）", () => {
	it("呼べるのは service_role だけ", () => {
		expect(guest).toContain(
			"REVOKE ALL ON FUNCTION public.create_guest_anime_bottle(bigint, text[], bigint[]) FROM PUBLIC, anon, authenticated;",
		);
		expect(guest).toContain(
			"GRANT EXECUTE ON FUNCTION public.create_guest_anime_bottle(bigint, text[], bigint[]) TO service_role;",
		);
		expect(guest).not.toMatch(
			/GRANT EXECUTE ON FUNCTION public\.create_guest_anime_bottle[^;]*\b(anon|authenticated)\b/,
		);
		expect(guestFn).toContain("SECURITY DEFINER");
		expect(guestFn).toContain("SET search_path = public");
	});

	it("メッセージを受け取る引数が無く、持ち主なし・メッセージなしで置く", () => {
		const signature = guestFn.slice(0, guestFn.indexOf("RETURNS TABLE"));
		expect(signature).not.toContain("comment");
		expect(guestFn.replace(/\s+/g, " ")).toContain(
			"INSERT INTO public.anime_exchange_entries (user_id, anime_id, comment, subjective_tags, status) VALUES (NULL, p_anime_id, NULL, normalized_subjective_tags, 'waiting')",
		);
	});

	it("主観タグは3つまで・決まった語彙だけ（画面の一覧と同じ）", () => {
		expect(guestFn).toContain("IF cardinality(normalized_subjective_tags) > 3 THEN");
		const list = block(guestFn, "selected.tag = ANY (ARRAY[", "]::text[])");
		const tags = [...list.matchAll(/'([^']+)'/g)].map((match) => match[1]);
		expect(tags).toEqual([...EXCHANGE_SUBJECTIVE_TAG_OPTIONS]);
	});

	it("届けるのは運営の在庫だけで、在庫は書き換えない", () => {
		const pick = block(guestFn, "SELECT entry.*", "LIMIT 1;");
		expect(pick).toContain("WHERE entry.is_stock");
		expect(pick).toContain("AND NOT public.is_profile_banned(entry.user_id)");
		expect(pick).toContain("AND NOT anime.hidden_by_admin");
		expect(pick.replace(/\s+/g, " ")).toContain(
			"ORDER BY (entry.anime_id = p_anime_id OR entry.anime_id = ANY (exclude_ids)) ASC, random()",
		);
		expect(pick).not.toContain("FOR UPDATE");
		expect(guestFn).not.toMatch(/UPDATE public\.anime_exchange_entries/);
	});

	it("在庫が無ければ、流したボトルも置かない（断るのが INSERT より先）", () => {
		const reject = guestFn.indexOf("ANIME_EXCHANGE_SHELF_EMPTY");
		expect(reject).toBeGreaterThan(0);
		expect(reject).toBeLessThan(guestFn.indexOf("INSERT INTO public.anime_exchange_entries"));
	});

	it("棚に置ける未ログインの人のボトルは30本まで。消すのは、届く前の持ち主なしの行だけ", () => {
		expect(guestFn).toContain("guest_shelf_limit CONSTANT integer := 30;");
		const trim = block(guestFn, "DELETE FROM public.anime_exchange_entries old", ");");
		expect(trim).toContain("WHERE entry.user_id IS NULL");
		expect(trim).toContain("AND entry.taken_at IS NULL");
		expect(trim.replace(/\s+/g, " ")).toContain(
			"ORDER BY entry.created_at DESC, entry.id DESC OFFSET guest_shelf_limit",
		);
	});

	it("create_anime_exchange は 231 から、持ち主なしの行の扱いだけを変える", () => {
		const before = block(previous, createStart, createEnd);
		const after = block(guest, createStart, createEnd);
		const restored = after
			.replace(
				[
					"    -- 棚から1つ選ぶ。ログインした人のボトルを先に、未ログインの人のボトル（user_id が NULL）はそのあとに届ける。",
					"    -- それぞれの中では、いま渡す作品と同じ作品・前に受け取ったことのある作品は後回しにして、古い順。",
					"",
				].join("\n"),
				"    -- 棚から1つ選ぶ。いま渡す作品と同じ作品・前に受け取ったことのある作品は後回しにして、その中で古い順。\n",
			)
			.replace(
				[
					"       -- 未ログインの人のボトルは持ち主が NULL。<> だと NULL の行が落ちるので IS DISTINCT FROM で比べる",
					"       AND entry.user_id IS DISTINCT FROM current_user_id",
					"",
				].join("\n"),
				"       AND entry.user_id <> current_user_id\n",
			)
			.replace("     ORDER BY (entry.user_id IS NULL) ASC,\n              (\n", "     ORDER BY (\n");
		expect(restored).toBe(before);
		expect(after).not.toBe(before);
	});

	it("ログインした人のボトルを先に届ける（並びの最初の鍵が「持ち主なしか」）", () => {
		const after = block(guest, createStart, createEnd);
		const shelfPick = after.slice(0, after.indexOf("運営の在庫から届ける"));
		expect(shelfPick).toContain("ORDER BY (entry.user_id IS NULL) ASC,");
		expect(shelfPick).toContain("AND entry.user_id IS DISTINCT FROM current_user_id");
	});

	it("表の定義の変更は、user_id を NULL にできるようにすることだけ", () => {
		expect(statements(guest).filter((statement) => statement.startsWith("ALTER TABLE"))).toEqual([
			"ALTER TABLE public.anime_exchange_entries ALTER COLUMN user_id DROP NOT NULL",
		]);
	});
});
