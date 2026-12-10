import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		globals: false,
		expect: { requireAssertions: true },
		// 決め方・上げ下げの手順と、高リスク分岐の一覧は docs/test-coverage.md
		coverage: {
			provider: "v8",
			// テストから読まれないファイルも数に入れる（テストの無い新しいファイルで全体の率が下がるように）
			include: ["src/**/*.{ts,svelte}"],
			exclude: ["src/**/*.d.ts", "src/lib/supabase/database.types.ts", "src/test/**"],
			// CI のログには要約、artifact には一覧（html）と機械向けの要約（json-summary）を残す
			reporter: ["text-summary", "json-summary", "html"],
			// テストが落ちたときも、どこまで通っていたかを artifact で見られるようにする
			reportOnFailure: true,
			thresholds: {
				// 全体の床（2026-12 の実測 38.6 / 38.8 / 39.4 / 42.1 を少し下回る値）。下がったら落ちる
				statements: 37,
				branches: 37,
				functions: 38,
				lines: 41,
				// 認可・所有権・可視性を守るファイルの床（ファイルごとに、実測を少し下回る値）。
				// テストを足して上がったら上げてよい。下げるときは PR に理由を書く
				"src/lib/server/post-image-signing.ts": { statements: 80, branches: 70, functions: 100, lines: 85 },
				"src/routes/api/media/post-images/**/+server.ts": {
					statements: 90,
					branches: 85,
					functions: 100,
					lines: 95,
				},
				"src/lib/server/upload.ts": { statements: 90, branches: 85, functions: 100, lines: 95 },
				"src/lib/server/account-deletion.ts": { statements: 90, branches: 85, functions: 70, lines: 90 },
				"src/lib/server/account-storage-cleanup.ts": { statements: 85, branches: 75, functions: 85, lines: 85 },
				"src/lib/server/rate-limit.ts": { statements: 85, branches: 75, functions: 100, lines: 85 },
				"src/lib/server/auth.ts": { statements: 90, branches: 80, functions: 100, lines: 95 },
				"src/lib/server/mfa.ts": { statements: 95, branches: 90, functions: 100, lines: 95 },
				"src/lib/server/passkey.ts": { statements: 75, branches: 70, functions: 75, lines: 80 },
				"src/lib/server/password-change.ts": { statements: 85, branches: 75, functions: 100, lines: 95 },
				"src/lib/server/multi-account.ts": { statements: 85, branches: 80, functions: 100, lines: 90 },
				"src/lib/server/cookie-signing.ts": { statements: 95, branches: 95, functions: 95, lines: 95 },
			},
		},
		projects: [
			{
				extends: "./vite.config.js",
				// Preserve Vite's client defaults while selecting Svelte's browser export.
				resolve: { conditions: ["module", "browser", "development|production"] },
				test: {
					name: "client",
					environment: "happy-dom",
					setupFiles: ["./src/test/setup-happy-dom.ts"],
					include: ["src/**/*.svelte.test.ts"],
					exclude: ["src/lib/server/**"],
				},
			},
			{
				extends: "./vite.config.js",
				test: {
					name: "server",
					environment: "node",
					include: ["src/**/*.test.ts"],
					exclude: ["src/**/*.svelte.test.ts"],
				},
			},
		],
	},
});
