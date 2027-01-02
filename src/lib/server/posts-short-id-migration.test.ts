import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const addColumnMigration = readFileSync(
	new URL("../../../supabase/migrations/261_posts_short_id.sql", import.meta.url),
	"utf8",
);
const constraintsMigration = readFileSync(
	new URL("../../../supabase/migrations/262_posts_short_id_constraints.sql", import.meta.url),
	"utf8",
);
const validateMigration = readFileSync(
	new URL("../../../supabase/migrations/263_validate_posts_short_id.sql", import.meta.url),
	"utf8",
);
const defaultMigration = readFileSync(
	new URL("../../../supabase/migrations/264_posts_short_id_default.sql", import.meta.url),
	"utf8",
);

describe("posts short_id migrations (261–264, #6)", () => {
	it("全ファイルで lock_timeout を設定する", () => {
		for (const sql of [addColumnMigration, constraintsMigration, validateMigration, defaultMigration]) {
			expect(sql).toContain("SET lock_timeout = '5s';");
		}
	});

	it("261: short_id 生成は DB 側で強制し、利用者からの直接呼び出し・改ざん・更新を防ぐ", () => {
		expect(addColumnMigration).toContain("ADD COLUMN short_id text;");
		// バックフィル前に UNIQUE INDEX を作成して重複チェックをインデックス化する
		expect(addColumnMigration.indexOf("CREATE UNIQUE INDEX idx_posts_short_id")).toBeLessThan(
			addColumnMigration.indexOf("UPDATE public.posts"),
		);
		expect(addColumnMigration).toContain(
			"REVOKE ALL ON FUNCTION public.generate_post_short_id() FROM PUBLIC, anon, authenticated;",
		);
		expect(addColumnMigration).toContain(
			"REVOKE ALL ON FUNCTION public.generate_unique_post_short_id() FROM PUBLIC, anon, authenticated;",
		);
		expect(addColumnMigration).toContain(
			"REVOKE ALL ON FUNCTION public.assign_post_short_id() FROM PUBLIC, anon, authenticated;",
		);
		expect(addColumnMigration).toMatch(
			/COALESCE\(auth\.role\(\), ''\) IN \('anon', 'authenticated'\) OR NEW\.short_id IS NULL/,
		);
		expect(addColumnMigration).toMatch(
			/ELSIF OLD\.short_id IS NOT NULL THEN\s+-- .+\s+NEW\.short_id := OLD\.short_id;/,
		);
		expect(addColumnMigration).toMatch(
			/CREATE TRIGGER assign_post_short_id\s+BEFORE INSERT OR UPDATE OF short_id ON public\.posts/,
		);
	});

	it("262: 伸びるテーブルの制約は NOT VALID のみで追加し、バックフィルと混ぜない", () => {
		expect(constraintsMigration).toContain(
			"ADD CONSTRAINT posts_short_id_format CHECK (short_id ~ '^[0-9A-Za-z]{10}$') NOT VALID;",
		);
		expect(constraintsMigration).toContain(
			"ADD CONSTRAINT posts_short_id_not_null CHECK (short_id IS NOT NULL) NOT VALID;",
		);
		expect(constraintsMigration).not.toMatch(/VALIDATE|UPDATE|DELETE/i);
	});

	it("263: 別トランザクションで VALIDATE した後に SET NOT NULL する", () => {
		const validateFormat = validateMigration.indexOf("VALIDATE CONSTRAINT posts_short_id_format;");
		const validateNotNull = validateMigration.indexOf("VALIDATE CONSTRAINT posts_short_id_not_null;");
		const setNotNull = validateMigration.indexOf("ALTER COLUMN short_id SET NOT NULL;");
		expect(validateFormat).toBeGreaterThan(-1);
		expect(validateNotNull).toBeGreaterThan(-1);
		expect(setNotNull).toBeGreaterThan(validateNotNull);
	});

	it("264: 定数 DEFAULT '' で Insert 省略可能にしつつ、トリガーで空文字を自動採番する", () => {
		expect(defaultMigration).toContain("ALTER COLUMN short_id SET DEFAULT '';");
		expect(defaultMigration).toContain("OR NEW.short_id = ''");
		expect(defaultMigration).toContain(
			"REVOKE ALL ON FUNCTION public.assign_post_short_id() FROM PUBLIC, anon, authenticated;",
		);
	});
});
