import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { EpisodeRoomNeighbors } from "#lib/episode-room.ts";
import type { Anime, Post, RoomAiring, TrendingHashtag } from "#lib/types.ts";

/**
 * LiveRoomView が期待するデータ形状。
 * 放送ルーム（/rooms/anime/[id]/[date], lobby）、話数ルーム（/rooms/anime/[id]/ep/[n]）、イベントルーム（/events/[id]）の
 * どちらのローダーもこの形状に合わせて返す。
 * anime はイベントにアニメが紐づいていない場合 null になりうる。
 */
type RoomRealtimeClient = Pick<SupabaseClient, "channel" | "removeChannel" | "from"> & {
	/** 購読の前に、今のログインのトークンを取り直す */
	realtime: Pick<SupabaseClient["realtime"], "setAuth">;
};

export type LiveRoomData = {
	supabase: RoomRealtimeClient;
	anime: Anime | null;
	room: {
		session_id: string;
		date: string;
		/** episode_room は話数ルーム（153）。session_id にはルーム ID が入る */
		kind: "episode" | "global" | "event" | "episode_room";
		hashtag: string;
		scheduled_at: string;
		posting_opens_at: string;
		posting_closes_at: string;
		duration_minutes: number | null;
		title: string;
		/** 以下は話数ルームだけ */
		episode_number?: number;
		/** 開く時刻が決まっているか（未定の話は「まだ投稿できない」とだけ出す） */
		opens_at_known?: boolean;
		/** ルームの中の放送枠（見出しと開始の線へ飛ぶ操作に使う） */
		airings?: RoomAiring[];
		/** 前後の話（右のカードのリンク）。話数ルーム（/ep/[n]）だけ */
		episode_neighbors?: EpisodeRoomNeighbors | null;
		/** ?airing= で指定された放送枠。最初にその位置を表示する */
		initial_airing_id?: string | null;
		/** ?post= で指定された投稿（タイムラインのルームへのリンクから）。最初にその位置を表示し、少しの間だけ色を付ける */
		initial_post_id?: string | null;
		/** 読み込んだ分より前に投稿があるか（「前の投稿を読み込む」を出す） */
		has_older_posts?: boolean;
		/** 前へ読み足す境界（除外前の最古の行）。表示中の先頭投稿ではなくこれを使う */
		older_cursor?: { createdAt: string; id: string } | null;
		/** ルームの投稿の件数（返信を除く）。取れなかったときは null（画面は読み込んだ件数を出す） */
		post_count?: number | null;
		/** post_count を数えた時刻。これより後に作られた投稿だけを件数に足す */
		post_count_at?: string | null;
	};
	posts: Post[];
	trending: TrendingHashtag[];
	animeTrending: Anime[];
	user: User | null;
};

/** 話数ルームへの投稿で進んだマイリストの話数（188） */
export type RoomProgressAdvance = {
	from: number;
	to: number;
	total: number | null;
};

export type LiveRoomActionData =
	| {
			message?: string;
			success?: boolean;
			postId?: string;
			deleted?: boolean;
			liked?: boolean;
			bookmarked?: boolean;
			reposted?: boolean;
	  }
	| null
	| undefined;
