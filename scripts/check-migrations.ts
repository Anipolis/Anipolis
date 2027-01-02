import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

// supabase/migrations の新しいファイルを Squawk で検査する（設定は .squawk.toml）。
// 適用済みのファイルは書き換えない決まりなので、LINT_FROM より前の番号は対象にしない。
const MIGRATIONS_DIR = "supabase/migrations";
const LINT_FROM = 244;
const NUMBERED_SQL = /^(\d+)_.+\.sql$/;

const files = readdirSync(MIGRATIONS_DIR)
	.filter((name) => {
		const match = name.match(NUMBERED_SQL);
		return match?.[1] !== undefined && Number(match[1]) >= LINT_FROM;
	})
	.sort()
	.map((name) => join(MIGRATIONS_DIR, name));

// ファイルを渡さないと Squawk は標準入力を待つので、対象が無ければここで終える
if (files.length === 0) {
	console.log(`No migrations to lint (numbered ${LINT_FROM} or later).`);
	process.exit(0);
}

// Windows では squawk が .cmd なので、シェルを通さないと起動できない（ファイル名は上の NUMBERED_SQL を通ったものだけ）
const result = spawnSync("squawk", ["--config", ".squawk.toml", ...files], {
	stdio: "inherit",
	shell: process.platform === "win32",
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
