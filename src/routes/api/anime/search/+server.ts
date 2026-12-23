import { json } from "@sveltejs/kit";
import { buildTitleMatchFilter, buildTitleSearchFilter } from "#lib/server/queries.ts";
import { logQueryFailure, QUERY_FAILED_MESSAGE } from "#lib/server/query-failure.ts";
import { serveShared } from "#lib/server/shared-cache.ts";
import { createAnonClient } from "#lib/server/supabase-anon.ts";
import type { RequestHandler } from "./$types";

// ブラウザは 1 分、共有キャッシュ（Cache API）は 5 分使い回す。
// 入力のたびに呼ばれるので、同じ検索語は DB まで行かせない（#723）
const CACHE_CONTROL = "public, max-age=60, s-maxage=300";

const RESULT_LIMIT = 10;

/** 条件に合う作品を、放送時期の新しい順に RESULT_LIMIT 件まで */
function findAnime(filter: string) {
	// 誰が検索しても同じ結果にする。locals.supabase で読むと、管理者には非表示の作品も返る（#722）
	return createAnonClient()
		.from("anime")
		.select("id, title, title_en, cover_url, official_hashtag, type, aired_from, season")
		.or(filter)
		.order("aired_from", { ascending: false, nullsFirst: false })
		.order("title", { ascending: true })
		.order("id", { ascending: true })
		.limit(RESULT_LIMIT);
}

export const GET: RequestHandler = async (event) => {
	const query = event.url.searchParams.get("q")?.trim() ?? "";
	if (query.length < 1) return json([]);

	const key = `/api/anime/search?${new URLSearchParams({ q: query })}`;
	return serveShared(event, key, async () => {
		// 出すのは 10 件だけなので、検索語に近い作品から並べる:
		// 題名が検索語と同じ → 検索語で始まる → 検索語を含む。それぞれの中は放送時期の新しい順。
		// 作品名の文字コード順だと、「幻想」で放送中の「幻想水滸伝」が 13 番目になり出てこなかった。
		// 1 回の問い合わせでは近さの順に並べられないので 3 つに分け、近い順につないで重なりを除く
		const results = await Promise.all([
			findAnime(buildTitleMatchFilter(query, "exact")),
			findAnime(buildTitleMatchFilter(query, "prefix")),
			findAnime(buildTitleSearchFilter(query)),
		]);

		// 失敗を「該当なし」としてキャッシュさせない。一部だけ読めたときも、欠けた並びを返さない
		const failed = results.find((result) => result.error);
		if (failed?.error) {
			logQueryFailure("searchAnimeApi", failed.error);
			return json({ message: QUERY_FAILED_MESSAGE }, { status: 503, headers: { "Cache-Control": "no-store" } });
		}

		const seen = new Set<number>();
		const rows = results
			.flatMap((result) => result.data ?? [])
			.filter((row) => !seen.has(row.id) && seen.add(row.id))
			.slice(0, RESULT_LIMIT);

		return json(rows, { headers: { "Cache-Control": CACHE_CONTROL } });
	});
};
