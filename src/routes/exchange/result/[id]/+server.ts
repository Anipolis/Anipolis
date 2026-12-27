import { redirect } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";

// 結果だけのページはやめ、投稿の中に結果をそのまま出す形にした。古いリンクは投稿へ送る
export const GET: RequestHandler = ({ params }) => {
	redirect(308, `/posts/${encodeURIComponent(params.id)}`);
};
