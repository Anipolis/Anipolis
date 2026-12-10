import { json } from "@sveltejs/kit";
import {
	ANIME_CATALOG_EXPORT_BUCKET,
	ANIME_CATALOG_EXPORT_OBJECT,
	buildAnimeCatalogExport,
} from "#lib/anime-catalog-export.ts";
import { serveShared } from "#lib/server/shared-cache.ts";
import { createAnonClient } from "#lib/server/supabase-anon.ts";
import type { RequestHandler } from "./$types";

const CACHE_CONTROL = "public, max-age=3600, s-maxage=86400";
// その場で作ったものは、成果物ができたら切り替わるよう短めにキャッシュする
const GENERATED_CACHE_CONTROL = "public, max-age=600";

// 毎回 Storage や DB を読まないよう、共有キャッシュ（Cache API）から返す（#723）
export const GET: RequestHandler = (event) =>
	serveShared(event, "/api/data/anime-catalog", async () => {
		// 公開しているデータだけを読む。locals.supabase で読むと、閲覧者によって読める行が変わる（#722）
		const supabase = createAnonClient();

		// 通常経路: syobocal-sync ワークフローが事前生成した成果物をストリーミング配信する。
		// リクエスト時に全レコードをDB走査してメモリ展開しない（カタログ増加への耐性）。
		const { data } = supabase.storage.from(ANIME_CATALOG_EXPORT_BUCKET).getPublicUrl(ANIME_CATALOG_EXPORT_OBJECT);
		try {
			const artifact = await event.fetch(data.publicUrl);
			if (artifact.ok && artifact.body) {
				return new Response(artifact.body, {
					headers: {
						"Content-Type": "application/json",
						"Cache-Control": CACHE_CONTROL,
					},
				});
			}
		} catch (error) {
			console.error("anime catalog artifact fetch failed:", error);
		}

		// フォールバック: 成果物が未生成（初回デプロイ直後など）の場合のみ動的生成する。
		// 生成した結果も共有キャッシュに入るので、リクエストのたびに全作品を読み直さない。
		try {
			const payload = await buildAnimeCatalogExport(supabase);
			return json(payload, { headers: { "Cache-Control": GENERATED_CACHE_CONTROL } });
		} catch (error) {
			console.error("anime catalog dynamic generation failed:", error);
			return json(
				{ error: "anime catalog could not be generated" },
				{ status: 500, headers: { "Cache-Control": "no-store" } },
			);
		}
	});
