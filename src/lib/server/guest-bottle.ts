import type { SupabaseClient } from "@supabase/supabase-js";
import { GUEST_BOTTLE_SEEN_LIMIT } from "#lib/exchange-guest.ts";
import {
	MAX_EXCHANGE_SUBJECTIVE_TAGS,
	toExchangeSubjectiveTags,
	validateExchangeSubjectiveTags,
} from "#lib/exchange-tags.ts";
import { getAnimeExchangeErrorDetail } from "#lib/server/actions.ts";
import { getGuestBottleResult } from "#lib/server/queries.ts";
import { createServiceRoleClient } from "#lib/server/supabase-admin.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import type { AnimeExchangeItem } from "#lib/types.ts";

export type GuestBottleOutcome =
	| { ok: true; exchange: AnimeExchangeItem }
	| { ok: false; status: number; message: string };

/** フォームの値を確かめる。メッセージは受け取らない（未ログインの人は主観タグだけ） */
export function parseGuestBottleForm(
	form: FormData,
): { ok: true; animeId: number; tags: string[]; seen: number[] } | { ok: false; status: number; message: string } {
	const animeId = (form.get("anime_id") as string | null)?.trim() ?? "";
	const animeIdNumber = Number(animeId);
	if (!/^\d+$/.test(animeId) || !Number.isSafeInteger(animeIdNumber) || animeIdNumber <= 0) {
		return { ok: false, status: 400, message: "アニメを選択してください" };
	}
	const tags = toExchangeSubjectiveTags(form.getAll("subjective_tags"));
	if (tags.length > MAX_EXCHANGE_SUBJECTIVE_TAGS) {
		return { ok: false, status: 400, message: "タグは3個まで選択できます" };
	}
	if (!validateExchangeSubjectiveTags(tags)) {
		return { ok: false, status: 400, message: "タグの指定が不正です" };
	}
	// 前に届いた作品（画面が覚えている分）。数字でないものは捨て、数に上限を付ける
	const seen = [
		...new Set(
			form
				.getAll("seen")
				.filter((value): value is string => typeof value === "string" && /^\d{1,15}$/.test(value))
				.map(Number),
		),
	].slice(-GUEST_BOTTLE_SEEN_LIMIT);
	return { ok: true, animeId: animeIdNumber, tags, seen };
}

/**
 * 未ログインの人のボトルを1本流し、運営の在庫から1本受け取る（migration 234 の create_guest_anime_bottle）。
 * この関数は service_role でしか呼べない。呼ぶ前に、入口（/api/exchange/guest）で未ログインであることと
 * 接続元ごとの回数を確かめること。reader は、届いた作品のカードを読むための、見ている人の権限のクライアント
 */
export async function flowGuestBottle(
	reader: SupabaseClient<Database>,
	input: { animeId: number; tags: string[]; seen: number[] },
): Promise<GuestBottleOutcome> {
	// 型ファイルは本番の DB から作る。234 を本番に流して型を作り直すまで、この関数は型に入っていない
	const admin = createServiceRoleClient() as unknown as {
		rpc: (
			fn: string,
			args: Record<string, unknown>,
		) => PromiseLike<{ data: unknown; error: { message: string; details?: unknown } | null }>;
	};
	const { data, error } = await admin.rpc("create_guest_anime_bottle", {
		p_anime_id: input.animeId,
		p_subjective_tags: input.tags,
		p_exclude_anime_ids: input.seen,
	});
	if (error) {
		const detail = getAnimeExchangeErrorDetail(error);
		if (detail === "ANIME_EXCHANGE_ANIME_NOT_FOUND") {
			return { ok: false, status: 404, message: "アニメが見つかりません" };
		}
		if (detail === "ANIME_EXCHANGE_SHELF_EMPTY") {
			return { ok: false, status: 409, message: "いま届けられる作品がありません。時間をおいて試してください" };
		}
		console.error("guest bottle error:", error.message);
		return { ok: false, status: 500, message: "ボトルを流せませんでした" };
	}

	const row = (Array.isArray(data) ? data[0] : null) as Record<string, unknown> | null;
	const receivedAnimeId = row?.["received_anime_id"];
	if (typeof receivedAnimeId !== "number" && typeof receivedAnimeId !== "string") {
		console.error("guest bottle returned no stock");
		return { ok: false, status: 500, message: "ボトルを流せませんでした" };
	}
	const receivedComment = row?.["received_comment"];
	const receivedTags = row?.["received_subjective_tags"];
	const exchange = await getGuestBottleResult(
		reader,
		{ animeId: String(input.animeId), tags: input.tags },
		{
			animeId: String(receivedAnimeId),
			comment: typeof receivedComment === "string" ? receivedComment : null,
			tags: Array.isArray(receivedTags) ? receivedTags.filter((tag) => typeof tag === "string") : [],
		},
	);
	if (!exchange) return { ok: false, status: 500, message: "届いた作品を読み込めませんでした" };
	return { ok: true, exchange };
}
