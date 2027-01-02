import { createServiceRoleClient } from "#lib/server/supabase-admin.ts";
import { type StreamingLink, toStreamingLinks } from "#lib/streaming-services.ts";

/**
 * 作品ページの「配信」に出すリンク（#692）。
 * 表はまとめて取り出せないよう service role だけに開いている（migration 244）ので、1作品分だけをここで読む。
 * 読めなくても作品ページは出す（配信の行が出ないだけ）。
 */
export async function getStreamingLinks(animeId: number): Promise<StreamingLink[]> {
	try {
		const admin = createServiceRoleClient();
		const { data, error } = await admin
			.from("anime_streaming_links")
			.select("links")
			.eq("anime_id", animeId)
			.maybeSingle();
		if (error) throw new Error(error.message);
		return toStreamingLinks(data?.links);
	} catch (cause) {
		console.error("streaming links could not be read:", cause);
		return [];
	}
}
