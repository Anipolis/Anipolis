import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

// 全画面が最初に読む CSS（ルートのレイアウトの分）の大きさを、ビルドのあとに確かめる（#257）。
// フォントの分割ファイルが data: で埋め込まれて、気付かないうちに gzip で 46KB → 180KB に増えていたことがある。
// 実際の配信は Brotli なので、ここの値より小さい（2027-01 時点で gzip 103KB・配信 46KB）。
const ASSETS = ".svelte-kit/output/client/_app/immutable/assets";
const BUDGET_KB = 120;

const files = readdirSync(ASSETS).filter((name) => /^0\.[\w-]+\.css$/.test(name));
const [file] = files;
if (!file || files.length > 1) {
	console.error(`全画面共通の CSS を1つに決められません（${files.length} 件）。先に pnpm build を実行してください`);
	process.exit(1);
}

const css = readFileSync(join(ASSETS, file));
const sizeKb = gzipSync(css).length / 1024;
const problems: string[] = [];
if (css.includes("data:font")) {
	problems.push("フォントが CSS に埋め込まれています（vite.config.js の assetsInlineLimit を確かめてください）");
}
if (sizeKb > BUDGET_KB) {
	problems.push(
		`gzip で ${sizeKb.toFixed(0)}KB あり、上限の ${BUDGET_KB}KB を超えています。1つの画面だけで使う分は、その画面に移してください`,
	);
}
if (problems.length > 0) {
	console.error(`全画面共通の CSS（${file}）:\n- ${problems.join("\n- ")}`);
	process.exit(1);
}
console.log(`全画面共通の CSS は gzip で ${sizeKb.toFixed(0)}KB（上限 ${BUDGET_KB}KB）`);
