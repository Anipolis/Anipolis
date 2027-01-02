import { fail, isActionFailure } from "@sveltejs/kit";
import { airingOnAirAt, OPENABLE_WITHOUT_ROOM } from "#lib/episode-room.ts";
import { isPostShortId, isPostUuid } from "#lib/post-id.ts";
import { insertPostWithHashtags } from "#lib/server/actions.ts";
import {
	advanceMylistProgressFromRoom,
	countRoomPosts,
	ensureEpisodeRoom,
	getEpisodeRoomAirings,
	getEpisodeRoomById,
	getEpisodeRoomByNumber,
	getEpisodeRoomPosts,
	getSpecialEpisodeRoom,
} from "#lib/server/queries.ts";
import { roomHashtag, stripTrailingRoomHashtag } from "#lib/server/room-hashtag.ts";
import type { RoomProgressAdvance } from "#lib/types/live-room.ts";
import type { Anime, EpisodeRoom } from "#lib/types.ts";

/**
 * 話数ルーム・特番ルーム（153）のページの共通部分。
 * /rooms/anime/[id]/ep/[n] と /rooms/anime/[id]/sp/[key] が、ルームを解決したあとにこれを使う。
 */

/** 投稿の受付に終わりは無いので、LiveRoomView の締切には十分先の時刻を渡す（総合ロビーと同じ） */
export const NEVER_CLOSES = "9999-12-31T23:59:59.000Z";

/** ?post= で開くとき、指定の投稿の前に読んでおく件数 */
const INITIAL_POST_CONTEXT = 20;

type Supabase = App.Locals["supabase"];
type User = Awaited<ReturnType<App.Locals["safeGetSession"]>>["user"];

/** ルームのページのデータ（LiveRoomData の形）。room が null なら「まだ投稿できない」ページになる */
export async function buildEpisodeRoomPageData(input: {
	supabase: Supabase;
	user: User;
	url: URL;
	anime: Anime;
	room: EpisodeRoom | null;
	/** ルームがまだ無いが、最初の投稿で作れる */
	openable?: boolean;
	title: string;
	episodeNumber: number | null;
}) {
	const { supabase, user, url, anime, room, openable = false, title, episodeNumber } = input;
	const airings = room ? await getEpisodeRoomAirings(supabase, room.id) : [];
	const now = Date.now();
	const liveAiring = airingOnAirAt(airings, now);
	const requestedAiringId = url.searchParams.get("airing");
	const initialAiringId = airings.some((airing) => airing.id === requestedAiringId) ? requestedAiringId : null;
	const firstAiring = airings.find((airing) => airing.airing_kind === "first") ?? airings[0] ?? null;

	const initialAiring = airings.find((airing) => airing.id === initialAiringId) ?? null;
	// ?post= はタイムラインのルームへのリンクから来たとき。このルームの一覧に出る投稿（返信ではない）だけ受け付ける。
	// NanoID（short_id）と旧 UUID の両方を受け付ける（#6）
	const requestedPostId = url.searchParams.get("post");
	const requestedIsUuid = requestedPostId != null && isPostUuid(requestedPostId);
	const requestedIsShortId = requestedPostId != null && isPostShortId(requestedPostId);
	const initialPost =
		room && requestedPostId && (requestedIsUuid || requestedIsShortId)
			? ((
					await supabase
						.from("posts")
						.select("id, created_at")
						.eq(requestedIsUuid ? "id" : ("short_id" as "id"), requestedPostId)
						.eq("episode_room_id", room.id)
						.is("parent_id", null)
						.maybeSingle()
				).data ?? null)
			: null;
	// 読み始める位置: ?post= はその投稿の少し前から、?airing= はその放送枠の開場から、放送中は最新から、それ以外はルームの最初から
	const from = initialPost || initialAiring ? "start" : liveAiring ? "latest" : "start";
	// ?post= は、前の流れも読めるよう、その投稿の少し前から読み始める（さらに前はスクロールで読み足す）
	const contextStart =
		room && initialPost
			? ((
					await supabase
						.from("posts")
						.select("created_at")
						.eq("episode_room_id", room.id)
						.is("parent_id", null)
						.lt("created_at", initialPost.created_at)
						.order("created_at", { ascending: false })
						.order("id", { ascending: false })
						.limit(INITIAL_POST_CONTEXT)
				).data?.at(-1)?.created_at ?? initialPost.created_at)
			: null;
	const since = contextStart ?? initialAiring?.posting_opens_at;
	const [postPage, postCount, olderExists] = await Promise.all([
		room
			? getEpisodeRoomPosts(supabase, room.id, user?.id ?? null, { limit: 100, from, since })
			: Promise.resolve({ posts: [], hasMore: false, oldestCursor: null }),
		room
			? countRoomPosts(supabase, { kind: "episode_room", id: room.id })
			: Promise.resolve({ count: 0, countedAt: new Date().toISOString() }),
		// 放送枠から読み始めたとき、それより前の投稿があるか（「前の投稿を読み込む」を出すか）
		room && since
			? supabase
					.from("posts")
					.select("id")
					.eq("episode_room_id", room.id)
					.is("parent_id", null)
					.lt("created_at", since)
					.limit(1)
					.then(({ data }) => (data ?? []).length > 0)
			: Promise.resolve(false),
	]);
	const posts = postPage.posts;
	// 最新から読んだときは、取得した行（除外前）が上限に達していれば前にも投稿がある
	const hasOlderPosts = since ? olderExists : from === "latest" && postPage.hasMore;

	// 開く時刻が決まっていない話は「まだ投稿できない」状態にする（開場は十分先として渡す）
	const opensAt = room?.opens_at ?? (openable ? OPENABLE_WITHOUT_ROOM : NEVER_CLOSES);
	const scheduledAt = firstAiring?.scheduled_at ?? opensAt;

	return {
		anime,
		room: {
			session_id: room?.id ?? "",
			date: scheduledAt.slice(0, 10),
			kind: "episode_room" as const,
			hashtag: roomHashtag(anime),
			scheduled_at: scheduledAt,
			posting_opens_at: opensAt,
			posting_closes_at: NEVER_CLOSES,
			duration_minutes: firstAiring
				? Math.round((Date.parse(firstAiring.ends_at) - Date.parse(firstAiring.scheduled_at)) / 60_000)
				: null,
			title,
			...(episodeNumber != null ? { episode_number: episodeNumber } : {}),
			opens_at_known: room?.opens_at != null || openable,
			airings,
			initial_airing_id: initialPost ? null : initialAiringId,
			initial_post_id: initialPost?.id ?? null,
			has_older_posts: hasOlderPosts,
			// 前へ読み足す境界（ミュート・ブロックで除外する前の最古の行）
			older_cursor: postPage.oldestCursor,
			post_count: postCount?.count ?? null,
			post_count_at: postCount?.countedAt ?? null,
		},
		posts,
		user,
	};
}

/** 話数ルームを探す。統合済みなら統合先を返す。ページを開くだけではルームを作らない */
export async function findEpisodeRoom(supabase: Supabase, animeId: number, episodeNumber: number) {
	const room = await getEpisodeRoomByNumber(supabase, animeId, episodeNumber);
	if (room?.merged_into) return (await getEpisodeRoomById(supabase, room.merged_into)) ?? room;
	return room;
}

/**
 * ホームなどの投稿欄から話数ルーム・特番ルームへ投稿するときの投稿先。
 * 話のルームがまだ無ければ作る（ルームのページの最初の投稿と同じく、開いてよいかは DB が判断する）
 */
export async function resolveComposerEpisodeRoom(
	supabase: Supabase,
	animeId: number,
	target: { episodeNumber: number } | { specialKey: string },
): Promise<EpisodeRoom | null> {
	if ("specialKey" in target) return getSpecialEpisodeRoom(supabase, animeId, target.specialKey);
	const found = await findEpisodeRoom(supabase, animeId, target.episodeNumber);
	return found ?? (await ensureEpisodeRoom(supabase, animeId, target.episodeNumber));
}

/** ルームに投稿できないときの失敗（無い・統合済み・まだ開いていない）。投稿できるなら null */
export function episodeRoomPostFailure(room: EpisodeRoom | null) {
	if (!room || room.merged_into) return fail(404, { message: "ルームが見つかりません" });
	if (!room.opens_at || Date.parse(room.opens_at) > Date.now()) {
		return fail(403, { message: "まだ放送されていないため、投稿できません" });
	}
	return null;
}

/** ルームへの投稿。ルームが開いていなければ投稿させない。話数ルームなら、マイリストの話数も進める */
export async function createEpisodeRoomPost(input: {
	supabase: Supabase;
	userId: string;
	request: Request;
	anime: Anime;
	room: EpisodeRoom | null;
}) {
	const { supabase, userId, request, anime, room } = input;
	const closed = episodeRoomPostFailure(room);
	if (closed) return closed;
	if (!room) return fail(404, { message: "ルームが見つかりません" });

	const form = await request.formData();
	const rawContent = (form.get("content") as string | null) ?? "";
	const hashtag = roomHashtag(anime);
	const content = stripTrailingRoomHashtag(rawContent, hashtag);
	if (!content) return fail(400, { message: "投稿内容を入力してください" });

	// 放送枠の時間内なら、DB のトリガー（153）が放送枠も補う
	const posted = await insertPostWithHashtags(
		supabase,
		userId,
		content,
		null,
		[],
		anime.id,
		null,
		null,
		null,
		null,
		[hashtag],
		null,
		room.id,
	);
	// 話数を元に戻した人には、同じルームで投稿を続けても進め直さない（keep_progress）
	if (
		isActionFailure(posted) ||
		room.kind !== "episode" ||
		room.episode_number == null ||
		form.has("keep_progress")
	) {
		return posted;
	}
	// 話数を進められなくても投稿は成功のまま
	const advanced = await advanceMylistProgressFromRoom(supabase, Number(anime.id), room.episode_number);
	if (!advanced) return posted;
	const progressAdvance: RoomProgressAdvance = { ...advanced, total: anime.episode_total ?? null };
	return { ...posted, progressAdvance };
}

/** 投稿で進んだマイリストの話数を元に戻す。その後に話数を変えていたら、そちらを優先して何もしない */
export async function undoRoomProgressAdvance(input: {
	supabase: Supabase;
	userId: string;
	request: Request;
	animeId: number;
}) {
	const { supabase, userId, request, animeId } = input;
	const form = await request.formData();
	const from = Number(form.get("from"));
	const to = Number(form.get("to"));
	if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from) {
		return fail(400, { message: "話数が不正です" });
	}
	const { error } = await supabase
		.from("user_anime_list")
		.update({ progress: from })
		.eq("user_id", userId)
		.eq("anime_id", animeId)
		.eq("progress", to);
	if (error) {
		console.error("undoRoomProgressAdvance error:", error);
		return fail(500, { message: "話数を元に戻せませんでした" });
	}
	return { success: true };
}
