import { json } from "@sveltejs/kit";
import { flowGuestBottle, parseGuestBottleForm } from "#lib/server/guest-bottle.ts";
import type { RequestHandler } from "./$types";

/**
 * 未ログインの人のアニメボトル。作品と主観タグを流し、運営の在庫から1本届く（メッセージは送れない）。
 * DB の関数は service_role でしか呼べないので、入口はここだけ。接続元ごとの回数は、
 * hooks の API_RATE_RULES（guest-bottle）と CDN の制限でかける。
 * 別サイトのページから訪れた人のブラウザに流させると、接続元ごとの制限をすり抜けられるので、
 * 送信元（Origin）がこのサイトでなければ断る
 */
export const POST: RequestHandler = async ({ request, url, locals: { supabase, safeGetSession } }) => {
	if (request.headers.get("origin") !== url.origin) {
		return json({ message: "このページからは送信できません" }, { status: 403 });
	}

	const { user } = await safeGetSession();
	// ログイン中は、メッセージも書けるふつうの形（/exchange の action）で流す
	if (user) return json({ message: "ログイン中は、アニメボトルの画面から流してください" }, { status: 400 });

	let form: FormData;
	try {
		form = await request.formData();
	} catch {
		return json({ message: "送信内容を読み取れませんでした" }, { status: 400 });
	}
	const parsed = parseGuestBottleForm(form);
	if (!parsed.ok) return json({ message: parsed.message }, { status: parsed.status });

	const outcome = await flowGuestBottle(supabase, parsed);
	if (!outcome.ok) return json({ message: outcome.message }, { status: outcome.status });
	return json({ exchange: outcome.exchange });
};
