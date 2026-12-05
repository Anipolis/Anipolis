import { error, fail, redirect } from "@sveltejs/kit";
import {
	episodeRoomNeighbors,
	episodeRoomPath,
	hasEpisodeRooms,
	listedEpisodeNumbers,
	parseEpisodeNumberParam,
} from "#lib/episode-room.ts";
import { deletePostAction, toggleBookmarkAction, toggleLikeAction, toggleRepostAction } from "#lib/server/actions.ts";
import {
	buildEpisodeRoomPageData,
	createEpisodeRoomPost,
	findEpisodeRoom,
	undoRoomProgressAdvance,
} from "#lib/server/episode-room-page.ts";
import { ensureEpisodeRoom, getAnime, getEpisodeRoomBounds, getEpisodeRoomsOfAnime } from "#lib/server/queries.ts";
import type { Actions, PageServerLoad } from "./$types";

/**
 * 話数ルーム（実況ルームの話数単位化・153）。作品×話数のルームで、投稿の期限は無い。
 * 放送枠（初回・再放送・イベント）はルームの中の区切りとして見出しに使う。
 */

export const load: PageServerLoad = async ({ params, url, locals: { supabase, safeGetSession } }) => {
	const { user } = await safeGetSession();
	const episodeNumber = parseEpisodeNumberParam(params.n);
	if (episodeNumber == null) throw error(404, "ルームが見つかりません");

	const anime = await getAnime(supabase, params.id, user?.id ?? null);
	if (!anime) throw error(404, "アニメが見つかりません");
	const animeId = Number(anime.id);

	// 範囲とルームの一覧は、ルームがまだ無い話の判定と、右のカードの前後の話のリンクに使う
	const [room, bounds, allRooms] = await Promise.all([
		findEpisodeRoom(supabase, animeId, episodeNumber),
		getEpisodeRoomBounds(supabase, animeId),
		getEpisodeRoomsOfAnime(supabase, animeId),
	]);
	if (room && room.kind === "episode" && room.episode_number != null && room.episode_number !== episodeNumber) {
		// 統合先の話数へ（元の URL のクエリは引き継がない）
		redirect(302, episodeRoomPath(animeId, room.episode_number));
	}
	let openable = false;
	if (!room) {
		// ルームがまだ無い話: 範囲内のページだけ出す。開ける話は最初の投稿でルームを作り、それ以外は「まだ投稿できない」
		const season = bounds?.season ?? null;
		const inRange =
			hasEpisodeRooms(anime) &&
			(season
				? episodeNumber >= season.first && episodeNumber <= season.last
				: anime.episode_total == null || episodeNumber <= anime.episode_total);
		if (!inRange) throw error(404, "ルームが見つかりません");
		openable = bounds != null && episodeNumber <= bounds.openableUpTo;
	}

	const page = await buildEpisodeRoomPageData({
		supabase,
		user,
		url,
		anime,
		room,
		openable,
		title: `${anime.title} 第${episodeNumber}話`,
		episodeNumber,
	});
	// 前後の話は作品ページの一覧と同じ話数から選ぶ（統合して消えた話数は飛ばし、話数を超えて実在するルームも含める）。
	// ルームの一覧を取れなかったときは出さない
	const episodeNeighbors = allRooms
		? episodeRoomNeighbors(
				episodeNumber,
				listedEpisodeNumbers({ rooms: allRooms, episodeTotal: anime.episode_total, bounds }),
			)
		: null;
	return { ...page, room: { ...page.room, episode_neighbors: episodeNeighbors } };
};

export const actions: Actions = {
	createPost: async ({ request, params, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });

		const episodeNumber = parseEpisodeNumberParam(params.n);
		const anime = episodeNumber == null ? null : await getAnime(supabase, params.id, user.id);
		if (!anime || episodeNumber == null) return fail(404, { message: "ルームが見つかりません" });

		// 最初の投稿でルームを作る（開いてよいかは DB が判断する）
		const animeId = Number(anime.id);
		const found = await findEpisodeRoom(supabase, animeId, episodeNumber);
		const room = found ?? (await ensureEpisodeRoom(supabase, animeId, episodeNumber));
		return createEpisodeRoomPost({ supabase, userId: user.id, request, anime, room });
	},

	undoProgress: async ({ request, params, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return undoRoomProgressAdvance({ supabase, userId: user.id, request, animeId: Number(params.id) });
	},

	deletePost: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return deletePostAction(request, supabase, user.id);
	},

	like: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return toggleLikeAction(request, supabase, user.id);
	},

	repost: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return toggleRepostAction(request, supabase, user.id);
	},

	bookmark: async ({ request, locals: { supabase, safeGetSession } }) => {
		const { user } = await safeGetSession();
		if (!user) return fail(401, { message: "ログインが必要です" });
		return toggleBookmarkAction(request, supabase, user.id);
	},
};
