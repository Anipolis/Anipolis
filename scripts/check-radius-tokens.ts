import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// 角丸の半径は src/app.css の5つのトークン（--radius-xs / --radius-sm / --radius-control / --radius / --radius-lg）から選ぶ（#620, #693）。
// border-radius と border-*-radius の値を1つずつ見て、次のどれでもない値を直書きとして報告する。
//   - トークン: var(--radius-xs) / var(--radius-sm) / var(--radius-control) / var(--radius) / var(--radius-lg)（フォールバック値は書かない）
//   - トークンから導いた calc()（入れ子の内側の角など）: calc(var(--radius-xs) - 1px)
//   - 0、ピル・円（999px / 9999px / 50%。corner-shape: round の併記は check:corner-shape が見る）
//   - inherit / initial / unset / revert / revert-layer
// 理由があって残す値は、同じ行に /* radius-allow: 理由 */ を書く。
const SRC_ROOT = "src";
const RADIUS_DECLARATION_PATTERN = /(?<![\w-])(border(?:-[a-z]+)*-radius)\s*:\s*([^;{}]*)/g;
const ALLOW_COMMENT_PATTERN = /\/\*\s*radius-allow:\s*\S[^*]*\*\//;
const STYLE_PATTERN = /<style\b[^>]*>([\s\S]*?)<\/style>/g;
const COMMENT_PATTERN = /\/\*[\s\S]*?\*\//g;
const TOKEN_PATTERN = /^var\(--radius(?:-xs|-sm|-control|-lg)?\)$/;
const TOKEN_IN_CALC_PATTERN = /var\(--radius(?:-xs|-sm|-control|-lg)?\)/;
const ALLOWED_KEYWORDS = new Set([
	"0",
	"999px",
	"9999px",
	"50%",
	"inherit",
	"initial",
	"unset",
	"revert",
	"revert-layer",
]);

interface Violation {
	file: string;
	line: number;
	declaration: string;
}

// 行番号をずらさないため、コメント部分は改行だけ残して空白に置換する。
function stripCommentsPreservingLines(source: string): string {
	return source.replace(COMMENT_PATTERN, (match) => match.replace(/[^\n]/g, " "));
}

// calc() の中の空白で区切らないよう、括弧の外の空白と / だけで値を分ける。
function splitTopLevel(value: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let current = "";
	for (const char of value) {
		if (char === "(") depth += 1;
		if (char === ")") depth -= 1;
		if (depth === 0 && (/\s/.test(char) || char === "/")) {
			if (current !== "") parts.push(current);
			current = "";
		} else {
			current += char;
		}
	}
	if (current !== "") parts.push(current);
	return parts;
}

function isAllowedPart(part: string): boolean {
	if (ALLOWED_KEYWORDS.has(part)) return true;
	if (TOKEN_PATTERN.test(part)) return true;
	return part.startsWith("calc(") && TOKEN_IN_CALC_PATTERN.test(part) && !part.includes(",");
}

function isAllowedRadiusValue(value: string): boolean {
	const parts = splitTopLevel(value.replace(/!important\s*$/, "").trim());
	return parts.length > 0 && parts.every(isAllowedPart);
}

function checkCssChunk(filePath: string, css: string, baseLine: number, violations: Violation[]): void {
	const originalLines = css.split("\n");
	const stripped = stripCommentsPreservingLines(css);
	for (const match of stripped.matchAll(RADIUS_DECLARATION_PATTERN)) {
		const value = match[2] ?? "";
		if (isAllowedRadiusValue(value)) continue;
		const relativeLine = stripped.slice(0, match.index).split("\n").length;
		if (ALLOW_COMMENT_PATTERN.test(originalLines[relativeLine - 1] ?? "")) continue;
		violations.push({
			file: filePath,
			line: baseLine + relativeLine,
			declaration: `${match[1]}: ${value.trim()}`,
		});
	}
}

// .svelte 内の行番号を通算するため、style 開始位置までの改行数を加算する。
function checkSvelteFile(filePath: string, source: string, violations: Violation[]): void {
	for (const match of source.matchAll(STYLE_PATTERN)) {
		const css = match[1] ?? "";
		const chunkStart = (match.index ?? 0) + match[0].indexOf(css);
		const baseLine = source.slice(0, chunkStart).split("\n").length - 1;
		checkCssChunk(filePath, css, baseLine, violations);
	}
}

function collectTargetFiles(directory: string, collected: string[]): void {
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const fullPath = join(directory, entry.name);
		if (entry.isDirectory()) {
			collectTargetFiles(fullPath, collected);
		} else if (entry.isFile() && (entry.name.endsWith(".css") || entry.name.endsWith(".svelte"))) {
			collected.push(fullPath);
		}
	}
}

const files: string[] = [];
collectTargetFiles(SRC_ROOT, files);
files.sort();
const violations: Violation[] = [];
for (const file of files) {
	const source = readFileSync(file, "utf8");
	if (file.endsWith(".svelte")) {
		checkSvelteFile(file, source, violations);
	} else {
		checkCssChunk(file, source, 0, violations);
	}
}

if (violations.length > 0) {
	for (const violation of violations) {
		console.error(
			`${violation.file}:${violation.line} ${violation.declaration} は半径のトークンではありません。` +
				"var(--radius-xs) / var(--radius-sm) / var(--radius-control) / var(--radius) / var(--radius-lg) から役割で選ぶか、" +
				"残す理由を同じ行に /* radius-allow: 理由 */ で書いてください（src/app.css の使い分けのコメント）。",
		);
	}
	process.exit(1);
}

console.log(`All border radii use the radius tokens (${files.length} files).`);
