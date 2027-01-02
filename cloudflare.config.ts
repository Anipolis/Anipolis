import { bindings, defineConfig } from "cf/config";

// 本番の Cloudflare Workers の設定。adapter-cloudflare 10 以降は wrangler.jsonc ではなくこのファイルが正本。
// デプロイは `pnpm deploy`（vite build → cf deploy --prebuilt）。
export default defineConfig({
	worker: {
		name: "anipolis",
		// 2026-08-04 以降の日付では nodejs_compat が既定で有効だが、サーバーが node:crypto を使うため明示する
		compatibilityDate: "2026-11-01",
		compatibilityFlags: ["nodejs_compat"],
		observability: { enabled: true },
		env: {
			// $app/env/public で実行時に読む公開値。ブラウザにも配る値なので、ここに平文で書いてよい。
			PUBLIC_SUPABASE_URL: bindings.text("https://jxrfsbhluooyrkrooger.supabase.co"),
			PUBLIC_SUPABASE_PUBLISHABLE_KEY: bindings.text("sb_publishable_ZEfawievEHmoSkrn-IMHwg_kq9rq8Qd"),
			PUBLIC_CLOSED_BETA: bindings.text("true"),
			PUBLIC_PASSKEY_ENABLED: bindings.text("true"),
			// 利用状況の計測（PostHog）。phc_ で始まるプロジェクトの鍵は公開してよい値（docs/analytics.md）
			PUBLIC_POSTHOG_KEY: bindings.text("phc_mqbrXaXCuErm25XTKN3j5kATymLF8ASnQ3RcJ64GHGew"),
			PUBLIC_POSTHOG_REGION: bindings.text("us"),

			// $app/env/private で実行時に読む秘密の値。値は Worker のシークレットに入れる（cf workers secrets put）
			DISCORD_BOT_TOKEN: bindings.secret(),
			SUPABASE_SECRET_KEY: bindings.secret(),
		},
	},
});
