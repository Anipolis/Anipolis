import { json, type RequestHandler } from "@sveltejs/kit";
import { enrichPostsWithCounts, getPostQuotes } from "#lib/server/queries.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** 一覧は新しい順に 50 件まで（「リポストした人」の画面で出す。続きを読む仕組みはまだ無い） */
const QUOTES_LIMIT = 50;

/** 投稿を引用した投稿（引用リポスト）を新しい順に返す */
export const GET: RequestHandler = async ({ params, locals: { supabase, safeGetSession } }) => {
	if (!params.id || !UUID_PATTERN.test(params.id)) return json({ message: "投稿が見つかりません" }, { status: 404 });
	const { user } = await safeGetSession();
	const rows = await getPostQuotes(supabase, params.id, QUOTES_LIMIT).catch((error) => {
		console.error("post quotes query failed:", error);
		return null;
	});
	if (!rows) return json({ message: "引用の取得に失敗しました" }, { status: 500 });
	const quotes = await enrichPostsWithCounts(supabase, rows, user?.id ?? null);
	return json({ quotes });
};
