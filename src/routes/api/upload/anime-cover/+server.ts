import { createClient } from "@supabase/supabase-js";
import { error, json } from "@sveltejs/kit";
import {
	ANIME_COVER_BUCKET,
	COVER_IMMUTABLE_CACHE_SECONDS,
	coverObjectNameFromUrl,
	replacedCoverObjectNames,
	uploadedCoverObjectName,
} from "#lib/anime-cover.ts";
import { upsertManualSourceRecord } from "#lib/server/anime-admin.ts";
import { isAdminUser } from "#lib/server/queries.ts";
import { MULTIPART_OVERHEAD_BYTES, readFormDataWithLimit, validateImageBuffer } from "#lib/server/upload.ts";
import { SUPABASE_SECRET_KEY, SUPABASE_SERVICE_ROLE_KEY } from "$app/env/private";
import { PUBLIC_SUPABASE_URL } from "$app/env/public";
import type { RequestHandler } from "./$types";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

export const POST: RequestHandler = async ({ request, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	if (!user) error(401, "ログインが必要です");
	if (!(await isAdminUser(supabase, user.id))) error(403, "権限がありません");

	const form = await readFormDataWithLimit(request, MAX_FILE_SIZE + MULTIPART_OVERHEAD_BYTES);
	if (form === "too_large") error(413, "ファイルサイズが大きすぎます（最大10MB）");
	if (form === "invalid") error(400, "ファイルが指定されていません");

	const fileEntry = form.get("file");
	const animeIdEntry = form.get("anime_id");

	if (!(fileEntry instanceof File) || fileEntry.size === 0) error(400, "ファイルが指定されていません");
	const file = fileEntry;

	if (typeof animeIdEntry !== "string") error(400, "アニメIDが指定されていません");
	const animeId = animeIdEntry.trim();
	if (animeId.length === 0) error(400, "アニメIDが指定されていません");
	if (/[/\\:\0]/.test(animeId)) error(400, "アニメIDに無効な文字が含まれています");

	if (!ALLOWED_TYPES.includes(file.type)) error(400, "対応していないファイル形式です（JPEG/PNG/WebP/AVIF）");
	if (file.size > MAX_FILE_SIZE) error(400, "ファイルサイズが大きすぎます（最大10MB）");

	// 保存する MIME・拡張子は申告値ではなくマジックバイトの判定結果を使う
	const arrayBuffer = await file.arrayBuffer();
	const validated = validateImageBuffer(arrayBuffer, ALLOWED_TYPES);
	if (!validated) error(400, "対応していないファイル形式です（JPEG/PNG/WebP/AVIF）");

	const secretKey = SUPABASE_SECRET_KEY ?? SUPABASE_SERVICE_ROLE_KEY;
	if (!secretKey) error(500, "Supabaseの管理キーが設定されていません");
	const adminClient = createClient(PUBLIC_SUPABASE_URL, secretKey);

	// 差し替え後に片付ける古いカバーを決めるため、今の画像の実体を控えておく。
	// cover_url は © が無いと隠れる（migration 136）ので cover_source_url を優先する
	const { data: previousRow, error: previousError } = await adminClient
		.from("anime")
		.select("cover_url,cover_source_url")
		.eq("id", animeId)
		.maybeSingle();
	if (previousError) {
		console.error("anime cover previous url lookup error (animeId=%s):", animeId, previousError);
	}
	const previousCoverUrl = previousRow?.cover_source_url ?? previousRow?.cover_url ?? null;
	const previousObjectName = previousCoverUrl ? coverObjectNameFromUrl(previousCoverUrl) : null;

	// 取り込みスクリプトと同じく内容ハッシュ入りの名前にして、別の画像で上書きしない。
	// 差し替えると URL とサムネイルの名前が変わるので、ブラウザ・CDN に古い画像が残らない
	const digest = await crypto.subtle.digest("SHA-256", arrayBuffer);
	const sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
	const path = uploadedCoverObjectName(animeId, sha256, validated.ext);
	const previousObjects = replacedCoverObjectNames(animeId, previousCoverUrl, path);

	// 同じ内容の再アップロードは同じ名前になるので、上書き（中身は同じ）を許す
	const { error: uploadError } = await supabase.storage.from(ANIME_COVER_BUCKET).upload(path, arrayBuffer, {
		contentType: validated.mime,
		upsert: true,
		cacheControl: COVER_IMMUTABLE_CACHE_SECONDS,
	});

	if (uploadError) {
		console.error("anime cover upload error:", uploadError);
		error(500, "アップロードに失敗しました");
	}

	const {
		data: { publicUrl },
	} = supabase.storage.from(ANIME_COVER_BUCKET).getPublicUrl(path);

	const { data: updatedRow, error: updateError } = await adminClient
		.from("anime")
		.update({ cover_url: publicUrl })
		.eq("id", animeId)
		.select("id,mal_id,cover_url")
		.single();

	if (updateError || !updatedRow) {
		console.error("anime cover_url update error (animeId=%s):", animeId, updateError ?? "no matching row");
		// 同じ内容の再アップロードなら今のカバーと同じファイルなので消さない（今のカバーを確かめられないときも残す）
		if (!previousError && previousObjectName !== path) {
			const { error: deleteError } = await adminClient.storage.from(ANIME_COVER_BUCKET).remove([path]);
			if (deleteError) {
				console.error("anime cover storage cleanup error (path=%s):", path, deleteError);
			}
		}
		error(500, "DBの更新に失敗しました");
	}

	// service-role 経由の更新は capture_anime_manual_source トリガーが発火しない
	// （auth.uid() なし）ため、manual ソースレコードを明示的に残す。これが無いと
	// 次回のカタログ再解決でアップロードしたカバーが取り込み元の画像に戻る。
	const malId = (updatedRow as { mal_id: number | null }).mal_id;
	if (malId != null) {
		const manualSaved = await upsertManualSourceRecord(adminClient, malId, {}, { cover_url: publicUrl });
		if (!manualSaved) {
			// manual レコードが無いと次回のカタログ再解決でカバーが取り込み元へ戻る。
			// 部分更新を成功として返さず、再アップロードを促す。
			error(500, "カバーは保存されましたが保護レコードの保存に失敗しました。もう一度アップロードしてください");
		}
	}

	// 差し替え前のカバーとサムネイルを片付ける（ベストエフォート）。消せなくても新しいカバーは
	// 保存済みなのでアップロードは成功とする。新しいカバーのサムネイルは次回の
	// generate:cover-thumbnails で作られ、それまでは表示側が原寸へフォールバックする
	if (previousObjects.length > 0) {
		try {
			const { error: cleanupError } = await adminClient.storage.from(ANIME_COVER_BUCKET).remove(previousObjects);
			if (cleanupError) {
				console.error("anime cover previous file cleanup error (paths=%o):", previousObjects, cleanupError);
			}
		} catch (cleanupError) {
			console.error("anime cover previous file cleanup error (paths=%o):", previousObjects, cleanupError);
		}
	}

	// © の無い作品は保存しても cover_url が隠れる（migration 136）。表示されない理由を画面で示す
	return json({ url: publicUrl, visible: (updatedRow as { cover_url: string | null }).cover_url !== null });
};
