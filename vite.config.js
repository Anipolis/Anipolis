import { sveltekit } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import UnoCSS from "unocss/vite";
import { defineConfig } from "vite";

/** @type {import('@sveltejs/kit/vite').Config} */
const baseSvelteConfig = {
	preprocess: vitePreprocess(),
	csp: {
		mode: "auto",
		directives: {
			"default-src": ["self"],
			// SvelteKit が SSR スクリプトに nonce を自動付与する（app.html の
			// インラインスクリプトには %sveltekit.nonce% を明示）
			"script-src": ["self"],
			// Svelte の transition / style: ディレクティブがインラインスタイルを使う
			"style-src": ["self", "unsafe-inline"],
			// blob: は画像プレビュー、data: はアイコン類、
			// supabase.co はストレージ画像、googleusercontent は OAuth アバター
			// OAuth のアイコン（Google / X / Discord）。本番の初期設定はアイコンの URL をそのまま保存するため。
			// develop ではアイコンを Storage に取り込むので（#328）、リリース後は取り込みスクリプトの実行で外せる
			"img-src": [
				"self",
				"data:",
				"blob:",
				"https://*.supabase.co",
				"https://lh3.googleusercontent.com",
				"https://pbs.twimg.com",
				// プロフィール画像を設定していない X アカウントの既定のアイコン
				"https://abs.twimg.com",
				"https://cdn.discordapp.com",
			],
			// Zen Maru Gothic は @fontsource でセルフホスト
			"font-src": ["self", "data:"],
			// Supabase REST / Auth / Storage と Realtime WebSocket。
			// AniList はマイリストの読み込みで、利用者のブラウザから公開リストを取る
			"connect-src": ["self", "https://*.supabase.co", "wss://*.supabase.co", "https://graphql.anilist.co"],
			"object-src": ["none"],
			"base-uri": ["self"],
			// OAuth ログインはフォーム送信が Supabase 認可エンドポイント → 各プロバイダー
			// （discord.com / accounts.google.com / x.com）へと連続リダイレクトする。form-action は
			// リダイレクト連鎖の全ホップに適用されるため、その全オリジンを許可しないと
			// CSP がフォーム送信ごとブロックし、ボタンが無反応になる。
			"form-action": [
				"self",
				"https://*.supabase.co",
				"https://discord.com",
				"https://accounts.google.com",
				"https://x.com",
				"https://api.x.com",
				"https://twitter.com",
			],
			"frame-ancestors": ["none"],
		},
	},
};

// SvelteKit は transformIndexHtml フックを呼ばず、このフックを持つプラグインがあると
// transform_index_html_unsupported の警告を出す。UnoCSS のこのフックは index.html 内のクラスの抽出と
// dev 用スタイルの注入に使うもので、src/app.html は UnoCSS のクラスを使わない。
// 呼ばれないフックのため、取り除いても動作は変わらない。警告を出さないよう取り除く。
function unoCssWithoutHtmlHook() {
	return UnoCSS().map((plugin) => {
		delete plugin.transformIndexHtml;
		return plugin;
	});
}

// @sveltejs/adapter-cloudflare 10 は @cloudflare/vite-plugin を読み込み、ビルド時に cloudflare.config.ts を解決して
// workerd 向けの出力を作る。dev では cloudflare:workers や platform を使わないため、ビルドとプレビューのときだけ
// 動的に読み込む（dev でも読み込むと、設定の解決と workerd の起動が付いてくる）。
export default defineConfig(async ({ command, isPreview }) => {
	const adapter =
		command === "build" || isPreview ? (await import("@sveltejs/adapter-cloudflare")).default() : undefined;
	/** @type {import('@sveltejs/kit/vite').Config} */
	const svelteConfig = adapter ? { ...baseSvelteConfig, adapter } : baseSvelteConfig;
	return {
		plugins: [...unoCssWithoutHtmlHook(), sveltekit(svelteConfig)],
		build: {
			// フォント（Zen Maru Gothic は4つの太さ×123分割）を CSS に埋め込まない。小さい分割が既定で data: に
			// なり、使わない文字の分まで全画面の CSS に載っていた（#257）。分割のファイルは使う文字の分だけ読まれる
			assetsInlineLimit: (/** @type {string} */ file) => (file.endsWith(".woff2") ? false : undefined),
		},
	};
});
