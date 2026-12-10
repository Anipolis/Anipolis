import { json } from "@sveltejs/kit";
import { buildTitleSearchFilter } from "#lib/server/queries.ts";
import { logQueryFailure, QUERY_FAILED_MESSAGE } from "#lib/server/query-failure.ts";
import { serveShared } from "#lib/server/shared-cache.ts";
import { createAnonClient } from "#lib/server/supabase-anon.ts";
import type { RequestHandler } from "./$types";

// ブラウザは 1 分、共有キャッシュ（Cache API）は 5 分使い回す。
// 入力のたびに呼ばれるので、同じ検索語は DB まで行かせない（#723）
const CACHE_CONTROL = "public, max-age=60, s-maxage=300";

export const GET: RequestHandler = async (event) => {
	const query = event.url.searchParams.get("q")?.trim() ?? "";
	if (query.length < 1) return json([]);
	// order=recent は放送時期の新しい順（投稿欄のルーム選び）。既定は作品名順
	const recent = event.url.searchParams.get("order") === "recent";

	const key = `/api/anime/search?${new URLSearchParams({ q: query, order: recent ? "recent" : "title" })}`;
	return serveShared(event, key, async () => {
		// 誰が検索しても同じ結果にする。locals.supabase で読むと、管理者には非表示の作品も返る（#722）
		let request = createAnonClient()
			.from("anime")
			.select("id, title, title_en, cover_url, official_hashtag, type, aired_from, season")
			.or(buildTitleSearchFilter(query));
		if (recent) request = request.order("aired_from", { ascending: false, nullsFirst: false });
		const { data, error } = await request.order("title", { ascending: true }).limit(10);

		// 失敗を「該当なし」としてキャッシュさせない
		if (error) {
			logQueryFailure("searchAnimeApi", error);
			return json({ message: QUERY_FAILED_MESSAGE }, { status: 503, headers: { "Cache-Control": "no-store" } });
		}

		return json(data ?? [], { headers: { "Cache-Control": CACHE_CONTROL } });
	});
};
