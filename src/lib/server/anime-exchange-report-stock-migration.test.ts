import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function readMigration(name: string) {
	return readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), "utf8").replaceAll(
		"\r\n",
		"\n",
	);
}

/** 先頭のコメントを除いた SQL（文の数え方に使う） */
function statements(sql: string) {
	return sql
		.split("\n")
		.filter((line) => !line.trimStart().startsWith("--"))
		.join("\n")
		.split(";")
		.map((statement) => statement.replace(/\s+/g, " ").trim())
		.filter(Boolean);
}

const addConstraint = readMigration("228_reports_target_anime_exchange_entry.sql");
const validateConstraint = readMigration("229_validate_reports_target_type.sql");
const migration = readMigration("230_anime_exchange_report_and_stock.sql");
const previous = readMigration("227_anime_exchange_received_reader.sql");

function block(source: string, startMarker: string, endMarker: string) {
	const start = source.indexOf(startMarker);
	expect(start).toBeGreaterThanOrEqual(0);
	const end = source.indexOf(endMarker, start);
	expect(end).toBeGreaterThan(start);
	return source.slice(start, end + endMarker.length);
}

describe("reports の対象の種類を足す（228・229）", () => {
	it("228 は制約の付け替えだけで、NOT VALID で足す", () => {
		expect(statements(addConstraint)).toEqual([
			"ALTER TABLE public.reports DROP CONSTRAINT IF EXISTS reports_target_type_check",
			"ALTER TABLE public.reports ADD CONSTRAINT reports_target_type_check CHECK (target_type IN ('post', 'user', 'anime_exchange_entry')) NOT VALID",
		]);
	});

	it("229 は検証だけ", () => {
		expect(statements(validateConstraint)).toEqual([
			"ALTER TABLE public.reports VALIDATE CONSTRAINT reports_target_type_check",
		]);
	});
});

describe("アニメボトルの通報と在庫（230）", () => {
	const createStart = "CREATE OR REPLACE FUNCTION public.create_anime_exchange(";
	const createEnd =
		"GRANT EXECUTE ON FUNCTION public.create_anime_exchange(bigint, text, text[]) TO authenticated, service_role;";
	const create = block(migration, createStart, createEnd);

	it("在庫の印は、在庫用のアカウントの行にだけ付ける", () => {
		const backfill = block(migration, "UPDATE public.anime_exchange_entries entry", ";");
		expect(backfill).toContain("SET is_stock = true");
		expect(backfill).toContain("profile.username LIKE 'pool\\_dummy\\_%'");
		// 受け取った相手が退会すると利用者の行も received_entry_id が NULL になるので、それでは見分けない
		expect(backfill).not.toContain("received_entry_id");
	});

	it("create_anime_exchange は、在庫からの補充と「隠したボトルを届けない」を足したほかは 227 と同じ", () => {
		const fallbackStart =
			"    -- 棚に届けられる作品が無いとき（棚が自分の作品ばかりになったときなど）は、運営の在庫から届ける。\n";
		const fallbackEnd = "        from_stock := shelf_entry.id IS NOT NULL;\n    END IF;\n\n";
		const fallback = block(create, fallbackStart, fallbackEnd);
		let restored = create.replace(fallback, "");
		const swaps: [string, string][] = [
			["    from_stock boolean := false;\n", ""],
			[
				[
					"    -- 受け取った行を棚から下ろす。持ち主が受け取った作品（received_entry_id）は書き換えない。",
					"    -- 在庫から届けたときは、棚の行ではないので何も書き換えない",
					"    IF NOT from_stock THEN",
					"        UPDATE public.anime_exchange_entries AS target",
					"           SET taken_at = now(),",
					"               status = 'matched',",
					"               matched_at = COALESCE(target.matched_at, now())",
					"         WHERE target.id = shelf_entry.id;",
					"    END IF;",
					"",
				].join("\n"),
				[
					"    -- 受け取った行を棚から下ろす。持ち主が受け取った作品（received_entry_id）は書き換えない",
					"    UPDATE public.anime_exchange_entries AS target",
					"       SET taken_at = now(),",
					"           status = 'matched',",
					"           matched_at = COALESCE(target.matched_at, now())",
					"     WHERE target.id = shelf_entry.id;",
					"",
				].join("\n"),
			],
		];
		for (const [added, original] of swaps) {
			expect(restored).toContain(added);
			restored = restored.replace(added, original);
		}
		expect(restored).toBe(block(previous, createStart, createEnd));
	});

	it("在庫からの補充は、在庫の行だけを選び、同じ在庫を同じ人に2度は届けない", () => {
		const fallback = create.slice(
			create.indexOf("運営の在庫から届ける"),
			create.indexOf("from_stock := shelf_entry.id IS NOT NULL;"),
		);
		expect(fallback).toContain("WHERE entry.is_stock");
		expect(fallback).toContain("AND entry.user_id <> current_user_id");
		expect(fallback).toContain("AND NOT public.is_profile_banned(entry.user_id)");
		expect(fallback.replace(/\s+/g, " ")).toContain(
			"AND NOT EXISTS ( SELECT 1 FROM public.anime_exchange_entries mine WHERE mine.user_id = current_user_id AND mine.received_entry_id = entry.id )",
		);
		// 在庫は棚から下りていても選ぶ（taken_at を条件にしない）
		expect(fallback).not.toContain("taken_at");
	});

	const reader = block(
		migration,
		"CREATE FUNCTION public.get_received_anime_exchange_entries(p_entry_ids uuid[])",
		"$$;",
	);

	it("届いた行は、流した人の ID を返さず、通報済みかを返す", () => {
		expect(block(reader, "RETURNS TABLE (", ")").replace(/\s+/g, " ")).toBe(
			"RETURNS TABLE ( entry_id uuid, anime_id bigint, comment text, subjective_tags text[], reported boolean )",
		);
		const selected = reader.slice(
			reader.indexOf("SELECT received.id"),
			reader.indexOf("FROM public.anime_exchange_entries received"),
		);
		expect(selected).not.toContain("user_id");
		expect(reader).toContain("own.user_id = auth.uid()");
		expect(reader).toContain("own.received_entry_id = received.id");
		expect(migration).toContain("DROP FUNCTION IF EXISTS public.get_received_anime_exchange_entries(uuid[]);");
		expect(migration).toContain(
			"REVOKE ALL ON FUNCTION public.get_received_anime_exchange_entries(uuid[]) FROM PUBLIC, anon;",
		);
		expect(migration).toContain(
			"GRANT EXECUTE ON FUNCTION public.get_received_anime_exchange_entries(uuid[]) TO authenticated, service_role;",
		);
	});

	it("メッセージと主観タグは、流した人が BAN されているか、自分が通報したなら返さない", () => {
		const visible = block(reader, "SELECT NOT public.is_profile_banned(received.user_id)", "AS message").replace(
			/\s+/g,
			" ",
		);
		expect(visible).toBe("SELECT NOT public.is_profile_banned(received.user_id) AND NOT mine.reported AS message");
		expect(reader).toContain("CASE WHEN visible.message THEN received.comment ELSE NULL END");
		expect(reader).toContain("CASE WHEN visible.message THEN received.subjective_tags ELSE ARRAY[]::text[] END");
		// 通報済みかは、呼んだ人の通報だけを見る
		const mine = block(reader, "SELECT EXISTS (", ") AS reported");
		expect(mine).toContain("report.reporter_id = auth.uid()");
		expect(mine).toContain("report.target_type = 'anime_exchange_entry'");
		expect(mine).toContain("report.target_id = received.id");
	});

	it("ボトルの通報は、自分に届いた行だけを通し、流した人の ID を通報の行に入れない", () => {
		const trigger = block(migration, "CREATE OR REPLACE FUNCTION public.enforce_report_insert_defaults()", "$$;");
		const bottle = block(trigger, "IF NEW.target_type = 'anime_exchange_entry' THEN", "RETURN NEW;");
		expect(bottle).toContain("own.user_id = auth.uid()");
		expect(bottle).toContain("own.received_entry_id = NEW.target_id");
		expect(bottle).toContain("RAISE EXCEPTION 'report_target_not_found'");
		expect(bottle).toContain("NEW.target_user_id := NULL;");
		// 呼んだ人の権限のまま確かめる
		expect(trigger).toContain("SECURITY INVOKER");
	});

	it("管理者は通報されたボトルを読めるが、ボトルを隠す仕組みは作らない", () => {
		const policy = block(migration, 'CREATE POLICY "anime_exchange_entries: admins can select"', ";");
		expect(policy.replace(/\s+/g, " ")).toContain("FOR SELECT USING (public.is_current_user_admin())");
		// ふつうのボトルは1人にしか届かず、通報した本人にはもう出ていない。管理者が決めるのは流した人の制限だけ
		expect(migration).not.toContain("admin_set_anime_exchange_entry_hidden");
		expect(migration).not.toContain("entry.hidden_by_admin");
		expect(migration).not.toContain("received.hidden_by_admin");
		expect(migration).not.toContain("ADD COLUMN IF NOT EXISTS hidden_by_admin");
	});
});

describe("在庫は無作為に選ぶ（231）", () => {
	const randomStock = readMigration("231_anime_exchange_random_stock.sql");
	const createStart = "CREATE OR REPLACE FUNCTION public.create_anime_exchange(";
	const createEnd =
		"GRANT EXECUTE ON FUNCTION public.create_anime_exchange(bigint, text, text[]) TO authenticated, service_role;";

	it("230 の関数から、在庫の中の順番だけを変える", () => {
		const before = block(migration, createStart, createEnd);
		const after = block(randomStock, createStart, createEnd);
		const restored = after
			.replace(
				[
					"    -- いま渡す作品と同じ作品・前に受け取ったことのある作品は後回しにして、その中では無作為に選ぶ",
					"    -- （古い順だと、誰にでも同じ作品から同じ順に届く）",
					"",
				].join("\n"),
				"    -- 並べ方は棚と同じで、いま渡す作品と同じ作品・前に受け取ったことのある作品は後回しにして、その中で古い順\n",
			)
			.replace(
				"                  ) ASC,\n                  random()\n         LIMIT 1;\n        from_stock",
				"                  ) ASC,\n                  entry.created_at ASC,\n                  entry.id ASC\n         LIMIT 1;\n        from_stock",
			);
		expect(restored).toBe(before);
		expect(after).not.toBe(before);
	});

	it("棚から選ぶところは古い順のまま（無作為にするのは在庫だけ）", () => {
		const after = block(randomStock, createStart, createEnd);
		expect(after.match(/random\(\)/g)).toHaveLength(1);
		const shelfPick = after.slice(0, after.indexOf("運営の在庫から届ける"));
		expect(shelfPick).toContain("entry.created_at ASC");
		expect(shelfPick).not.toContain("random()");
	});

	it("関数の置き換えと権限だけで、表には触れない", () => {
		// 関数の本体を除いた残りは、コメントだけ
		const outside = randomStock.replace(block(randomStock, createStart, createEnd), "");
		expect(statements(outside)).toEqual([]);
	});
});
