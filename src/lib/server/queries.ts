import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { isActivityStatus, type MylistActivity } from "#lib/activity.ts";
import { animeCardMeta } from "#lib/anime-labels.ts";
import { groupGenreFilters, translateAnimeGenres } from "#lib/anime-vocabulary.ts";
import { computeBroadcastStatus } from "#lib/broadcast-status.ts";
import { type CollectionKind, type CollectionMembership, isCollectionKind } from "#lib/collections.ts";
import { hasContentWarning } from "#lib/content-warning.ts";
import type { EpisodeRoomBounds } from "#lib/episode-room.ts";
import { exchangeDayStartIso } from "#lib/exchange-limit.ts";
import { toValidExchangeSubjectiveTags } from "#lib/exchange-tags.ts";
import type { TransferEntry } from "#lib/mylist-transfer.ts";
import {
	type ActivityLikeGroup,
	type ActivityLikeRow,
	collapseActivityLikes,
	summarizeActivityLikeGroups,
} from "#lib/notification-groups.ts";
import { isOwnPostImage, postImageMediaUrl } from "#lib/post-image-url.ts";
import {
	ROOM_REMINDER_LOOKBACK_MS,
	type RoomReminder,
	type RoomReminderRow,
	roomSessionKey,
	toActiveRoomReminders,
} from "#lib/room-reminders.ts";
import { getAssuranceLevel, isAdminMfaRequired } from "#lib/server/mfa.ts";
import { signPostImageUrls } from "#lib/server/post-image-signing.ts";
import { buildPostCardSelect, QUOTED_POST_SELECT } from "#lib/server/post-selects.ts";
import { failQuery, logQueryFailure } from "#lib/server/query-failure.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import { isEpisodeSuppressedSnapshot } from "#lib/syobocal-episodes.ts";
import { compareTimelineDesc, type TimelineCursor, timelineCursorFilter } from "#lib/timeline-cursor.ts";
import type {
	Anime,
	AnimeExchangeAnime,
	AnimeExchangeItem,
	AnimeExchangeShare,
	AnimeMute,
	AnimeRelation,
	AnimeResourceLink,
	AnimeStatus,
	BroadcastRoomOverride,
	BroadcastRoomSession,
	BroadcastStatus,
	EpisodeRoom,
	Event,
	EventMute,
	FollowState,
	FollowSuggestion,
	Notification,
	OpenBroadcastRoomSummary,
	Post,
	RawPost,
	ReactionType,
	ReactionUser,
	RoomAiring,
	TrendingHashtag,
	UserAnimeEntry,
} from "#lib/types.ts";
import { toPost } from "#lib/types.ts";
import { isUnwatchedEpisodePost, unwatchedEpisodeCandidateAnimeIds } from "#lib/unwatched-episodes.ts";
import { animeIsScheduledForRoomDate } from "#lib/utils/broadcast-room.ts";
import { escapeIlikePattern } from "#lib/utils/search.ts";

type NotificationActor = {
	username: string;
	display_name: string | null;
	avatar_url: string | null;
};

type NotificationPost = {
	content: string;
	image_urls: string[] | null;
	anime_id: number | null;
	quoted_post_id: string | null;
	exchange_share: unknown | null;
	cw_anime_id: number | null;
	cw_anime: { title: string } | { title: string }[] | null;
};

type NotificationRecommendation = {
	anime_id: number | null;
	anime: { title: string | null; cover_url: string | null; type: string | null; season: string | null } | null;
};

type NotificationBroadcastAnime = {
	id: number;
	title: string | null;
	cover_url: string | null;
};

type NotificationEvent = { id: string; title: string };

type NotificationActivity = { status: string; score: number | null; anime: NotificationBroadcastAnime | null };

type NotificationRow = {
	id: string;
	type: string;
	post_id: string | null;
	anime_recommendation_id: string | null;
	broadcast_anime_id: number | null;
	broadcast_scheduled_at: string | null;
	broadcast_room_date: string | null;
	event_id: string | null;
	read: boolean;
	created_at: string;
	actor: NotificationActor | NotificationActor[] | null;
	post: NotificationPost | NotificationPost[] | null;
	recommendation: NotificationRecommendation | NotificationRecommendation[] | null;
	broadcast_anime: NotificationBroadcastAnime | NotificationBroadcastAnime[] | null;
	event: NotificationEvent | NotificationEvent[] | null;
	activity_id: string | null;
	activity: NotificationActivity | NotificationActivity[] | null;
	collection_id: string | null;
	collection: { title: string } | { title: string }[] | null;
};

type EventRow = Omit<Database["public"]["Tables"]["events"]["Row"], "anime_id" | "updated_at"> & {
	anime_id?: number | null;
	profiles: { username: string; display_name: string | null; avatar_url: string | null } | null;
	anime?: { id: number; title: string; title_en: string | null; cover_url: string | null } | null;
};

type UserAnimeListWithAnimeRow = {
	status: AnimeStatus;
	score: number | null;
	progress: number;
	updated_at: string;
	created_at: string;
	anime: Record<string, unknown> | null;
};
type UserAnimeListWithProfileRow = {
	user_id: string;
	status: AnimeStatus;
	score: number | null;
	progress: number;
	profiles: {
		username: string;
		display_name: string | null;
		avatar_url: string | null;
		bio: string | null;
		list_is_public: boolean;
	};
};

export async function getProfileById(supabase: SupabaseClient<Database>, userId: string) {
	return supabase.from("profiles").select("*").eq("id", userId).maybeSingle();
}

function normalizeScore(score: number | null | undefined): number | null {
	if (score == null || !Number.isFinite(score) || score <= 0) return null;
	return score;
}

/** 自分のマイリストの1件を読む列。見始めた日・見終えた日、見返した回数（251）と、本人だけが読めるメモ（180）も含む */
const OWN_ENTRY_COLUMNS =
	"status, score, progress, updated_at, started_on, finished_on, rewatch_count, note:user_anime_notes(body)";

type OwnEntryRow = {
	status: string;
	score: number | null;
	progress: number;
	updated_at: string;
	started_on: string | null;
	finished_on: string | null;
	rewatch_count: number;
	note: { body: string } | { body: string }[] | null;
};

function toOwnUserAnimeEntry(row: OwnEntryRow): UserAnimeEntry {
	const note = Array.isArray(row.note) ? row.note[0] : row.note;
	return {
		status: row.status as AnimeStatus,
		score: normalizeScore(row.score),
		progress: row.progress,
		updated_at: row.updated_at,
		started_on: row.started_on,
		finished_on: row.finished_on,
		rewatch_count: row.rewatch_count,
		note: note?.body ?? null,
	};
}

function normalizeAverageScore(score: number | null | undefined, count: number | null | undefined): number | null {
	if ((count ?? 0) <= 0) return null;
	return normalizeScore(score);
}

/** 投稿一覧系クエリで共通の SELECT 句 */
const POST_LIST_SELECT = buildPostCardSelect();

export type { TimelineCursor };

/**
 * 次ページのカーソルを、ミュート除外の前に DB から受け取った行から作る。
 * 除外後の件数で「続きあり」を判定すると、ミュートで 1 件でも減ったページは
 * 続きなし扱いになり、ミュートを使うユーザーほど古い投稿へ進めなくなる（#35）。
 * カーソルも除外前の最終行から作り、除外された投稿の分を読み飛ばさない。
 */
export function buildTimelineNextCursor<T>(
	rows: readonly T[],
	limit: number,
	toCursor: (row: T) => TimelineCursor,
): TimelineCursor | null {
	if (rows.length < limit) return null;
	const last = rows[rows.length - 1];
	return last ? toCursor(last) : null;
}

type TimelinePageResult<T> = { posts: T[]; error: unknown | null; nextCursor: TimelineCursor | null };

/**
 * ミュート・ブロックで間引いた結果が少ないページは、続きを取り足して埋める。
 * 50 件取っても数件しか残らないと、ミュートの多い人ほど「さらに読み込む」を何度も押すことになるため。
 * 取り足すのは minVisible 件に届くまで、最大 maxExtraFetches 回。続きの目印は最後に取った分のものを返す。
 * 取り足しで失敗したら、それまでの分と、その時点の目印を返す（続きは次のページで読める）。
 */
export async function fillTimelinePage<T extends { id: string }>(
	fetchPage: (cursor: TimelineCursor | undefined) => Promise<TimelinePageResult<T>>,
	cursor: TimelineCursor | undefined,
	options: { minVisible?: number; maxExtraFetches?: number } = {},
): Promise<TimelinePageResult<T>> {
	const { minVisible = 20, maxExtraFetches = 3 } = options;
	const first = await fetchPage(cursor);
	if (first.error) return first;

	const posts = [...first.posts];
	const seen = new Set(posts.map((post) => post.id));
	let nextCursor = first.nextCursor;
	for (let extra = 0; extra < maxExtraFetches && posts.length < minVisible && nextCursor; extra++) {
		const more = await fetchPage(nextCursor);
		if (more.error) break;
		// フォロー中タブでは、同じ投稿が別の人のリポストとして続きに出ることがある
		for (const post of more.posts) {
			if (seen.has(post.id)) continue;
			seen.add(post.id);
			posts.push(post);
		}
		nextCursor = more.nextCursor;
	}
	return { posts, error: null, nextCursor };
}

/**
 * リクエストスコープのミュート設定キャッシュ。
 *
 * supabase クライアントは `hooks.server.ts` でリクエストごとに新規生成されるため、
 * クライアントオブジェクトをキーにすることで「同一リクエスト内でのみ」設定を共有できる。
 * WeakMap なのでクライアントが GC されればエントリも自動的に解放される。
 *
 * ユーザーのミュート設定はリクエスト内で不変なのに、`enrichPostsWithCounts` が
 * 複数回呼ばれるルート（続きを取り足す fillTimelinePage、リポスト元の読み込みなど）では
 * 毎回 muted_words / anime_mutes を取得し直していた。これをメモ化して 1 回にまとめる。
 */
const muteSettingsCache = new WeakMap<
	object,
	Map<
		string,
		{
			mutedWords?: Promise<string[]>;
			animeMuteIds?: Promise<Set<string>>;
			mutedEventIds?: Promise<Set<string>>;
			blockedUserIds?: Promise<Set<string>>;
			mutedUserIds?: Promise<Set<string>>;
		}
	>
>();

function getMuteCacheEntry(supabase: SupabaseClient<Database>, userId: string) {
	let byUser = muteSettingsCache.get(supabase);
	if (!byUser) {
		byUser = new Map();
		muteSettingsCache.set(supabase, byUser);
	}
	let entry = byUser.get(userId);
	if (!entry) {
		entry = {};
		byUser.set(userId, entry);
	}
	return entry;
}

/** リクエストスコープでメモ化された getMutedWords */
function getMutedWordsCached(supabase: SupabaseClient<Database>, userId: string | null): Promise<string[]> {
	if (!userId) return getMutedWords(supabase, userId);
	const entry = getMuteCacheEntry(supabase, userId);
	if (!entry.mutedWords) entry.mutedWords = getMutedWords(supabase, userId);
	return entry.mutedWords;
}

/** リクエストスコープでメモ化された getActiveAnimeMuteIds */
function getActiveAnimeMuteIdsCached(supabase: SupabaseClient<Database>, userId: string | null): Promise<Set<string>> {
	if (!userId) return getActiveAnimeMuteIds(supabase, userId);
	const entry = getMuteCacheEntry(supabase, userId);
	if (!entry.animeMuteIds) entry.animeMuteIds = getActiveAnimeMuteIds(supabase, userId);
	return entry.animeMuteIds;
}

/** リクエストスコープでメモ化された getMutedEventIds */
function getMutedEventIdsCached(supabase: SupabaseClient<Database>, userId: string | null): Promise<Set<string>> {
	if (!userId) return getMutedEventIds(supabase, userId);
	const entry = getMuteCacheEntry(supabase, userId);
	if (!entry.mutedEventIds) entry.mutedEventIds = getMutedEventIds(supabase, userId);
	return entry.mutedEventIds;
}

/**
 * 自分がブロックした相手と、自分をブロックしている相手の ID。
 *
 * ブロックは双方向に効かせるので、どちらの向きも同じ Set にまとめる。
 * user_blocks の SELECT は自分が作った行だけなので、「自分をブロックしている相手」は
 * is_blocked_between と同じ理由で RLS 越しには読めない。そのため RPC で引く。
 */
export async function getBlockedUserIds(
	supabase: SupabaseClient<Database>,
	userId: string | null,
): Promise<Set<string>> {
	if (!userId) return new Set();
	const { rows, error } = await fetchAllPages<{ user_id: string }>((from, to) =>
		supabase.rpc("get_blocked_user_ids").order("user_id").range(from, to),
	);
	if (error) {
		console.error("getBlockedUserIds error:", error);
		return new Set();
	}
	return new Set(rows.map((row) => row.user_id));
}

/** 1回の取得の件数。本番の API の取得上限（max_rows = 1000）と同じにする */
export const FETCH_ALL_PAGE_SIZE = 1000;

/**
 * 取得上限（max_rows）を超えても全件を読むため、range で区切って最後まで取る（#558）。
 * 並びが毎回同じになるよう、呼び出し側で一意な順序（order）を付けること。
 * 途中で失敗したら、それまでの行と error を返す
 */
export async function fetchAllPages<T>(
	fetchPage: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<{ rows: T[]; error: unknown }> {
	const rows: T[] = [];
	for (let from = 0; ; from += FETCH_ALL_PAGE_SIZE) {
		const { data, error } = await fetchPage(from, from + FETCH_ALL_PAGE_SIZE - 1);
		if (error) return { rows, error };
		const page = (data ?? []) as T[];
		rows.push(...page);
		if (page.length < FETCH_ALL_PAGE_SIZE) return { rows, error: null };
	}
}

/** 自分がブロックした相手の一覧（設定画面用。自分をブロックしている相手は含めない） */
export async function getBlockedProfiles(
	supabase: SupabaseClient<Database>,
	userId: string,
): Promise<(ProfileSummary & { blocked_at: string })[]> {
	type BlockRow = { created_at: string; blocked: ProfileSummary | ProfileSummary[] | null };
	const { rows, error } = await fetchAllPages<BlockRow>((from, to) =>
		supabase
			.from("user_blocks")
			.select(
				"created_at, blocked:profiles!user_blocks_blocked_id_fkey ( id, username, display_name, avatar_url, bio )",
			)
			.eq("blocker_id", userId)
			.order("created_at", { ascending: false })
			.order("blocked_id")
			.range(from, to),
	);

	if (error) {
		console.error("getBlockedProfiles error:", error);
		return [];
	}

	return rows.flatMap((row) => {
		const profile = Array.isArray(row.blocked) ? row.blocked[0] : row.blocked;
		return profile ? [{ ...profile, blocked_at: row.created_at }] : [];
	});
}

/** 自分が相手をブロックしているか（プロフィール画面のメニュー表示用） */
export async function isBlockedByMe(
	supabase: SupabaseClient<Database>,
	userId: string | null,
	targetId: string,
): Promise<boolean> {
	if (!userId || userId === targetId) return false;
	const { data, error } = await supabase
		.from("user_blocks")
		.select("blocked_id")
		.eq("blocker_id", userId)
		.eq("blocked_id", targetId)
		.maybeSingle();
	// 読めなかったのを「ブロックしていない」として出さない（ボタンが逆の状態になる）
	if (error) failQuery("isBlockedByMe", error);
	return data != null;
}

/** リクエストスコープでメモ化された getBlockedUserIds */
function getBlockedUserIdsCached(supabase: SupabaseClient<Database>, userId: string | null): Promise<Set<string>> {
	if (!userId) return Promise.resolve(new Set<string>());
	const entry = getMuteCacheEntry(supabase, userId);
	if (!entry.blockedUserIds) entry.blockedUserIds = getBlockedUserIds(supabase, userId);
	return entry.blockedUserIds;
}

/** 自分がミュートした相手の ID（191）。ミュートは片方向なので、相手からのミュートは関係ない */
export async function getMutedUserIds(supabase: SupabaseClient<Database>, userId: string | null): Promise<Set<string>> {
	if (!userId) return new Set();
	const { rows, error } = await fetchAllPages<{ muted_id: string }>((from, to) =>
		supabase.from("user_mutes").select("muted_id").eq("muter_id", userId).order("muted_id").range(from, to),
	);
	if (error) {
		console.error("getMutedUserIds error:", error);
		return new Set();
	}
	return new Set(rows.map((row) => row.muted_id));
}

/** 自分がミュートした相手の一覧（設定画面用） */
export async function getMutedProfiles(
	supabase: SupabaseClient<Database>,
	userId: string,
): Promise<(ProfileSummary & { muted_at: string })[]> {
	type MuteRow = { created_at: string; muted: ProfileSummary | ProfileSummary[] | null };
	const { rows, error } = await fetchAllPages<MuteRow>((from, to) =>
		supabase
			.from("user_mutes")
			.select(
				"created_at, muted:profiles!user_mutes_muted_id_fkey ( id, username, display_name, avatar_url, bio )",
			)
			.eq("muter_id", userId)
			.order("created_at", { ascending: false })
			.order("muted_id")
			.range(from, to),
	);

	if (error) {
		console.error("getMutedProfiles error:", error);
		return [];
	}

	return rows.flatMap((row) => {
		const profile = Array.isArray(row.muted) ? row.muted[0] : row.muted;
		return profile ? [{ ...profile, muted_at: row.created_at }] : [];
	});
}

/** 自分が相手をミュートしているか（プロフィール画面のメニュー表示用） */
export async function isMutedByMe(
	supabase: SupabaseClient<Database>,
	userId: string | null,
	targetId: string,
): Promise<boolean> {
	if (!userId || userId === targetId) return false;
	const { data, error } = await supabase
		.from("user_mutes")
		.select("muted_id")
		.eq("muter_id", userId)
		.eq("muted_id", targetId)
		.maybeSingle();
	if (error) failQuery("isMutedByMe", error);
	return data != null;
}

/** リクエストスコープでメモ化された getMutedUserIds */
function getMutedUserIdsCached(supabase: SupabaseClient<Database>, userId: string | null): Promise<Set<string>> {
	if (!userId) return Promise.resolve(new Set<string>());
	const entry = getMuteCacheEntry(supabase, userId);
	if (!entry.mutedUserIds) entry.mutedUserIds = getMutedUserIds(supabase, userId);
	return entry.mutedUserIds;
}

/**
 * まだ見ていない話数の実況を隠す設定（222）がオンのとき、渡した作品のうち対象の作品と
 * 「ここまで見た」通算の話数を返す。設定がオフ・対象なし・取れなかったときは空（何も隠さない）
 */
async function getUnwatchedEpisodeLimits(
	supabase: SupabaseClient<Database>,
	animeIds: number[],
): Promise<Map<string, number>> {
	const limits = new Map<string, number>();
	if (animeIds.length === 0) return limits;
	const { data, error } = await supabase.rpc("get_unwatched_episode_limits", {
		p_anime_ids: animeIds,
	});
	if (error) {
		logQueryFailure("getUnwatchedEpisodeLimits", error);
		return limits;
	}
	for (const row of data ?? []) limits.set(String(row.anime_id), row.watched_through);
	return limits;
}

/** まだ見ていない話数の実況を隠す設定（222）がオンか。行が無ければオフ */
export async function getHideUnwatchedEpisodes(supabase: SupabaseClient<Database>, userId: string): Promise<boolean> {
	const { data, error } = await supabase
		.from("user_timeline_settings")
		.select("hide_unwatched_episodes")
		.eq("user_id", userId)
		.maybeSingle();
	if (error) logQueryFailure("getHideUnwatchedEpisodes", error);
	return data?.hide_unwatched_episodes ?? false;
}

/**
 * rawPost 配列に like_count / repost_count / reply_count / liked_by_me / reposted_by_me を付加して
 * Post[] に変換する共通ヘルパー。
 * 全ルートサーバー（タイムライン・プロフィール・ハッシュタグ・検索・詳細）で使い回す。
 */
/** get_post_counts（121）に一度に渡せる投稿 ID の上限。超えると RPC 全体が例外になる */
const POST_COUNTS_RPC_MAX_IDS = 200;

type PostCountsRow = Database["public"]["Functions"]["get_post_counts"]["Returns"][number];

/**
 * 投稿の件数と自分の反応を、RPC の上限（200件）ごとに分けて取る（#323）。
 * 以前は全件を1回で渡していたため、返信が多い投稿詳細（本投稿＋親＋返信で200件超）では
 * RPC 全体が失敗し、件数が0・いいね済みも「未操作」に見えていた（押すと意図と逆の操作になる）。
 * 一時的な失敗は1回だけやり直し、それでも失敗した分はログに残して failed で知らせる。
 * get_post_counts は呼び出し元が閲覧できる投稿の行だけを返す（削除・非表示・ブロックは含まれない）。
 */
async function fetchPostCountsById(
	supabase: SupabaseClient<Database>,
	postIds: string[],
	userId: string | null,
): Promise<{ counts: Map<string, PostCountsRow>; failed: boolean }> {
	const chunks: string[][] = [];
	for (let start = 0; start < postIds.length; start += POST_COUNTS_RPC_MAX_IDS) {
		chunks.push(postIds.slice(start, start + POST_COUNTS_RPC_MAX_IDS));
	}
	const fetchChunk = (ids: string[]) =>
		supabase.rpc("get_post_counts", { p_post_ids: ids, ...(userId ? { p_user_id: userId } : {}) });

	let failed = false;
	const results = await Promise.all(
		chunks.map(async (ids) => {
			let result = await fetchChunk(ids);
			if (result.error) result = await fetchChunk(ids);
			if (result.error) {
				console.error("get_post_counts failed:", result.error);
				failed = true;
			}
			return result.data ?? [];
		}),
	);
	return { counts: new Map(results.flat().map((row) => [row.post_id, row])), failed };
}

export async function enrichPostsWithCounts(
	supabase: SupabaseClient<Database>,
	rawPosts: RawPost[],
	userId: string | null,
	options: {
		includeMutedRoomPosts?: boolean;
		/** ミュート中でも見せる相手（その人のプロフィール・その人の投稿を直接開いたとき） */
		showMutedUserId?: string;
		/** アカウントのミュートを効かせない（自分のブックマーク・いいねの一覧） */
		includeMutedUsers?: boolean;
	} = {},
): Promise<Post[]> {
	if (rawPosts.length === 0) return [];

	const mutedWordsPromise = getMutedWordsCached(supabase, userId);
	const mutedRoomAnimeIdsPromise = options.includeMutedRoomPosts
		? Promise.resolve(new Set<string>())
		: getActiveAnimeMuteIdsCached(supabase, userId);
	// イベントルーム内部（includeMutedRoomPosts）ではミュートを適用しない（明示的に入室しているため）
	const mutedEventIdsPromise = options.includeMutedRoomPosts
		? Promise.resolve(new Set<string>())
		: getMutedEventIdsCached(supabase, userId);
	// ブロックは入室中のルームでも解除しない（ミュートと違い、相手を避けるための機能）
	const blockedUserIdsPromise = getBlockedUserIdsCached(supabase, userId);
	// アカウントのミュート（191）は入室中のルームでも効かせる（作品ではなく人を避ける設定のため）
	const mutedUserIdsPromise = options.includeMutedUsers
		? Promise.resolve(new Set<string>())
		: getMutedUserIdsCached(supabase, userId);

	const quotedPostIds = [...new Set(rawPosts.map((p) => p.quoted_post_id).filter(Boolean))] as string[];
	const quotedPostMap = new Map<string, QuotedPostRawFields>();
	if (quotedPostIds.length > 0) {
		const { data: quotedRaw } = await supabase.from("posts").select(QUOTED_POST_SELECT).in("id", quotedPostIds);
		for (const qp of (quotedRaw ?? []) as unknown as QuotedPostRawFields[]) {
			quotedPostMap.set(qp.id, { ...qp, image_urls: quotedPostImageUrls(qp) });
		}
	}

	for (const raw of rawPosts) {
		if (raw.quoted_post_id && quotedPostMap.has(raw.quoted_post_id)) {
			const quotedPost = quotedPostMap.get(raw.quoted_post_id);
			if (quotedPost) raw.quoted_post = [quotedPost];
		}
	}

	// まだ見ていない話数の実況（222）。入室中のルームと、自分のブックマーク・いいねの一覧では隠さない。
	// 引用枠の中身も確かめるので、引用元を取ったあとに問い合わせる
	const unwatchedLimitsPromise =
		userId && !options.includeMutedRoomPosts && !options.includeMutedUsers
			? getUnwatchedEpisodeLimits(
					supabase,
					unwatchedEpisodeCandidateAnimeIds([...rawPosts, ...quotedPostMap.values()], userId),
				)
			: Promise.resolve(new Map<string, number>());

	const [mutedWords, mutedRoomAnimeIds, mutedEventIds, blockedUserIds, mutedUserIds, unwatchedLimits] =
		await Promise.all([
			mutedWordsPromise,
			mutedRoomAnimeIdsPromise,
			mutedEventIdsPromise,
			blockedUserIdsPromise,
			mutedUserIdsPromise,
			unwatchedLimitsPromise,
		]);
	// キャッシュの Set は同じリクエストの他の一覧でも使うので、書き換えずに写して外す
	const hiddenAuthorIds = options.showMutedUserId
		? new Set([...mutedUserIds].filter((id) => id !== options.showMutedUserId))
		: mutedUserIds;

	// 引用先がブロック相手なら引用枠を落とす（本文だけ残す）
	if (blockedUserIds.size > 0) {
		for (const raw of rawPosts) {
			const quoted = Array.isArray(raw.quoted_post) ? raw.quoted_post[0] : raw.quoted_post;
			if (quoted && blockedUserIds.has(quoted.user_id)) raw.quoted_post = null;
		}
	}

	// 引用先がまだ見ていない話数の実況なら、引用枠を落とす（引用した投稿の本文だけ残す）
	if (unwatchedLimits.size > 0) {
		for (const raw of rawPosts) {
			const quoted = Array.isArray(raw.quoted_post) ? raw.quoted_post[0] : raw.quoted_post;
			if (quoted && isUnwatchedEpisodePost(quoted, unwatchedLimits, userId)) raw.quoted_post = null;
		}
	}

	const visibleRawPosts = rawPosts.filter(
		(post) =>
			!blockedUserIds.has(post.user_id) &&
			// ミュートした人の投稿と、ミュートした人のリポストは出さない
			!hiddenAuthorIds.has(post.user_id) &&
			!(post.repost_context && hiddenAuthorIds.has(post.repost_context.user_id)) &&
			!(mutedWords.length > 0 && containsMutedWord(post, mutedWords)) &&
			!(
				// 実況の投稿（放送枠、または放送時間外の話数ルーム）は作品ミュートで隠す
				(post.broadcast_room_session_id || post.episode_room_id) &&
				post.anime_id != null &&
				mutedRoomAnimeIds.has(String(post.anime_id))
			) &&
			!(post.event_id != null && mutedEventIds.has(String(post.event_id))) &&
			!isUnwatchedEpisodePost(post, unwatchedLimits, userId),
	);

	if (visibleRawPosts.length === 0) return [];

	const postIds = visibleRawPosts.map((p) => p.id as string);

	// ── 件数＋自分のリアクション有無を RPC で取得（DB往復 4→1）──────
	// get_post_counts は like/repost/reply の件数に加え、
	// liked_by_me / reposted_by_me / bookmarked_by_me を1クエリで返す。
	// p_user_id が NULL（未ログイン）の場合は各 *_by_me が全て false になる。
	const { counts: countsByPostId } = await fetchPostCountsById(supabase, postIds, userId);

	// ── アニメ引用のカードに出す平均スコアを一括取得（一覧カード・作品ページと同じ anime_top_rated）──
	const animeIds = Array.from(new Set(visibleRawPosts.map((p) => p.anime_id).filter((n): n is number => n != null)));
	const avgScoreMap = new Map<string, number | null>();
	if (animeIds.length > 0) {
		const { data: rows, error } = await supabase
			.from("anime_top_rated")
			.select("anime_id, avg_score, score_count")
			.in("anime_id", animeIds);
		if (error) console.error("[enrichPostsWithCounts] avg score", error);
		for (const row of rows ?? []) {
			avgScoreMap.set(
				String(row.anime_id),
				normalizeAverageScore(Number(row.avg_score ?? 0), Number(row.score_count ?? 0)),
			);
		}
	}

	// 投稿画像は非公開（166）。ここに来るのは RLS で読めた投稿だけなので、その投稿者自身の画像にだけ
	// 期限付きの URL を発行して差し替える（#316）。他人の画像を参照している投稿からは出さない
	// 引用枠の画像（#290）も同じく発行する。引用元も RLS で読めたものだけで、投稿者自身の画像に絞ってある
	const imageUrls = visibleRawPosts.flatMap((raw) => [
		...(raw.image_urls ?? []).filter((url) => isOwnPostImage(url, raw.user_id)),
		...(firstQuotedPost(raw)?.image_urls ?? []),
	]);
	const signedImageUrls = imageUrls.length > 0 ? await signPostImageUrls(imageUrls) : new Map<string, string>();

	return visibleRawPosts.map((raw) => {
		const post = toPost(raw, {
			like_count: countsByPostId.get(raw["id"])?.like_count ?? 0,
			repost_count: countsByPostId.get(raw["id"])?.repost_count ?? 0,
			reply_count: countsByPostId.get(raw["id"])?.reply_count ?? 0,
			liked_by_me: countsByPostId.get(raw["id"])?.liked_by_me ?? false,
			reposted_by_me: countsByPostId.get(raw["id"])?.reposted_by_me ?? false,
			quoted_by_me: countsByPostId.get(raw["id"])?.quoted_by_me ?? false,
			bookmarked_by_me: countsByPostId.get(raw["id"])?.bookmarked_by_me ?? false,
		});
		if (post.anime_quote && post.anime_id) {
			post.anime_quote.avg_score = avgScoreMap.get(post.anime_id) ?? null;
		}
		if (post.image_urls.length > 0) {
			post.image_urls = post.image_urls
				.filter((url) => isOwnPostImage(url, raw.user_id))
				.map((url) => signedImageUrls.get(url) ?? postImageMediaUrl(url));
		}
		if (post.quoted_post && post.quoted_post.image_urls.length > 0) {
			post.quoted_post.image_urls = post.quoted_post.image_urls.map(
				(url) => signedImageUrls.get(url) ?? postImageMediaUrl(url),
			);
		}
		return post;
	});
}

export async function getHomeTimelinePosts(
	supabase: SupabaseClient<Database>,
	userId: string | null,
	options: { limit?: number; select?: string; cursor?: TimelineCursor } = {},
): Promise<{ posts: Post[]; error: unknown | null; nextCursor: TimelineCursor | null }> {
	const limit = options.limit ?? 50;
	const select = options.select ?? POST_LIST_SELECT;
	let query = supabase
		.from("posts")
		.select(select)
		.is("parent_id", null)
		.order("created_at", { ascending: false })
		.order("id", { ascending: false })
		.limit(limit);

	if (options.cursor) {
		const { createdAt, id } = options.cursor;
		query = query.or(`created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lt.${id})`);
	}

	const { data, error } = await query;
	if (error) return { posts: [], error, nextCursor: null };
	const rawPosts = (data ?? []) as unknown as RawPost[];
	const nextCursor = buildTimelineNextCursor(rawPosts, limit, (row) => ({ createdAt: row.created_at, id: row.id }));
	return { posts: await enrichPostsWithCounts(supabase, rawPosts, userId), error: null, nextCursor };
}

export async function getMutedWords(supabase: SupabaseClient<Database>, userId: string | null): Promise<string[]> {
	if (!userId) return [];
	const { data, error } = await supabase
		.from("muted_words")
		.select("word")
		.eq("user_id", userId)
		.order("created_at", { ascending: false });
	// 読めなくてもページは出す（ミュートは本人の好みの設定）。ただし黙って空にせず、ログに残す
	if (error) logQueryFailure("getMutedWords", error);
	return (data ?? []).map((row) => normalizeMutedWord(row.word)).filter((word) => word.length > 0);
}

export async function getMutedWordRows(supabase: SupabaseClient<Database>, userId: string) {
	const { data } = await supabase
		.from("muted_words")
		.select("id, word, created_at")
		.eq("user_id", userId)
		.order("created_at", { ascending: false });
	return data ?? [];
}

export async function getProfileIdByUsername(
	supabase: SupabaseClient<Database>,
	username: string,
): Promise<string | null> {
	const { data } = await supabase.from("profiles").select("id").eq("username", username).maybeSingle();
	return data?.id ?? null;
}

/** 退会したアカウントのユーザー名を保留していることを示す DB のエラー（150 の enforce_username_not_held） */
export const USERNAME_HELD_ERROR_MESSAGE = "username is held after account deletion";
export const USERNAME_HELD_USER_MESSAGE = "退会したアカウントのユーザー名は、退会から30日間は使えません";

/**
 * ユーザー名を新しく使えるか（使用中でも、退会から30日以内の保留中でもない）。
 * 保留中の名前は profiles を見ても分からないので RPC で確かめる（150）。
 * RPC が失敗したときは、従来どおり使用中かどうかだけで判定する（最終的には DB のトリガーが拒否する）。
 */
export async function isUsernameAvailable(supabase: SupabaseClient<Database>, username: string): Promise<boolean> {
	const { data, error } = await supabase.rpc("is_username_available", { p_username: username });
	if (!error) return data === true;
	console.error("isUsernameAvailable error:", error);
	return (await getProfileIdByUsername(supabase, username)) === null;
}

/** 引用枠に出せる画像の上限（投稿に付けられる枚数と同じ） */
const MAX_QUOTED_POST_IMAGES = 4;

function firstQuotedPost(post: RawPost) {
	return (Array.isArray(post.quoted_post) ? post.quoted_post[0] : post.quoted_post) ?? null;
}

/**
 * 引用枠に出す引用元の画像（#290）。
 * - 引用元に CW があれば出さない。引用枠では CW を開けない（元の投稿を開いて展開する）ので、URL もページに渡さない
 * - 引用元の投稿者自身の画像だけにする（本体の投稿と同じ。他人の画像を経由して取得させない、PR #380）
 */
export function quotedPostImageUrls(
	quoted: Pick<QuotedPostRawFields, "user_id" | "image_urls" | "cw_anime_id" | "cw_anime">,
): string[] {
	const cwAnime = Array.isArray(quoted.cw_anime) ? (quoted.cw_anime[0] ?? null) : (quoted.cw_anime ?? null);
	if (hasContentWarning({ cw_anime_id: quoted.cw_anime_id ?? null, cw_anime: cwAnime })) return [];
	return (quoted.image_urls ?? [])
		.filter((url) => isOwnPostImage(url, quoted.user_id))
		.slice(0, MAX_QUOTED_POST_IMAGES);
}

type QuotedPostRawFields = NonNullable<RawPost["quoted_post"]>[number];

function containsMutedWord(post: RawPost, mutedWords: string[]): boolean {
	const quotedPost = firstQuotedPost(post);
	const quotedAnime = Array.isArray(quotedPost?.anime) ? quotedPost.anime[0] : quotedPost?.anime;
	const searchableText = [
		post.content,
		quotedPost?.content ?? "",
		// 引用枠に出す引用元の作品名も、本体の作品名と同じく見る（#290）
		quotedAnime?.title ?? "",
		post.anime?.title ?? "",
		...(post.post_hashtags ?? []).map((ph) => ph.hashtags?.name ?? ""),
	]
		.join("\n")
		.toLocaleLowerCase();

	return mutedWords.some((word) => searchableText.includes(word));
}

function normalizeMutedWord(word: string): string {
	return word.trim().toLocaleLowerCase();
}

/** 通知一覧の1ページの件数（#249） */
export const NOTIFICATION_PAGE_SIZE = 50;

export type NotificationPage = { notifications: Notification[]; nextCursor: TimelineCursor | null };

/**
 * 通知一覧を、新しい順に1ページずつ返す（actor プロフィールと投稿内容を JOIN して返す）。
 * 並びは（created_at, id）の降順に固定し、続きは cursor（その行より前）で読む（#249）。
 * types は通知の種類の組（＝カテゴリ）。カーソルは同じ types の一覧の中でだけ意味を持つ。
 *
 * ページの件数がぶれないように、間引きはすべて DB の側で LIMIT より前に効かせる:
 *   * ミュート・ブロック相手からの通知（ブロック前に作られた行も含む）は RLS（206）で読めない（#558）
 *   * 削除された投稿への通知は FK の ON DELETE CASCADE で消える
 *   * 非表示・非公開で読めない投稿への通知は、行は残して「削除された投稿」として出す（post_available）
 * アプリでは行を捨てないので、取り足しのループは要らない。続きの有無は limit + 1 件目があるかで決め、
 * ちょうど limit 件で終わるときに空の「続き」を出さない。
 */
export async function getNotificationPage(
	supabase: SupabaseClient<Database>,
	userId: string,
	options: { types?: readonly string[]; cursor?: TimelineCursor | undefined; limit?: number } = {},
): Promise<NotificationPage> {
	const { types, cursor, limit = NOTIFICATION_PAGE_SIZE } = options;
	let query = supabase
		.from("notifications")
		.select(`
            id,
            type,
            post_id,
            anime_recommendation_id,
            broadcast_anime_id,
            broadcast_scheduled_at,
            broadcast_room_date,
            event_id,
            activity_id,
            collection_id,
            read,
            created_at,
            actor:profiles!notifications_actor_id_fkey (
                username,
                display_name,
                avatar_url
            ),
            post:posts!notifications_post_id_fkey (
                content,
                image_urls,
                anime_id,
                quoted_post_id,
                exchange_share,
                cw_anime_id,
                cw_anime:anime!posts_cw_anime_id_fkey ( title )
            ),
            recommendation:anime_recommendations!notifications_anime_recommendation_id_fkey (
                anime_id,
                anime:anime_recommendations_anime_id_fkey (
                    title,
                    cover_url,
                    type,
                    season
                )
            ),
            broadcast_anime:anime!notifications_broadcast_anime_id_fkey (
                id,
                title,
                cover_url
            ),
            event:events!notifications_event_id_fkey (
                id,
                title
            ),
            activity:mylist_activities!notifications_activity_id_fkey (
                status,
                score,
                anime:anime!mylist_activities_anime_id_fkey (
                    id,
                    title,
                    cover_url
                )
            ),
            collection:user_collections!notifications_collection_id_fkey ( title )
        `)
		.eq("recipient_id", userId)
		.order("created_at", { ascending: false })
		.order("id", { ascending: false })
		.limit(limit + 1);

	if (types && types.length > 0) {
		query = query.in("type", types as string[]);
	}
	if (cursor) {
		// lte で (recipient_id, created_at DESC) のインデックス（054）を目印の時刻までの範囲に絞り、
		// 同じ時刻の行は or の id.lt で区切る（同じ時刻の行は少ないので、id での並べ替えは軽い）
		query = query.lte("created_at", cursor.createdAt).or(timelineCursorFilter(cursor, "id"));
	}

	const { data, error } = await query;

	// 取得の失敗を「通知はありません」と見せない（#262）
	if (error) failQuery("getNotificationPage", error);
	const rows = (data ?? []) as unknown as NotificationRow[];
	const pageRows = rows.slice(0, limit);
	const last = pageRows[pageRows.length - 1];
	const nextCursor = rows.length > limit && last ? { createdAt: last.created_at, id: last.id } : null;

	return { notifications: pageRows.map(toNotification), nextCursor };
}

/** まとめを取り足すのは、表示する通知がこの件数に届くまで（#664） */
const NOTIFICATION_FEED_MIN_VISIBLE = 20;
const NOTIFICATION_FEED_MAX_EXTRA_FETCHES = 3;
/** まとめのために記録へのいいねを読むときの、1回の件数（本番の max_rows と同じ）と回数の上限 */
const ACTIVITY_LIKE_GROUP_CHUNK_SIZE = 1000;
const ACTIVITY_LIKE_GROUP_MAX_CHUNKS = 20;

/**
 * 通知のページに出てきた記録（mylist_activities）へのいいねを、ページをまたいで全部読み、
 * 記録ごとに一番新しい通知といいねした人の数を出す（#664）。ミュート・ブロック相手の通知は RLS で読めないので数えない。
 * 読めなかったときは空を返す（そのページの中でまとめる。まとめが少しずれるだけなので、通知の一覧は止めない）
 */
async function getActivityLikeGroups(
	supabase: SupabaseClient<Database>,
	userId: string,
	activityIds: readonly string[],
): Promise<Map<string, ActivityLikeGroup>> {
	if (activityIds.length === 0) return new Map();
	// 本番の PostgREST は1回の取得を max_rows（1000 件）で打ち切るので、（created_at, id）の決まった順に
	// 1000 件ずつ読み進めて全員を数える（Codex レビュー）。読む途中で新しい通知が入って同じ行を2回読んでも、
	// 人数は actor_id で数えるので増えない。いいねが極端に多い記録で止まらないよう、読むのは最大 20 回まで
	const rows: ActivityLikeRow[] = [];
	for (let chunk = 0; chunk < ACTIVITY_LIKE_GROUP_MAX_CHUNKS; chunk++) {
		const from = chunk * ACTIVITY_LIKE_GROUP_CHUNK_SIZE;
		const { data, error } = await supabase
			.from("notifications")
			.select("id, activity_id, actor_id")
			.eq("recipient_id", userId)
			.eq("type", "activity_like")
			.in("activity_id", activityIds as string[])
			.order("created_at", { ascending: false })
			.order("id", { ascending: false })
			.range(from, from + ACTIVITY_LIKE_GROUP_CHUNK_SIZE - 1);
		if (error) {
			// 途中までの人数で出すと少なく見えるので、まとめを諦めてそのページの中でまとめる
			logQueryFailure("getActivityLikeGroups", error);
			return new Map();
		}
		const chunkRows = (data ?? []) as ActivityLikeRow[];
		rows.push(...chunkRows);
		if (chunkRows.length < ACTIVITY_LIKE_GROUP_CHUNK_SIZE) break;
	}
	return summarizeActivityLikeGroups(rows);
}

/**
 * 通知のページ（getNotificationPage）を、アクティビティへのいいねをまとめた形で返す（#664）。
 * 同じ記録へのいいねは一番新しい通知の位置に1件だけ出し、それより古いいいねは出さないので、ページの表示が
 * 少なくなることがある。表示が NOTIFICATION_FEED_MIN_VISIBLE 件に届かなければ、続きを最大
 * NOTIFICATION_FEED_MAX_EXTRA_FETCHES 回取り足す。続きの目印は最後に読んだページのもの。
 */
export async function getNotificationFeedPage(
	supabase: SupabaseClient<Database>,
	userId: string,
	options: { types?: readonly string[]; cursor?: TimelineCursor | undefined } = {},
): Promise<NotificationPage> {
	const notifications: Notification[] = [];
	let cursor = options.cursor;
	let nextCursor: TimelineCursor | null = null;
	for (let fetches = 0; fetches <= NOTIFICATION_FEED_MAX_EXTRA_FETCHES; fetches++) {
		const page = await getNotificationPage(supabase, userId, {
			...(options.types ? { types: options.types } : {}),
			cursor,
		});
		const activityIds = [
			...new Set(
				page.notifications.flatMap((notif) =>
					notif.type === "activity_like" && notif.activity_id ? [notif.activity_id] : [],
				),
			),
		];
		const groups = await getActivityLikeGroups(supabase, userId, activityIds);
		notifications.push(...collapseActivityLikes(page.notifications, groups));
		nextCursor = page.nextCursor;
		if (notifications.length >= NOTIFICATION_FEED_MIN_VISIBLE || !nextCursor) break;
		cursor = nextCursor;
	}
	return { notifications, nextCursor };
}

function toNotification(row: NotificationRow): Notification {
	const actor = Array.isArray(row.actor) ? row.actor[0] : row.actor;
	const post = Array.isArray(row.post) ? row.post[0] : row.post;
	const recommendation = Array.isArray(row.recommendation) ? row.recommendation[0] : row.recommendation;
	const broadcastAnime = Array.isArray(row.broadcast_anime) ? row.broadcast_anime[0] : row.broadcast_anime;
	const event = Array.isArray(row.event) ? row.event[0] : row.event;
	const activity = Array.isArray(row.activity) ? row.activity[0] : row.activity;
	const collection = Array.isArray(row.collection) ? row.collection[0] : row.collection;
	return {
		id: row["id"],
		type: row.type as Notification["type"],
		post_id: row.post_id,
		anime_recommendation_id: row.anime_recommendation_id,
		broadcast_anime_id: row.broadcast_anime_id != null ? String(row.broadcast_anime_id) : null,
		broadcast_scheduled_at: row.broadcast_scheduled_at,
		broadcast_room_date: row.broadcast_room_date,
		read: row.read,
		created_at: row.created_at,
		actor_username: actor?.username ?? "unknown",
		actor_display_name: actor?.display_name ?? null,
		actor_avatar_url: actor?.avatar_url ?? null,
		post_content: post?.content ?? "",
		// post_id があるのに JOIN 結果が無い = 削除済み（または RLS で見えない）投稿
		post_available: post != null,
		post_image_count: post?.image_urls?.length ?? 0,
		post_has_anime_quote: post?.anime_id != null,
		post_has_quoted_post: post?.quoted_post_id != null,
		post_has_exchange_share: post?.exchange_share != null,
		post_cw_anime_id: post?.cw_anime_id != null ? String(post.cw_anime_id) : null,
		post_cw_anime_title: (Array.isArray(post?.cw_anime) ? post.cw_anime[0] : post?.cw_anime)?.title ?? null,
		recommendation_anime_id: recommendation?.anime_id != null ? String(recommendation.anime_id) : null,
		recommendation_anime_title: recommendation?.anime?.title ?? null,
		recommendation_anime_cover_url: recommendation?.anime?.cover_url ?? null,
		recommendation_anime_meta: recommendation?.anime ? animeCardMeta(recommendation.anime) : "",
		broadcast_anime_title: broadcastAnime?.title ?? null,
		broadcast_anime_cover_url: broadcastAnime?.cover_url ?? null,
		event_id: row.event_id,
		event_title: event?.title ?? null,
		activity_id: row.activity_id,
		activity_status: isActivityStatus(activity?.status) ? activity.status : null,
		activity_score: activity?.score ?? null,
		activity_anime_id: activity?.anime ? String(activity.anime.id) : null,
		activity_anime_title: activity?.anime?.title ?? null,
		activity_anime_cover_url: activity?.anime?.cover_url ?? null,
		collection_id: row.collection_id,
		collection_title: collection?.title ?? null,
	};
}

/**
 * 未読通知数を返す（ナビゲーションバッジ用）
 */
export async function getUnreadNotificationCount(supabase: SupabaseClient<Database>, userId: string): Promise<number> {
	// ミュート・ブロックした相手からの通知は一覧に出さないので、未読にも数えない。
	// 絞り込みは notifications の RLS（206）が行う（#558）
	const { count } = await supabase
		.from("notifications")
		.select("id", { count: "exact", head: true })
		.eq("recipient_id", userId)
		.eq("read", false)
		// 181 より前のマイリスト通知（フォロー中の人の動き）は、もう画面に出さないので数えない。
		// 放送前のお知らせ（broadcast）は通知ではなくカレンダーに出すので数えない
		.not("type", "in", "(broadcast,mylist_status)");

	return count ?? 0;
}

/**
 * 放送がまだ終わっていない「もうすぐ始まる」お知らせ（カレンダーの上と小さな表示に出す）。
 * 取れなかったときは空にする（お知らせが出ないだけで、ページは開ける）
 */
export async function getActiveRoomReminders(
	supabase: SupabaseClient<Database>,
	userId: string,
	now = new Date(),
): Promise<RoomReminder[]> {
	const { data, error } = await supabase
		.from("notifications")
		.select(`
            id,
            read,
            created_at,
            broadcast_anime_id,
            broadcast_scheduled_at,
            broadcast_room_date,
            event_id,
            broadcast_anime:anime!notifications_broadcast_anime_id_fkey ( title, cover_url, broadcast_duration_minutes ),
            event:events!notifications_event_id_fkey ( title, duration_minutes )
        `)
		.eq("recipient_id", userId)
		.eq("type", "broadcast" as never)
		.gte("broadcast_scheduled_at", new Date(now.getTime() - ROOM_REMINDER_LOOKBACK_MS).toISOString())
		.order("created_at", { ascending: false })
		// 終わった放送は読んだあとで外すので、上限は1日に鳴る数より十分大きく取る
		// （ここで切ると、前に鳴った長いイベントのお知らせが新しい分に押し出される）
		.limit(200);
	if (error) {
		console.error("getActiveRoomReminders error:", error);
		return [];
	}
	const rows = (data ?? []) as unknown as RoomReminderRow[];
	return toActiveRoomReminders(rows, now, await getRoomSessionMinutes(supabase, rows));
}

/** お知らせの番組の、当日の放送枠の長さ（ルームのページと同じく、特番で延びた枠はこちらが正しい） */
async function getRoomSessionMinutes(
	supabase: SupabaseClient<Database>,
	rows: RoomReminderRow[],
): Promise<Map<string, number>> {
	const animeRows = rows.filter((row) => row.broadcast_anime_id != null && row.broadcast_room_date);
	const minutes = new Map<string, number>();
	if (animeRows.length === 0) return minutes;
	const { data, error } = await supabase
		.from("broadcast_room_sessions")
		.select("anime_id, scheduled_at, duration_minutes")
		.in("anime_id", [...new Set(animeRows.map((row) => Number(row.broadcast_anime_id)))])
		.in("room_date", [...new Set(animeRows.map((row) => row.broadcast_room_date as string))]);
	// 取れなかったときは作品のいつもの枠で判定する
	if (error) console.error("getRoomSessionMinutes error:", error);
	for (const session of data ?? []) {
		if (session.duration_minutes > 0) {
			minutes.set(roomSessionKey(session.anime_id, session.scheduled_at), session.duration_minutes);
		}
	}
	return minutes;
}

// ================================================================
// イベント視聴ルーム クエリ
// ================================================================

export async function getEventsByRange(
	supabase: SupabaseClient<Database>,
	startIso: string,
	endIso: string,
): Promise<Event[]> {
	const { data, error } = await supabase
		.from("events")
		.select(`
            id, creator_id, title, description, hashtag, anime_id,
            scheduled_at, duration_minutes, is_cancelled, created_at,
            profiles!events_creator_id_fkey ( username, display_name, avatar_url ),
            anime:anime!events_anime_id_fkey ( id, title, title_en, cover_url )
        `)
		.gte("scheduled_at", startIso)
		.lte("scheduled_at", endIso)
		.order("scheduled_at", { ascending: true });

	if (error || !data) return [];
	return data.map(toEvent);
}

/**
 * 直近のイベント一覧を取得する（サイドバー・トップページ用）
 */
export async function getUpcomingEvents(supabase: SupabaseClient<Database>, limit = 5): Promise<Event[]> {
	const now = new Date().toISOString();

	const { data, error } = await supabase
		.from("events")
		.select(`
            id, creator_id, title, description, hashtag, anime_id,
            scheduled_at, duration_minutes, is_cancelled, created_at,
            profiles!events_creator_id_fkey ( username, display_name, avatar_url ),
            anime:anime!events_anime_id_fkey ( id, title, title_en, cover_url )
        `)
		.gte("scheduled_at", now)
		.eq("is_cancelled", false)
		.order("scheduled_at", { ascending: true })
		.limit(limit);

	// サイドバーなどの補助の情報: 読めなくてもページは出すが、失敗はログに残す（#262）
	if (error) logQueryFailure("getUpcomingEvents", error);
	if (error || !data) return [];
	return data.map(toEvent);
}

/**
 * イベント単体を ID で取得する
 */
export async function getEvent(supabase: SupabaseClient<Database>, eventId: string): Promise<Event | null> {
	const { data, error } = await supabase
		.from("events")
		.select(`
            id, creator_id, title, description, hashtag, anime_id,
            scheduled_at, duration_minutes, is_cancelled, created_at,
            profiles!events_creator_id_fkey ( username, display_name, avatar_url ),
            anime:anime!events_anime_id_fkey ( id, title, title_en, cover_url )
        `)
		.eq("id", eventId)
		.maybeSingle();

	// 一時的な DB の障害を「イベントが見つかりません（404）」にしない（#262）
	if (error) failQuery("getEvent", error);
	if (!data) return null;
	return toEvent(data);
}

/**
 * 指定アニメに紐づくイベント一覧を取得する（アニメ詳細ページの「イベント」タブ用）。
 * キャンセル済みも含めて全件返す（日付範囲・is_cancelled によるフィルタなし）。
 */
export async function getEventsForAnime(supabase: SupabaseClient<Database>, animeId: number): Promise<Event[]> {
	const { data, error } = await supabase
		.from("events")
		.select(`
            id, creator_id, title, description, hashtag, anime_id,
            scheduled_at, duration_minutes, is_cancelled, created_at,
            profiles!events_creator_id_fkey ( username, display_name, avatar_url ),
            anime:anime!events_anime_id_fkey ( id, title, title_en, cover_url )
        `)
		.eq("anime_id", animeId)
		.order("scheduled_at", { ascending: false });

	// サイドバーなどの補助の情報: 読めなくてもページは出すが、失敗はログに残す（#262）
	if (error) logQueryFailure("getEventsForAnime", error);
	if (error || !data) return [];
	return data.map(toEvent);
}

const EPISODE_ROOM_SELECT = "id, anime_id, kind, episode_number, special_key, label, opens_at, merged_into";

/** 話数ルームを話数で引く（153）。無ければ null */
export async function getEpisodeRoomByNumber(
	supabase: SupabaseClient<Database>,
	animeId: number,
	episodeNumber: number,
): Promise<EpisodeRoom | null> {
	const { data, error } = await supabase
		.from("episode_rooms")
		.select(EPISODE_ROOM_SELECT)
		.eq("anime_id", animeId)
		.eq("kind", "episode")
		.eq("episode_number", episodeNumber)
		.maybeSingle();
	if (error) console.error("getEpisodeRoomByNumber error:", error);
	return (data as EpisodeRoom | null) ?? null;
}

/** 管理タブ用: 作品の話数ルーム（開く時刻の固定・統合を含む）。話数順、特番は後ろ */
export async function getAdminEpisodeRooms(supabase: SupabaseClient<Database>, animeId: number) {
	// 長期作品で 1000 件を超えても切れないよう、安定した順でページを追って全件を取る
	const PAGE = 1000;
	const rooms: {
		id: string;
		kind: string;
		episode_number: number | null;
		special_key: string | null;
		label: string | null;
		opens_at: string | null;
		opens_at_locked: boolean;
		merged_into: string | null;
	}[] = [];
	for (let from = 0; ; from += PAGE) {
		const { data, error } = await supabase
			.from("episode_rooms")
			.select("id, kind, episode_number, special_key, label, opens_at, opens_at_locked, merged_into")
			.eq("anime_id", animeId)
			.order("kind", { ascending: true })
			.order("episode_number", { ascending: true, nullsFirst: false })
			.order("id", { ascending: true })
			.range(from, from + PAGE - 1);
		if (error) {
			console.error("getAdminEpisodeRooms error:", error);
			break;
		}
		rooms.push(...(data ?? []));
		if ((data ?? []).length < PAGE) break;
	}
	return rooms;
}

/** 特番ルーム（kind = special）を URL の名前で引く。無ければ null */
export async function getSpecialEpisodeRoom(
	supabase: SupabaseClient<Database>,
	animeId: number,
	specialKey: string,
): Promise<EpisodeRoom | null> {
	if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(specialKey)) return null;
	const { data, error } = await supabase
		.from("episode_rooms")
		.select(EPISODE_ROOM_SELECT)
		.eq("anime_id", animeId)
		.eq("kind", "special")
		.eq("special_key", specialKey)
		.maybeSingle();
	if (error) console.error("getSpecialEpisodeRoom error:", error);
	return (data as EpisodeRoom | null) ?? null;
}

export async function getEpisodeRoomById(
	supabase: SupabaseClient<Database>,
	roomId: string,
): Promise<EpisodeRoom | null> {
	const { data, error } = await supabase
		.from("episode_rooms")
		.select(EPISODE_ROOM_SELECT)
		.eq("id", roomId)
		.maybeSingle();
	if (error) console.error("getEpisodeRoomById error:", error);
	return (data as EpisodeRoom | null) ?? null;
}

/** 話数ルーム・特番ルームを ID でまとめて引く（ホームの放送中のルームの行き先に使う）。読めなければ空 */
export async function getEpisodeRoomsByIds(
	supabase: SupabaseClient<Database>,
	roomIds: readonly string[],
): Promise<EpisodeRoom[]> {
	if (roomIds.length === 0) return [];
	const { data, error } = await supabase
		.from("episode_rooms")
		.select(EPISODE_ROOM_SELECT)
		.in("id", [...roomIds]);
	if (error) console.error("getEpisodeRoomsByIds error:", error);
	return (data as EpisodeRoom[] | null) ?? [];
}

/** 渡した作品のうち、自分が視聴中にしているものの ID。読めなければ空（並び順に使うだけ） */
export async function getWatchingAnimeIds(
	supabase: SupabaseClient<Database>,
	userId: string,
	animeIds: readonly string[],
): Promise<Set<string>> {
	if (animeIds.length === 0) return new Set();
	const { data, error } = await supabase
		.from("user_anime_list")
		.select("anime_id")
		.eq("user_id", userId)
		.eq("status", "watching")
		.in("anime_id", animeIds.map(Number));
	if (error) console.error("getWatchingAnimeIds error:", error);
	return new Set((data ?? []).map((row) => String(row.anime_id)));
}

/**
 * 放送枠のない話数ルームを、開いてよければ作って返す（153 の ensure_episode_room）。
 * 開けない話（未放送・範囲外・話数のない作品）は null。
 */
export async function ensureEpisodeRoom(
	supabase: SupabaseClient<Database>,
	animeId: number,
	episodeNumber: number,
): Promise<EpisodeRoom | null> {
	const { data: roomId, error } = await supabase.rpc("ensure_episode_room", {
		p_anime_id: animeId,
		p_episode_number: episodeNumber,
	});
	if (error) {
		console.error("ensureEpisodeRoom error:", error);
		return null;
	}
	return roomId ? getEpisodeRoomById(supabase, roomId) : null;
}

/** 話数ルームの範囲と開ける話数（186 の episode_room_bounds）。取得に失敗したら null */
export async function getEpisodeRoomBounds(
	supabase: SupabaseClient<Database>,
	animeId: number,
): Promise<EpisodeRoomBounds | null> {
	const { data, error } = await supabase.rpc("episode_room_bounds", { p_anime_id: animeId });
	if (error) {
		console.error("getEpisodeRoomBounds error:", error);
		return null;
	}
	const row = data?.[0];
	if (!row) return { season: null, openableUpTo: 0 };
	return {
		season:
			row.season_first != null && row.season_last != null
				? { first: row.season_first, last: row.season_last }
				: null,
		openableUpTo: row.openable_up_to ?? 0,
	};
}

/** 話数ルームへの投稿でマイリストの話数を進める（188）。進まなかったとき・失敗したときは null */
export async function advanceMylistProgressFromRoom(
	supabase: SupabaseClient<Database>,
	animeId: number,
	episodeNumber: number,
): Promise<{ from: number; to: number } | null> {
	const { data, error } = await supabase.rpc("advance_mylist_progress_from_room", {
		p_anime_id: animeId,
		p_episode_number: episodeNumber,
	});
	if (error) {
		console.error("advanceMylistProgressFromRoom error:", error);
		return null;
	}
	const row = data?.[0];
	return row ? { from: row.previous_progress, to: row.new_progress } : null;
}

/** 管理者が休止にした放送日（broadcast_room_overrides.is_cancelled）。話数ルームの放送枠から除く（156） */
async function getCancelledRoomDates(supabase: SupabaseClient<Database>, animeId: number): Promise<Set<string> | null> {
	const { data, error } = await supabase
		.from("broadcast_room_overrides")
		.select("room_date")
		.eq("anime_id", animeId)
		.eq("is_cancelled", true);
	if (error) {
		console.error("getCancelledRoomDates error:", error);
		return null;
	}
	return new Set((data ?? []).map((row) => row.room_date));
}

/** 話数ルームの放送枠（初回・再放送・イベント）を開場の早い順に */
export async function getEpisodeRoomAirings(supabase: SupabaseClient<Database>, roomId: string): Promise<RoomAiring[]> {
	const { data, error } = await supabase
		.from("broadcast_room_sessions")
		.select(
			"id, anime_id, room_date, scheduled_at, duration_minutes, posting_opens_at, posting_closes_at, airing_kind, source_channel_name",
		)
		.eq("episode_room_id", roomId)
		.order("posting_opens_at", { ascending: true });
	if (error) {
		console.error("getEpisodeRoomAirings error:", error);
		return [];
	}
	// 休止した放送日の枠は見出し・放送中の判定に使わない。休止日を取れなければ、休止した枠を放送中と
	// 見せないよう放送枠を出さない（見出しと開始の線へ飛ぶ操作が出ないだけで、投稿は読める）
	const animeId = data?.[0]?.anime_id;
	const cancelled = animeId != null ? await getCancelledRoomDates(supabase, animeId) : new Set<string>();
	if (!cancelled) return [];
	return (data ?? [])
		.filter((row) => !cancelled.has(row.room_date))
		.map((row) => ({
			id: row.id,
			scheduled_at: row.scheduled_at,
			ends_at: new Date(Date.parse(row.scheduled_at) + row.duration_minutes * 60_000).toISOString(),
			posting_opens_at: row.posting_opens_at,
			posting_closes_at: row.posting_closes_at,
			airing_kind: (["first", "rerun", "event"].includes(row.airing_kind)
				? row.airing_kind
				: "first") as RoomAiring["airing_kind"],
			channel_name: row.source_channel_name,
		}));
}

/** 作品ページの話数ルーム一覧用の放送枠（どの放送日の枠かも持つ） */
export type EpisodeRoomLogAiring = RoomAiring & { episode_room_id: string; room_date: string };

/**
 * 作品の話数ルーム（特番・統合済みを含む）。PostgREST の上限（本番 1000 件）で切れないよう、ページを追って全件を取る。
 * 取得に失敗したら null
 */
export async function getEpisodeRoomsOfAnime(
	supabase: SupabaseClient<Database>,
	animeId: number,
): Promise<EpisodeRoom[] | null> {
	const PAGE = 1000;
	const rooms: EpisodeRoom[] = [];
	for (let from = 0; ; from += PAGE) {
		const { data, error } = await supabase
			.from("episode_rooms")
			.select(EPISODE_ROOM_SELECT)
			.eq("anime_id", animeId)
			.order("id")
			.range(from, from + PAGE - 1);
		if (error) {
			console.error("getEpisodeRoomsOfAnime error:", error);
			return null;
		}
		rooms.push(...((data ?? []) as EpisodeRoom[]));
		if ((data ?? []).length < PAGE) break;
	}
	return rooms;
}

/**
 * 作品ページの話数ルーム一覧用: 作品の話数ルームと、それぞれの放送枠。
 * PostgREST の上限（本番 1000 件）で切れないよう、どちらもページを追って全件を取る。
 * 取得に失敗したら null（呼び出し側は読み込めなかったと伝える。空データと区別するため）
 */
export async function getEpisodeRoomLog(
	supabase: SupabaseClient<Database>,
	animeId: number,
): Promise<{ rooms: EpisodeRoom[]; airings: EpisodeRoomLogAiring[] } | null> {
	const PAGE = 1000;
	const rooms = await getEpisodeRoomsOfAnime(supabase, animeId);
	if (!rooms) return null;
	const airings: EpisodeRoomLogAiring[] = [];
	for (let from = 0; ; from += PAGE) {
		const { data, error } = await supabase
			.from("broadcast_room_sessions")
			.select(
				"id, episode_room_id, room_date, scheduled_at, duration_minutes, posting_opens_at, posting_closes_at, airing_kind, source_channel_name",
			)
			.eq("anime_id", animeId)
			.not("episode_room_id", "is", null)
			.order("id")
			.range(from, from + PAGE - 1);
		if (error) {
			console.error("getEpisodeRoomLog airings error:", error);
			return null;
		}
		for (const row of data ?? []) {
			if (!row.episode_room_id) continue;
			airings.push({
				id: row.id,
				episode_room_id: row.episode_room_id,
				room_date: row.room_date,
				scheduled_at: row.scheduled_at,
				ends_at: new Date(Date.parse(row.scheduled_at) + row.duration_minutes * 60_000).toISOString(),
				posting_opens_at: row.posting_opens_at,
				posting_closes_at: row.posting_closes_at,
				airing_kind: (["first", "rerun", "event"].includes(row.airing_kind)
					? row.airing_kind
					: "first") as RoomAiring["airing_kind"],
				channel_name: row.source_channel_name,
			});
		}
		if ((data ?? []).length < PAGE) break;
	}
	const cancelled = await getCancelledRoomDates(supabase, animeId);
	if (!cancelled) return null;
	return {
		rooms,
		// 休止した放送日の枠は初回放送日・LIVE の判定に使わない
		airings: airings.filter((airing) => !cancelled.has(airing.room_date)),
	};
}

/**
 * 話数ルームの投稿。from = "start" は最初の投稿から古い順に、"latest" は新しい側の limit 件を古い順に返す。
 * 放送中は最新を、それ以外はルームの最初から読ませる（続きはライブ更新の差分 API が後ろへ読み足す）。
 */
export async function getEpisodeRoomPosts(
	supabase: SupabaseClient<Database>,
	roomId: string,
	userId: string | null,
	options: { limit?: number; from?: "start" | "latest"; since?: string | undefined } = {},
): Promise<{ posts: Post[]; hasMore: boolean; oldestCursor: TimelineCursor | null }> {
	const { limit = 100, from = "start", since } = options;
	// since があれば、その時刻（放送枠の開場など）以降を古い順に
	const ascending = from === "start" || since != null;
	let query = supabase.from("posts").select(POST_LIST_SELECT).eq("episode_room_id", roomId).is("parent_id", null);
	if (since) query = query.gte("created_at", since);
	const { data: rawPosts } = await query.order("created_at", { ascending }).order("id", { ascending }).limit(limit);
	const ordered = ascending ? (rawPosts ?? []) : [...(rawPosts ?? [])].reverse();
	// ルーム内ではそのルームのミュートを適用しない（明示的に入室しているため）
	const posts = await enrichPostsWithCounts(supabase, ordered as unknown as RawPost[], userId, {
		includeMutedRoomPosts: true,
	});
	// 続きの有無と前へ読み足す境界は、ミュートワード・ブロックで除外する前の取得行で決める（除外で打ち切らない）
	const oldest = ordered[0] as unknown as RawPost | undefined;
	return {
		posts,
		hasMore: (rawPosts ?? []).length === limit,
		oldestCursor: oldest ? { createdAt: oldest.created_at, id: oldest.id } : null,
	};
}

/** ルームの種類と ID（放送ルームはセッション ID、イベントルームはイベント ID、話数ルームはルーム ID） */
export type RoomRef = { kind: "broadcast" | "event" | "episode_room"; id: string };

/** ルームの投稿だけに絞る（返信は除く）。放送ルーム・イベントルーム・話数ルームの ID はそれぞれの列で等価検索する */
function roomPostsQuery<Q extends { eq(column: string, value: string): Q; is(column: string, value: null): Q }>(
	query: Q,
	room: RoomRef,
): Q {
	const column =
		room.kind === "event"
			? "event_id"
			: room.kind === "episode_room"
				? "episode_room_id"
				: "broadcast_room_session_id";
	return query.eq(column, room.id).is("parent_id", null);
}

/**
 * ルームの最新の投稿を limit 件取り、古い順に並べて返す（ロビー・イベント・日付のルームの初めの表示）。
 * 続きの有無と前へ読み足す境界は、ミュートワード・ブロックで除外する前の取得行で決める。
 */
export async function getLatestRoomPosts(
	supabase: SupabaseClient<Database>,
	room: RoomRef,
	userId: string | null,
	limit = 100,
): Promise<{ posts: Post[]; hasMore: boolean; oldestCursor: TimelineCursor | null }> {
	const { data, error } = await roomPostsQuery(supabase.from("posts").select(POST_LIST_SELECT), room)
		.order("created_at", { ascending: false })
		.order("id", { ascending: false })
		.limit(limit);
	if (error) console.error("getLatestRoomPosts error:", error);
	const rawPosts = [...((data ?? []) as unknown as RawPost[])].reverse();
	// ルーム内ではそのルームのミュートを適用しない（明示的に入室しているため）
	const posts = await enrichPostsWithCounts(supabase, rawPosts, userId, { includeMutedRoomPosts: true });
	const oldest = rawPosts[0];
	return {
		posts,
		hasMore: rawPosts.length === limit,
		oldestCursor: oldest ? { createdAt: oldest.created_at, id: oldest.id } : null,
	};
}

/**
 * ルームの投稿の件数（返信を除く）。RLS で見えない投稿（削除・非表示・鍵アカウント）は数えない。
 * ミュート・ブロックで画面から外す投稿は含むので、画面の件数より少し多いことがある。取れなければ null。
 * countedAt は数え始めた時刻。画面はこれより後に作られた投稿だけを件数に足す
 * （それ以前の投稿は、あとから読み込んでも件数に含まれている）
 */
export async function countRoomPosts(
	supabase: SupabaseClient<Database>,
	room: RoomRef,
): Promise<{ count: number; countedAt: string } | null> {
	const countedAt = new Date().toISOString();
	const { count, error } = await roomPostsQuery(
		supabase.from("posts").select("id", { count: "exact", head: true }),
		room,
	);
	if (error) {
		console.error("countRoomPosts error:", error);
		return null;
	}
	return count == null ? null : { count, countedAt };
}

/** 取得済みの境界（created_at と id）より後ろだけに絞る。同じ created_at の投稿を落とさないよう id でも比べる */
function afterCursorFilter(cursor: TimelineCursor): string {
	return `created_at.gt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.gt.${cursor.id})`;
}

/**
 * ルームの新着を、取得済みの境界（cursor）より後ろから古い順に limit 件取る（#320）。
 *
 * 以前は「since より新しいものを新しい順に100件」取っていたため、未受信が100件を超えると古い側を
 * 取りこぼし、同じ created_at の投稿も落としていた。古い順に取り、hasMore の間はページを追う。
 * nextCursor は表示前（ミュート・ブロックの除外前）の取得行で決めるので、除外があっても進める。
 */
export async function getRoomPostsAfter(
	supabase: SupabaseClient<Database>,
	room: RoomRef,
	userId: string | null,
	cursor: TimelineCursor | null,
	limit = 100,
): Promise<{ posts: Post[]; nextCursor: TimelineCursor | null; hasMore: boolean } | null> {
	let query = supabase.from("posts").select(POST_LIST_SELECT).is("parent_id", null);
	query =
		room.kind === "event"
			? query.eq("event_id", room.id)
			: room.kind === "episode_room"
				? query.eq("episode_room_id", room.id)
				: query.eq("broadcast_room_session_id", room.id);
	if (cursor) query = query.or(afterCursorFilter(cursor));
	const { data, error } = await query
		.order("created_at", { ascending: true })
		.order("id", { ascending: true })
		.limit(limit);
	if (error) {
		console.error("getRoomPostsAfter error:", error);
		return null;
	}
	const rawPosts = (data ?? []) as unknown as RawPost[];
	const last = rawPosts[rawPosts.length - 1];
	// ルーム内ではそのルームのミュートを適用しない（明示的に入室しているため）
	const posts = await enrichPostsWithCounts(supabase, rawPosts, userId, { includeMutedRoomPosts: true });
	return {
		posts,
		nextCursor: last ? { createdAt: last.created_at, id: last.id } : cursor,
		hasMore: rawPosts.length === limit,
	};
}

/** 境界（created_at と id）より前だけに絞る */
function beforeCursorFilter(cursor: TimelineCursor): string {
	return `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`;
}

/**
 * ルームの古い側を、境界（cursor）より前から新しい順に limit 件取り、古い順に並べて返す。
 * 話数ルームは最新の100件や放送枠の途中から読み始めるので、それより前を読み足すのに使う。
 * nextCursor は取得した中で最も古い行（次はそれより前を取る）。
 */
export async function getRoomPostsBefore(
	supabase: SupabaseClient<Database>,
	room: RoomRef,
	userId: string | null,
	cursor: TimelineCursor,
	limit = 100,
): Promise<{ posts: Post[]; nextCursor: TimelineCursor | null; hasMore: boolean } | null> {
	let query = supabase.from("posts").select(POST_LIST_SELECT).is("parent_id", null);
	query =
		room.kind === "event"
			? query.eq("event_id", room.id)
			: room.kind === "episode_room"
				? query.eq("episode_room_id", room.id)
				: query.eq("broadcast_room_session_id", room.id);
	const { data, error } = await query
		.or(beforeCursorFilter(cursor))
		.order("created_at", { ascending: false })
		.order("id", { ascending: false })
		.limit(limit);
	if (error) {
		console.error("getRoomPostsBefore error:", error);
		return null;
	}
	const rawPosts = [...((data ?? []) as unknown as RawPost[])].reverse();
	const oldest = rawPosts[0];
	const posts = await enrichPostsWithCounts(supabase, rawPosts, userId, { includeMutedRoomPosts: true });
	return {
		posts,
		nextCursor: oldest ? { createdAt: oldest.created_at, id: oldest.id } : cursor,
		hasMore: rawPosts.length === limit,
	};
}

/** get_post_counts（121）に一度に渡せる投稿 ID の上限 */
/**
 * 表示中の投稿のうち、今も閲覧できるものの返信数を返す（#324）。
 * get_post_counts は呼び出し元が閲覧できる投稿の行だけを返すので、削除・管理者非表示・
 * ブロックで見えなくなった投稿は結果に含まれない。
 * 一部でも取れなければ null。失敗を「見えない」と取り違えて表示中の投稿を消さないため。
 */
export async function getVisiblePostReplyCounts(
	supabase: SupabaseClient<Database>,
	postIds: string[],
	viewerId: string | null = null,
): Promise<Map<string, number> | null> {
	const ids = [...new Set(postIds)];
	const [{ counts, failed }, mutedUserIds] = await Promise.all([
		fetchPostCountsById(supabase, ids, null),
		getMutedUserIdsCached(supabase, viewerId),
	]);
	if (failed) return null;
	const visible = new Map([...counts].map(([id, row]) => [id, Number(row.reply_count ?? 0)]));
	// 入室中にミュートした人の投稿も、次の確認で消えるようにする（191。RLS では見えたままのため）
	if (mutedUserIds.size > 0 && visible.size > 0) {
		const { data, error } = await supabase
			.from("posts")
			.select("id, user_id")
			.in("id", [...visible.keys()]);
		if (error) return null;
		for (const row of data ?? []) {
			if (mutedUserIds.has(row.user_id)) visible.delete(row.id);
		}
	}
	return visible;
}

/**
 * 返信を古い順に、取得済みの境界（cursor）より後ろから limit 件取る（#325）。
 * 以前は古い100件で打ち切って全件取得済み扱いにしていた。hasMore の間は続きを取れる。
 */
export async function getPostRepliesAfter(
	supabase: SupabaseClient<Database>,
	parentId: string,
	cursor: TimelineCursor | null,
	limit: number,
): Promise<{ rows: RawPost[]; nextCursor: TimelineCursor | null; hasMore: boolean }> {
	let query = supabase.from("posts").select(POST_LIST_SELECT).eq("parent_id", parentId);
	if (cursor) query = query.or(afterCursorFilter(cursor));
	const { data, error } = await query
		.order("created_at", { ascending: true })
		.order("id", { ascending: true })
		.limit(limit);
	if (error) throw error;
	const rows = (data ?? []) as unknown as RawPost[];
	const last = rows[rows.length - 1];
	return {
		rows,
		nextCursor: last ? { createdAt: last.created_at, id: last.id } : cursor,
		hasMore: rows.length === limit,
	};
}

export async function getPostReplies(
	supabase: SupabaseClient<Database>,
	parentId: string,
	options: { mode: "recent" | "all"; limit: number },
): Promise<RawPost[]> {
	let query = supabase.from("posts").select(POST_LIST_SELECT).eq("parent_id", parentId);
	if (options.mode === "recent") {
		query = query.order("created_at", { ascending: false }).limit(options.limit);
	} else {
		query = query.order("created_at", { ascending: true }).limit(options.limit);
	}

	const { data, error } = await query;
	if (error) throw error;
	const rows = (data ?? []) as unknown as RawPost[];
	return options.mode === "recent" ? [...rows].reverse() : rows;
}

/** 投稿を引用した投稿（引用リポスト）を新しい順に返す。見えない投稿は RLS が落とす */
export async function getPostQuotes(
	supabase: SupabaseClient<Database>,
	quotedPostId: string,
	limit: number,
): Promise<RawPost[]> {
	const { data, error } = await supabase
		.from("posts")
		.select(POST_LIST_SELECT)
		.eq("quoted_post_id", quotedPostId)
		.order("created_at", { ascending: false })
		.order("id", { ascending: false })
		.limit(limit);
	if (error) throw error;
	return (data ?? []) as unknown as RawPost[];
}

// ── ヘルパー ──────────────────────────────────────────────────────

function toEvent(raw: EventRow): Event {
	const profiles = raw.profiles;
	const anime = raw.anime;
	return {
		id: raw.id,
		creator_id: raw.creator_id,
		anime_id: raw.anime_id != null ? String(raw.anime_id) : null,
		title: raw.title,
		description: raw.description ?? null,
		hashtag: raw.hashtag,
		scheduled_at: raw.scheduled_at,
		duration_minutes: raw.duration_minutes ?? null,
		is_cancelled: raw.is_cancelled,
		created_at: raw["created_at"],
		anime: anime
			? {
					id: String(anime.id),
					title: anime.title,
					title_en: anime.title_en ?? null,
					cover_url: anime.cover_url ?? null,
				}
			: null,
		creator_username: profiles?.username ?? "unknown",
		creator_display_name: profiles?.display_name ?? null,
		creator_avatar_url: profiles?.avatar_url ?? null,
	};
}

// ================================================================
// フォロー クエリ
// ================================================================

/**
 * 指定ユーザーのフォロワー数・フォロー中数を返す。
 * follows を直接数えない。読める行は「一覧を見てよい相手」の分だけなので（migration 236）、
 * 鍵アカウントの人数が減って見える。人数は誰にでも出すので、専用の関数 get_follow_counts で数える
 */
export async function getFollowCounts(
	supabase: SupabaseClient<Database>,
	profileId: string,
): Promise<{ followers: number; following: number }> {
	const { data, error } = await supabase.rpc("get_follow_counts", { p_profile_id: profileId });
	if (error) logQueryFailure("getFollowCounts", error);
	const row = data?.[0];
	return { followers: Number(row?.followers ?? 0), following: Number(row?.following ?? 0) };
}

/**
 * 現在のユーザーが対象ユーザーをフォロー中かどうかを返す
 */
export async function checkIsFollowing(
	supabase: SupabaseClient<Database>,
	followerId: string,
	followingId: string,
): Promise<boolean> {
	const { data } = await supabase
		.from("follows")
		.select("follower_id")
		.eq("follower_id", followerId)
		.eq("following_id", followingId)
		.maybeSingle();
	return data !== null;
}

export interface ProfileSummary {
	id: string;
	username: string;
	display_name: string | null;
	avatar_url: string | null;
	bio: string | null;
}

export type ReportStatus = "open" | "reviewing" | "resolved" | "rejected";
export type ReportReason = "spam" | "harassment" | "sexual" | "violence" | "illegal" | "other";
export type ReportTargetType = "post" | "user";
export type ModerationStatus = "active" | "restricted" | "banned";

export interface AdminReport {
	id: string;
	/** 通報者が退会すると null（通報は残す。150） */
	reporter_id: string | null;
	reporter_username: string | null;
	reporter_display_name: string | null;
	target_type: ReportTargetType;
	target_id: string;
	target_user_id: string | null;
	target_username: string | null;
	target_display_name: string | null;
	target_moderation_status: ModerationStatus | null;
	target_moderation_until: string | null;
	target_moderation_reason: string | null;
	post_content: string | null;
	post_hidden_by_admin: boolean;
	reason: ReportReason;
	details: string | null;
	status: ReportStatus;
	created_at: string;
	updated_at: string;
}

/** アニメボトルで届いたメッセージへの通報（管理画面用）。対象の行が消えていたら bottle は null */
export interface AdminBottleReport {
	id: string;
	reporter_username: string | null;
	reason: ReportReason;
	details: string | null;
	status: ReportStatus;
	created_at: string;
	bottle: {
		comment: string | null;
		subjective_tags: string[];
		is_stock: boolean;
		anime_id: string;
		anime_title: string | null;
		/** 流した人。通報の行には入れていないので、ボトルの行からたどる（230）。未ログインの人のボトルは null（234） */
		sender_id: string | null;
		sender_username: string | null;
		sender_moderation_status: ModerationStatus;
	} | null;
}

export interface AdminDashboardData {
	stats: {
		openReports: number;
		reviewingReports: number;
		reportsToday: number;
		reportsThisWeek: number;
		usersToday: number;
		postsToday: number;
		totalUsers: number;
		totalPosts: number;
		restrictedUsers: number;
		bannedUsers: number;
	};
	reasonCounts: Array<{ reason: ReportReason; count: number }>;
	postReports: AdminReport[];
	accountReports: AdminReport[];
}

type AdminReportRow = Database["public"]["Tables"]["reports"]["Row"] & {
	reporter:
		| Pick<ProfileSummary, "username" | "display_name">
		| Pick<ProfileSummary, "username" | "display_name">[]
		| null;
	target_user:
		| Pick<ProfileSummary, "username" | "display_name">
		| Pick<ProfileSummary, "username" | "display_name">[]
		| null;
};

export type FollowRequestStatus = "none" | "pending";

export interface PendingFollowRequest {
	requester_id: string;
	target_id: string;
	created_at: string;
	requester: ProfileSummary;
}

export async function getFollowRequestStatus(
	supabase: SupabaseClient<Database>,
	requesterId: string,
	targetId: string,
): Promise<FollowRequestStatus> {
	const { data } = await supabase
		.from("follow_requests")
		.select("requester_id")
		.eq("requester_id", requesterId)
		.eq("target_id", targetId)
		.eq("status", "pending")
		.maybeSingle();
	return data ? "pending" : "none";
}

export async function getPendingFollowRequests(
	supabase: SupabaseClient<Database>,
	userId: string,
): Promise<PendingFollowRequest[]> {
	const { data } = await supabase
		.from("follow_requests")
		.select(`
			requester_id,
			target_id,
			created_at,
			requester:profiles!follow_requests_requester_id_fkey (
				id,
				username,
				display_name,
				avatar_url,
				bio
			)
		`)
		.eq("target_id", userId)
		.eq("status", "pending")
		.order("created_at", { ascending: false });

	return (
		(data ?? []) as unknown as Array<{
			requester_id: string;
			target_id: string;
			created_at: string;
			requester: ProfileSummary | ProfileSummary[] | null;
		}>
	)
		.map((row) => {
			const requester = Array.isArray(row.requester) ? row.requester[0] : row.requester;
			if (!requester) return null;
			return {
				requester_id: row.requester_id,
				target_id: row.target_id,
				created_at: row.created_at,
				requester,
			};
		})
		.filter((row): row is PendingFollowRequest => row !== null);
}

export async function getPendingFollowRequestCount(
	supabase: SupabaseClient<Database>,
	userId: string,
): Promise<number> {
	const { count } = await supabase
		.from("follow_requests")
		.select("requester_id", { count: "exact", head: true })
		.eq("target_id", userId)
		.eq("status", "pending");

	return count ?? 0;
}

/** 管理者のアカウントか（二段階認証を済ませたかは見ない）。管理画面の入口で設定へ案内するかの判定に使う */
export async function isAdminAccount(supabase: SupabaseClient<Database>, userId: string): Promise<boolean> {
	const { data } = await supabase.from("profiles").select("is_admin").eq("id", userId).maybeSingle();
	return data?.is_admin === true;
}

/**
 * 管理者として扱ってよいか。管理者のアカウントで、かつ今のログインが二段階認証済み（aal2）のときだけ true。
 * DB の is_current_user_admin() と同じ決まり（migration 177）。service role で書き込む前の確認にも使うので、
 * パスワードだけで入ったログインを管理者として通さない。ADMIN_MFA_REQUIRED がオフの間は aal2 を求めない
 */
export async function isAdminUser(supabase: SupabaseClient<Database>, userId: string): Promise<boolean> {
	if (!isAdminMfaRequired()) return isAdminAccount(supabase, userId);
	const [admin, level] = await Promise.all([isAdminAccount(supabase, userId), getAssuranceLevel(supabase)]);
	return admin && level.current === "aal2";
}

export type InviteRow = {
	id: string;
	code: string;
	/** 発行者が退会すると null（招待と利用記録は残す。150） */
	created_by: string | null;
	max_uses: number;
	use_count: number;
	expires_at: string | null;
	revoked_at: string | null;
	created_at: string;
	/** 個人の招待リンク（1人1本、migration 238）。false は回数と期限を決めて発行した招待コード */
	is_personal: boolean;
};

/**
 * 招待コード一覧を取得する。allUsers=true（管理者専用）なら全ユーザーの招待、
 * それ以外は自分が発行した招待のみ（RLS的にもこれ以外は見えない）。
 */
export async function getInvites(
	supabase: SupabaseClient<Database>,
	userId: string,
	options: { allUsers?: boolean } = {},
): Promise<InviteRow[]> {
	let query = supabase.from("invites").select("*").order("created_at", { ascending: false }).limit(200);
	if (!options.allUsers) {
		query = query.eq("created_by", userId);
	}

	const { data, error } = await query;
	if (error) {
		console.error("getInvites error:", error);
		return [];
	}
	return (data ?? []) as InviteRow[];
}

/**
 * 自分の招待（今のリンク・作り直す前のリンク・前の作りのコード）で参加した人数。読めなかったときは null。
 * 誰が参加したかは、招待した側に見せない。リンクは公開の場にも貼れるので、そこから登録した人のアカウントが
 * 貼った人に黙って伝わらないようにする（migration 240）。
 *
 * 使われた招待の行だけを、取得上限（max_rows）を超えても最後まで読んで足す。作り直しを重ねると
 * 失効したリンクの行がたまるので、1回の取得で返った分だけを足すと少なく数える。
 */
export async function getMyInviteCount(supabase: SupabaseClient<Database>, userId: string): Promise<number | null> {
	const { rows, error } = await fetchAllPages<{ use_count: number }>((from, to) =>
		supabase
			.from("invites")
			.select("use_count")
			.eq("created_by", userId)
			.gt("use_count", 0)
			.order("id")
			.range(from, to),
	);
	if (error) {
		console.error("getMyInviteCount error:", error);
		return null;
	}
	return rows.reduce((sum, invite) => sum + invite.use_count, 0);
}

export type InviteWithCreator = InviteRow & { created_by_username: string | null };

/**
 * 管理者向け：全ユーザーの招待一覧に発行者のユーザー名を付与して返す。
 * invites に発行者への外部キー結合を直接張らず（PostgREST のスキーマキャッシュに
 * 未反映な自己参照/新規テーブルの結合は失敗しうるため）、profiles を別クエリで引いて
 * クライアント側でマージする（enrichPostsWithCounts と同じ「別クエリで水和」方式）。
 */
export async function getInvitesWithCreators(supabase: SupabaseClient<Database>): Promise<InviteWithCreator[]> {
	const invites = await getInvites(supabase, "", { allUsers: true });
	if (invites.length === 0) return [];

	const creatorIds = Array.from(new Set(invites.flatMap((invite) => (invite.created_by ? [invite.created_by] : []))));
	const { data: profiles, error: profilesError } = await supabase
		.from("profiles")
		.select("id, username")
		.in("id", creatorIds);
	if (profilesError) {
		console.error("getInvitesWithCreators profiles error:", profilesError);
	}
	const usernameByCreatorId = new Map((profiles ?? []).map((p) => [p.id, p.username]));

	return invites.map((invite) => ({
		...invite,
		created_by_username: invite.created_by ? (usernameByCreatorId.get(invite.created_by) ?? null) : null,
	}));
}

export async function getPendingReportsCount(supabase: SupabaseClient<Database>): Promise<number> {
	const { count } = await supabase
		.from("reports")
		.select("id", { count: "exact", head: true })
		.in("status", ["open", "reviewing"]);

	return count ?? 0;
}

export async function getAdminDashboardData(supabase: SupabaseClient<Database>): Promise<AdminDashboardData> {
	const now = new Date();
	const today = new Date(now);
	today.setHours(0, 0, 0, 0);
	const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

	const [
		openReports,
		reviewingReports,
		reportsToday,
		reportsThisWeek,
		usersToday,
		postsToday,
		totalUsers,
		totalPosts,
		restrictedUsers,
		bannedUsers,
		reasonRows,
		postReports,
		accountReports,
	] = await Promise.all([
		countRows(supabase, "reports", (query) => query.eq("status", "open")),
		countRows(supabase, "reports", (query) => query.eq("status", "reviewing")),
		countRows(supabase, "reports", (query) => query.gte("created_at", today.toISOString())),
		countRows(supabase, "reports", (query) => query.gte("created_at", weekAgo.toISOString())),
		countRealUsers(supabase, (query) => query.gte("created_at", today.toISOString())),
		countRows(supabase, "posts", (query) => query.gte("created_at", today.toISOString())),
		countRealUsers(supabase),
		countRows(supabase, "posts"),
		countRows(supabase, "account_moderation", (query) => query.eq("status", "restricted")),
		countRows(supabase, "account_moderation", (query) => query.eq("status", "banned")),
		supabase.from("reports").select("reason").gte("created_at", weekAgo.toISOString()),
		getAdminReportsByTargetType(supabase, "post"),
		getAdminReportsByTargetType(supabase, "user"),
	]);

	const reasonMap = new Map<ReportReason, number>();
	for (const row of reasonRows.data ?? []) {
		const reason = row.reason as ReportReason;
		reasonMap.set(reason, (reasonMap.get(reason) ?? 0) + 1);
	}

	return {
		stats: {
			openReports,
			reviewingReports,
			reportsToday,
			reportsThisWeek,
			usersToday,
			postsToday,
			totalUsers,
			totalPosts,
			restrictedUsers,
			bannedUsers,
		},
		reasonCounts: [...reasonMap.entries()].map(([reason, count]) => ({ reason, count })),
		postReports,
		accountReports,
	};
}

export async function getAdminReportsByTargetType(
	supabase: SupabaseClient<Database>,
	targetType: ReportTargetType,
	limit = 25,
): Promise<AdminReport[]> {
	const { data } = await supabase
		.from("reports")
		.select(`
			id,
			reporter_id,
			target_type,
			target_id,
			target_user_id,
			reason,
			details,
			status,
			created_at,
			updated_at,
			reporter:profiles!reports_reporter_id_fkey (
				username,
				display_name
			),
			target_user:profiles!reports_target_user_id_fkey (
				username,
				display_name
			)
		`)
		.eq("target_type", targetType)
		.order("created_at", { ascending: false })
		.limit(limit);

	const rows = (data ?? []) as unknown as AdminReportRow[];
	const postContentById = await getReportedPostContentById(supabase, rows);
	const moderationByUserId = await getModerationByUserId(supabase, rows);

	return rows.map((row) => {
		const postData = postContentById.get(row.target_id) ?? null;
		return toAdminReport(
			row,
			postData?.content ?? null,
			postData?.hidden_by_admin ?? false,
			row.target_user_id ? (moderationByUserId.get(row.target_user_id) ?? null) : null,
		);
	});
}

/**
 * アニメボトルで届いたメッセージへの通報（管理画面用）。
 * 流した人は通報の行に入っていない（通報した人に差出人を見せないため）ので、ボトルの行からたどる。
 * ボトルの行は管理者だけが読める（230 のポリシー）
 */
export async function getAdminBottleReports(
	supabase: SupabaseClient<Database>,
	limit = 100,
): Promise<AdminBottleReport[]> {
	const { data, error } = await supabase
		.from("reports")
		.select(`
			id,
			target_id,
			reason,
			details,
			status,
			created_at,
			reporter:profiles!reports_reporter_id_fkey (
				username
			)
		`)
		.eq("target_type", "anime_exchange_entry")
		.order("created_at", { ascending: false })
		.limit(limit);
	if (error) logQueryFailure("getAdminBottleReports", error);
	const rows = data ?? [];
	const entryIds = [...new Set(rows.map((row) => row.target_id))];
	if (entryIds.length === 0) return [];

	const { data: entryData, error: entryError } = await supabase
		.from("anime_exchange_entries")
		.select("id, user_id, anime_id, comment, subjective_tags, is_stock")
		.in("id", entryIds);
	if (entryError) logQueryFailure("getAdminBottleReports:entries", entryError);
	const entries = entryData ?? [];

	// 未ログインの人のボトルは持ち主が NULL（234）
	const senderIds = [...new Set(entries.map((entry) => entry.user_id).filter((id): id is string => id !== null))];
	const animeIds = [...new Set(entries.map((entry) => entry.anime_id))];
	const [senders, moderation, animes] = await Promise.all([
		senderIds.length > 0
			? supabase.from("profiles").select("id, username").in("id", senderIds)
			: Promise.resolve({ data: [] }),
		senderIds.length > 0
			? supabase.from("account_moderation").select("user_id, status").in("user_id", senderIds)
			: Promise.resolve({ data: [] }),
		animeIds.length > 0
			? supabase.from("anime").select("id, title").in("id", animeIds)
			: Promise.resolve({ data: [] }),
	]);
	const usernameById = new Map((senders.data ?? []).map((row) => [row.id, row.username]));
	const moderationById = new Map((moderation.data ?? []).map((row) => [row.user_id, row.status as ModerationStatus]));
	const titleById = new Map((animes.data ?? []).map((row) => [String(row.id), row.title]));
	const entryById = new Map(entries.map((entry) => [entry.id, entry]));

	return rows.map((row) => {
		const reporter = Array.isArray(row.reporter) ? row.reporter[0] : row.reporter;
		const entry = entryById.get(row.target_id);
		const senderId = entry?.user_id ?? null;
		return {
			id: row.id,
			reporter_username: reporter?.username ?? null,
			reason: row.reason as ReportReason,
			details: row.details,
			status: row.status as ReportStatus,
			created_at: row.created_at,
			bottle: entry
				? {
						comment: entry.comment,
						subjective_tags: toValidExchangeSubjectiveTags(entry.subjective_tags),
						is_stock: entry.is_stock,
						anime_id: String(entry.anime_id),
						anime_title: titleById.get(String(entry.anime_id)) ?? null,
						sender_id: senderId,
						sender_username: senderId ? (usernameById.get(senderId) ?? null) : null,
						sender_moderation_status: senderId ? (moderationById.get(senderId) ?? "active") : "active",
					}
				: null,
		};
	});
}

async function getReportedPostContentById(
	supabase: SupabaseClient<Database>,
	rows: AdminReportRow[],
): Promise<Map<string, { content: string; hidden_by_admin: boolean }>> {
	const postIds = rows.filter((row) => row.target_type === "post").map((row) => row.target_id);
	const postContentById = new Map<string, { content: string; hidden_by_admin: boolean }>();
	if (postIds.length === 0) return postContentById;

	const { data: posts } = await supabase.from("posts").select("id, content, hidden_by_admin").in("id", postIds);
	for (const post of posts ?? []) {
		postContentById.set(post.id, { content: post.content, hidden_by_admin: post.hidden_by_admin });
	}
	return postContentById;
}

async function getModerationByUserId(
	supabase: SupabaseClient<Database>,
	rows: AdminReportRow[],
): Promise<Map<string, { status: ModerationStatus; restricted_until: string | null; reason: string | null }>> {
	const targetUserIds = [...new Set(rows.map((row) => row.target_user_id).filter((id): id is string => id !== null))];
	const moderationByUserId = new Map<
		string,
		{ status: ModerationStatus; restricted_until: string | null; reason: string | null }
	>();
	if (targetUserIds.length === 0) return moderationByUserId;

	const { data: moderationRows } = await supabase
		.from("account_moderation")
		.select("user_id, status, restricted_until, reason")
		.in("user_id", targetUserIds);
	for (const row of moderationRows ?? []) {
		moderationByUserId.set(row.user_id, {
			status: row.status as ModerationStatus,
			restricted_until: row.restricted_until,
			reason: row.reason,
		});
	}
	return moderationByUserId;
}

type CountableTable = "reports" | "profiles" | "posts" | "account_moderation";

async function countRows(
	supabase: SupabaseClient<Database>,
	table: CountableTable,
	apply?: (query: CountQuery) => CountQuery,
): Promise<number> {
	let query = supabase.from(table).select("*", { count: "exact", head: true }) as unknown as CountQuery;
	if (apply) query = apply(query);
	const { count } = await query;
	return count ?? 0;
}

type CountQuery = {
	eq: (column: string, value: string) => CountQuery;
	gte: (column: string, value: string) => CountQuery;
	not: (column: string, operator: string, value: string) => CountQuery;
	then: Promise<{ count: number | null }>["then"];
};

// アニメボトルの棚の在庫用に SQL で直接投入されたダミーアカウント
// （pool_dummy_01〜50）が profiles に存在するため、ユーザー数の集計から
// username パターンで除外する。
const DUMMY_USERNAME_PATTERN = "pool_dummy_%";
// 本番の動作確認用アカウント（2026-10-21 作成、鍵アカウント）。利用者として数えない
const QA_USERNAMES = ["qa_tester"] as const;

/** 管理画面のユーザー数の集計から、ダミー・確認用のアカウントを外す */
export function excludeNonRealUsers<T extends { not: (column: string, operator: string, value: string) => T }>(
	query: T,
): T {
	return query.not("username", "like", DUMMY_USERNAME_PATTERN).not("username", "in", `(${QA_USERNAMES.join(",")})`);
}

function countRealUsers(
	supabase: SupabaseClient<Database>,
	apply?: (query: CountQuery) => CountQuery,
): Promise<number> {
	return countRows(supabase, "profiles", (query) => {
		const filtered = excludeNonRealUsers(query);
		return apply ? apply(filtered) : filtered;
	});
}

function toAdminReport(
	row: AdminReportRow,
	postContent: string | null,
	postHiddenByAdmin: boolean,
	moderation: { status: ModerationStatus; restricted_until: string | null; reason: string | null } | null,
): AdminReport {
	const reporter = Array.isArray(row.reporter) ? row.reporter[0] : row.reporter;
	const targetUser = Array.isArray(row.target_user) ? row.target_user[0] : row.target_user;
	return {
		id: row.id,
		reporter_id: row.reporter_id,
		reporter_username: reporter?.username ?? null,
		reporter_display_name: reporter?.display_name ?? null,
		target_type: row.target_type as ReportTargetType,
		target_id: row.target_id,
		target_user_id: row.target_user_id,
		target_username: targetUser?.username ?? null,
		target_display_name: targetUser?.display_name ?? null,
		target_moderation_status: moderation?.status ?? "active",
		target_moderation_until: moderation?.restricted_until ?? null,
		target_moderation_reason: moderation?.reason ?? null,
		post_content: postContent,
		post_hidden_by_admin: postHiddenByAdmin,
		reason: row.reason as ReportReason,
		details: row.details,
		status: row.status as ReportStatus,
		created_at: row.created_at,
		updated_at: row.updated_at,
	};
}

/** ハッシュタグの画面の1ページの件数（#248） */
export const HASHTAG_PAGE_SIZE = 50;

/**
 * ハッシュタグの画面の投稿を1ページ返す（#248）。
 * 「タグの付いた投稿」と「そのタグのイベントの投稿」は get_hashtag_post_page（208）が DB の側で合わせ、
 * 1ページ分の ID だけを返す。本文などはその ID（50件まで）で posts から読む。
 * 続きの目印は、ミュートで間引く前の RPC の行から決める（間引いても先へ進める）
 */
export async function getHashtagPostsPage(
	supabase: SupabaseClient<Database>,
	tag: string,
	userId: string | null,
	cursor?: TimelineCursor,
	limit = HASHTAG_PAGE_SIZE,
): Promise<TimelinePageResult<Post>> {
	// 208 の RPC。生成された型（database.types.ts）に入るまでは、引数と戻り値をここで決める
	const rpc = supabase.rpc as unknown as (
		name: "get_hashtag_post_page",
		args: { p_tag: string; p_before_created_at?: string; p_before_id?: string; p_limit: number },
	) => PromiseLike<{ data: { id: string; created_at: string }[] | null; error: unknown }>;
	const { data: rows, error } = await rpc.call(supabase, "get_hashtag_post_page", {
		p_tag: tag.toLowerCase(),
		...(cursor ? { p_before_created_at: cursor.createdAt, p_before_id: cursor.id } : {}),
		p_limit: limit,
	});
	if (error) return { posts: [], error, nextCursor: null };

	const pageRows = rows ?? [];
	const nextCursor = buildTimelineNextCursor(pageRows, limit, (row) => ({ createdAt: row.created_at, id: row.id }));
	if (pageRows.length === 0) return { posts: [], error: null, nextCursor };

	const { data: postsData, error: postsError } = await supabase
		.from("posts")
		.select(POST_LIST_SELECT)
		.in(
			"id",
			pageRows.map((row) => row.id),
		);
	if (postsError) return { posts: [], error: postsError, nextCursor: null };

	const order = new Map(pageRows.map((row, index) => [row.id, index]));
	const rawPosts = ((postsData ?? []) as unknown as RawPost[]).sort(
		(a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
	);
	return { posts: await enrichPostsWithCounts(supabase, rawPosts, userId), error: null, nextCursor };
}

/** フォロワー・フォロー中の一覧の1ページの人数（#244） */
export const FOLLOW_LIST_PAGE_SIZE = 50;

export type FollowListPage = {
	/** followed_at はフォローした日時（一覧の並びの位置。続きを下に足すときに使う） */
	users: (ProfileSummary & { followed_at: string; follow_state?: FollowState | null })[];
	nextCursor: TimelineCursor | null;
};

const FOLLOW_LIST_COLUMNS = {
	followers: {
		filterColumn: "following_id",
		otherColumn: "follower_id",
		embed: "user:profiles!follows_follower_id_fkey ( id, username, display_name, avatar_url, bio )",
	},
	following: {
		filterColumn: "follower_id",
		otherColumn: "following_id",
		embed: "user:profiles!follows_following_id_fkey ( id, username, display_name, avatar_url, bio )",
	},
} as const;

/**
 * フォロワー（followers）・フォロー中（following）の一覧を、フォローした日時の新しい順に1ページずつ返す（#244）。
 * 以前は follows の ID を全件読んで profiles の in 句に並べていたので、人数に比例して URL と応答が膨らみ、並びも決まっていなかった。
 * follows と profiles は埋め込みで1回で取り、（created_at, 相手の ID）のカーソルで続きを読む（210 のインデックス）。
 * 見ている人とブロック関係にある相手は外す。続きの目印は外す前の取得行から決める（外しても先へ進める）
 */
export async function getFollowListPage(
	supabase: SupabaseClient<Database>,
	direction: "followers" | "following",
	profileId: string,
	viewerId: string | null = null,
	cursor?: TimelineCursor,
	limit = FOLLOW_LIST_PAGE_SIZE,
): Promise<FollowListPage> {
	const { filterColumn, otherColumn, embed } = FOLLOW_LIST_COLUMNS[direction];
	let query = supabase
		.from("follows")
		.select(`created_at, ${otherColumn}, ${embed}`)
		.eq(filterColumn, profileId)
		.order("created_at", { ascending: false })
		.order(otherColumn, { ascending: false })
		.limit(limit);
	if (cursor) query = query.or(timelineCursorFilter(cursor, otherColumn));

	const [{ data, error }, blockedUserIds] = await Promise.all([query, getBlockedUserIdsCached(supabase, viewerId)]);
	if (error) failQuery(`getFollowListPage(${direction})`, error);

	type FollowRow = { created_at: string; user: ProfileSummary | ProfileSummary[] | null } & Record<string, unknown>;
	const rows = (data ?? []) as unknown as FollowRow[];
	const users = rows.flatMap((row) => {
		const user = Array.isArray(row.user) ? row.user[0] : row.user;
		return user && !blockedUserIds.has(user.id) ? [{ ...user, followed_at: row.created_at }] : [];
	});
	const nextCursor = buildTimelineNextCursor(rows, limit, (row) => ({
		createdAt: row.created_at,
		id: String(row[otherColumn]),
	}));
	return { users, nextCursor };
}

type ProfileRepostContext = {
	id: string;
	username: string;
	display_name: string | null;
	avatar_url: string | null;
};

type TimelinePostsWithRepostsResult = {
	posts: Post[];
	error: unknown | null;
};

/** アクティビティ1ページ分（181）。目印はミュートで間引く前の最後の記録から作る */
export type FollowingActivityPage = {
	posts: MylistActivity[];
	error: unknown | null;
	nextCursor: TimelineCursor | null;
};

/**
 * 自分とフォロー中の人のマイリストの動きを新しい順に読む（181・195）。見えるかどうか（マイリストの公開設定・
 * 鍵アカウント・ブロック）は記録の RLS が決める。ミュート中の作品の記録は出さない。
 * 読めない作品（非表示など）の記録も出さない。
 */
export async function getFollowingActivity(
	supabase: SupabaseClient<Database>,
	currentUserId: string,
	options: { limit?: number; before?: TimelineCursor } = {},
): Promise<FollowingActivityPage> {
	const limit = options.limit ?? 50;
	const { data: rows, error } = await supabase.rpc("get_following_activity", {
		p_limit: limit,
		...(options.before ? { p_before: options.before.createdAt, p_before_id: options.before.id } : {}),
	});
	if (error) return { posts: [], error, nextCursor: null };
	if (!rows || rows.length === 0) return { posts: [], error: null, nextCursor: null };
	const nextCursor = buildTimelineNextCursor(rows, limit, (row) => ({
		createdAt: row.created_at,
		id: row.activity_id,
	}));
	const [hydrated, mutedUserIds] = await Promise.all([
		hydrateActivities(
			supabase,
			currentUserId,
			rows.map((row) => row.activity_id),
		),
		getMutedUserIdsCached(supabase, currentUserId),
	]);
	if (hydrated.error) return { posts: [], error: hydrated.error, nextCursor: null };
	// ミュートした人の記録は出さない（191）。目印は間引く前の行から作ってあるので、続きは読める
	return { posts: hydrated.posts.filter((item) => !mutedUserIds.has(item.user.id)), error: null, nextCursor };
}

/**
 * プロフィールの「アクティビティ」（181）。その人の記録を新しい順に読む。見える範囲は記録の RLS
 * （マイリストのタブと同じ）が決め、見ている人がミュートしている作品の記録は出さない
 */
export async function getUserActivityPage(
	supabase: SupabaseClient<Database>,
	profileId: string,
	viewerId: string | null,
	options: { limit?: number; before?: TimelineCursor } = {},
): Promise<FollowingActivityPage> {
	const limit = options.limit ?? 50;
	let query = supabase
		.from("mylist_activities")
		.select("id, created_at")
		.eq("user_id", profileId)
		.order("created_at", { ascending: false })
		.order("id", { ascending: false })
		.limit(limit);
	if (options.before) query = query.or(timelineCursorFilter(options.before, "id"));
	const { data: rows, error } = await query;
	if (error) return { posts: [], error, nextCursor: null };
	if (!rows || rows.length === 0) return { posts: [], error: null, nextCursor: null };
	const nextCursor = buildTimelineNextCursor(rows, limit, (row) => ({ createdAt: row.created_at, id: row.id }));
	const hydrated = await hydrateActivities(
		supabase,
		viewerId,
		rows.map((row) => row.id),
	);
	return hydrated.error ? { posts: [], error: hydrated.error, nextCursor: null } : { ...hydrated, nextCursor };
}

/** 記録の ID から、人・作品・いいねの数と自分のいいねを付けた記録にする（並びは ids のまま） */
async function hydrateActivities(
	supabase: SupabaseClient<Database>,
	viewerId: string | null,
	ids: string[],
): Promise<{ posts: MylistActivity[]; error: unknown | null }> {
	const [detailResult, likedResult, countResult, mutedAnimeIds] = await Promise.all([
		supabase
			.from("mylist_activities")
			.select(
				"id, created_at, status, score, user:profiles!mylist_activities_user_id_fkey(id, username, display_name, avatar_url), anime:anime!mylist_activities_anime_id_fkey(id, title, cover_url)",
			)
			.in("id", ids),
		viewerId
			? supabase
					.from("mylist_activity_likes")
					.select("activity_id")
					.eq("user_id", viewerId)
					.in("activity_id", ids)
			: Promise.resolve({ data: [] as { activity_id: string }[], error: null }),
		// いいねの行は付けた本人と記録の持ち主にしか読めない（migration 214）ので、数は関数で取る
		supabase.rpc("get_activity_like_counts", { p_activity_ids: ids }),
		getActiveAnimeMuteIdsCached(supabase, viewerId),
	]);
	if (detailResult.error) return { posts: [], error: detailResult.error };
	// 自分のいいねが読めないまま出すと、いいね済みが「いいねしていない」に見え、押すと取り消せずに
	// もう一度付けようとしてしまう。一覧ごと失敗として扱い、再読み込みを促す
	if (likedResult.error) return { posts: [], error: likedResult.error };
	const liked = new Set((likedResult.data ?? []).map((row) => row.activity_id));
	// 数が取れないまま 0 として出さない。こちらも一覧ごと失敗として扱う
	if (countResult.error) return { posts: [], error: countResult.error };
	const likeCounts = new Map((countResult.data ?? []).map((row) => [row.activity_id, Number(row.like_count)]));

	type Row = {
		id: string;
		created_at: string;
		status: string;
		score: number | null;
		user: { id: string; username: string; display_name: string | null; avatar_url: string | null } | null;
		anime: { id: number; title: string; cover_url: string | null } | null;
	};
	const byId = new Map(((detailResult.data ?? []) as unknown as Row[]).map((row) => [row.id, row]));
	const posts = ids.flatMap((id): MylistActivity[] => {
		const row = byId.get(id);
		if (!row?.user || !row.anime || !isActivityStatus(row.status)) return [];
		if (mutedAnimeIds.has(String(row.anime.id))) return [];
		return [
			{
				id: row.id,
				created_at: row.created_at,
				status: row.status,
				score: normalizeScore(row.score),
				user: row.user,
				anime: { id: String(row.anime.id), title: row.anime.title, cover_url: row.anime.cover_url },
				like_count: likeCounts.get(row.id) ?? 0,
				liked: liked.has(row.id),
			},
		];
	});
	return { posts, error: null };
}

type FollowingTimelineResult = TimelinePostsWithRepostsResult & { nextCursor: TimelineCursor | null };

type FollowingTimelineRow = {
	post_id: string;
	timeline_created_at: string;
	repost_user_id: string | null;
	reposted_at: string | null;
};

type FollowingTimelineRpc = (
	name: "get_following_timeline",
	args: { p_limit: number; p_before?: string; p_before_id?: string },
) => PromiseLike<{ data: FollowingTimelineRow[] | null; error: { message: string } | null }>;

/**
 * フォロー中ユーザーの投稿・リポストを時系列で取得する。
 *
 * get_following_timeline は follows をDB内で結合するため、フォローIDを全件取得して
 * PostgRESTの .in() に展開しない。RPCは migration 127 で導入されるため、生成済み
 * Supabase型が更新されるまで呼び出し部分だけを狭く型付けしている。
 */
export async function getFollowingTimelinePosts(
	supabase: SupabaseClient<Database>,
	currentUserId: string,
	options: { limit?: number; select?: string; before?: string; beforeId?: string } = {},
): Promise<FollowingTimelineResult> {
	const limit = options.limit ?? 50;
	const select = options.select ?? POST_LIST_SELECT;
	const { data: timelineRows, error: timelineError } = await (supabase.rpc as unknown as FollowingTimelineRpc)(
		"get_following_timeline",
		{
			p_limit: limit,
			...(options.before ? { p_before: options.before } : {}),
			...(options.beforeId ? { p_before_id: options.beforeId } : {}),
		},
	);
	if (timelineError) return { posts: [], error: timelineError, nextCursor: null };
	if (!timelineRows || timelineRows.length === 0) return { posts: [], error: null, nextCursor: null };

	// RPC の並び順キー（timeline_created_at, post_id）から、ミュート除外前の最終行でカーソルを作る
	const nextCursor = buildTimelineNextCursor(timelineRows, limit, (row) => ({
		createdAt: row.timeline_created_at,
		id: row.post_id,
	}));

	const postIds = timelineRows.map((row) => row.post_id);
	const [rawPostsResult, repostProfilesResult] = await Promise.all([
		supabase.from("posts").select(select).in("id", postIds),
		(() => {
			const repostUserIds = [
				...new Set(timelineRows.flatMap((row) => (row.repost_user_id ? [row.repost_user_id] : []))),
			];
			return repostUserIds.length > 0
				? supabase.from("profiles").select("id, username, display_name, avatar_url").in("id", repostUserIds)
				: Promise.resolve({ data: [] as ProfileRepostContext[], error: null });
		})(),
	]);
	if (rawPostsResult.error) return { posts: [], error: rawPostsResult.error, nextCursor: null };
	if (repostProfilesResult.error) return { posts: [], error: repostProfilesResult.error, nextCursor: null };

	const rawPostsById = new Map(((rawPostsResult.data ?? []) as unknown as RawPost[]).map((post) => [post.id, post]));
	const repostProfilesById = new Map(
		(repostProfilesResult.data ?? []).map((profile) => [profile.id, profile as ProfileRepostContext]),
	);
	const rawTimelinePosts = timelineRows.flatMap((row) => {
		const post = rawPostsById.get(row.post_id);
		if (!post) return [];
		if (!row.repost_user_id) return [post];

		const repostProfile = repostProfilesById.get(row.repost_user_id);
		if (!repostProfile || !row.reposted_at) return [];
		return [
			{
				...post,
				repost_context: {
					user_id: repostProfile.id,
					username: repostProfile.username,
					display_name: repostProfile.display_name,
					avatar_url: repostProfile.avatar_url,
					created_at: row.reposted_at,
				},
			},
		];
	});

	return { posts: await enrichPostsWithCounts(supabase, rawTimelinePosts, currentUserId), error: null, nextCursor };
}

/** プロフィールの一覧（投稿・画像・いいね）とブックマークの 1 ページの件数 */
const LIST_PAGE_SIZE = 50;

type ProfileTimelineCandidate = TimelineCursor & { own: RawPost | null };

/**
 * 自分の投稿とリポストの 2 つの流れを（時刻, ID）の降順で 1 本にし、先頭 limit 件をこのページにする（#250）。
 * 続きの目印は、表示から外す前（見えない投稿・自分の投稿のリポストを除く前）の並びの limit 件目。
 * DB の並びと同じ規則なので、次のページは両方の流れをその目印より前から取り直せば、重複も欠落もない。
 */
export function mergeProfileTimelineCandidates(
	ownPosts: readonly RawPost[],
	reposts: readonly { post_id: string; created_at: string }[],
	limit: number,
): { page: ProfileTimelineCandidate[]; nextCursor: TimelineCursor | null } {
	const candidates: ProfileTimelineCandidate[] = [
		...ownPosts.map((post) => ({ createdAt: post.created_at, id: post.id, own: post })),
		...reposts.map((row) => ({ createdAt: row.created_at, id: row.post_id, own: null })),
	].sort(compareTimelineDesc);
	const page = candidates.slice(0, limit);
	const last = page[page.length - 1];
	return { page, nextCursor: candidates.length >= limit && last ? { createdAt: last.createdAt, id: last.id } : null };
}

/** プロフィールの投稿タブの 1 ページ（本人の投稿＋リポスト、返信は含めない） */
export async function getProfileTimelinePage(
	supabase: SupabaseClient<Database>,
	profile: ProfileRepostContext,
	currentUserId: string | null,
	options: { cursor?: TimelineCursor | undefined; limit?: number } = {},
): Promise<TimelinePageResult<Post>> {
	const limit = options.limit ?? LIST_PAGE_SIZE;
	const { cursor } = options;

	let ownPostsQuery = supabase
		.from("posts")
		.select(POST_LIST_SELECT)
		.eq("user_id", profile.id)
		.is("parent_id", null)
		.order("created_at", { ascending: false })
		.order("id", { ascending: false })
		.limit(limit);
	let repostRowsQuery = supabase
		.from("reposts")
		.select("post_id, created_at")
		.eq("user_id", profile.id)
		.order("created_at", { ascending: false })
		.order("post_id", { ascending: false })
		.limit(limit);
	if (cursor) {
		ownPostsQuery = ownPostsQuery.or(timelineCursorFilter(cursor, "id"));
		repostRowsQuery = repostRowsQuery.or(timelineCursorFilter(cursor, "post_id"));
	}

	const [ownPostsResult, repostRowsResult] = await Promise.all([ownPostsQuery, repostRowsQuery]);
	if (ownPostsResult.error) return { posts: [], error: ownPostsResult.error, nextCursor: null };
	if (repostRowsResult.error) return { posts: [], error: repostRowsResult.error, nextCursor: null };

	const { page, nextCursor } = mergeProfileTimelineCandidates(
		(ownPostsResult.data ?? []) as unknown as RawPost[],
		repostRowsResult.data ?? [],
		limit,
	);

	const repostPostIds = page.filter((item) => item.own === null).map((item) => item.id);
	const repostedPostsResult =
		repostPostIds.length > 0
			? await supabase.from("posts").select(POST_LIST_SELECT).in("id", repostPostIds)
			: { data: [] as unknown[], error: null };
	if (repostedPostsResult.error) return { posts: [], error: repostedPostsResult.error, nextCursor: null };
	const repostedPostById = new Map(
		((repostedPostsResult.data ?? []) as unknown as RawPost[]).map((post) => [post.id, post]),
	);

	const rawTimelinePosts = page.flatMap((item): RawPost[] => {
		if (item.own) return [{ ...item.own, repost_context: null }];
		const post = repostedPostById.get(item.id);
		// 見えない投稿（鍵・非表示・削除）と、自分の投稿のリポスト（元の投稿が自分の時刻に出る）は出さない
		if (!post || post.user_id === profile.id) return [];
		return [
			{
				...post,
				repost_context: {
					user_id: profile.id,
					username: profile.username,
					display_name: profile.display_name,
					avatar_url: profile.avatar_url,
					created_at: item.createdAt,
				},
			},
		];
	});

	return {
		posts: await enrichPostsWithCounts(supabase, rawTimelinePosts, currentUserId, { showMutedUserId: profile.id }),
		error: null,
		nextCursor,
	};
}

/** プロフィールの画像タブの 1 ページ（本人の画像付きの投稿。返信は含めない）。画像の有無は DB で絞る（#250） */
export async function getProfileImagePostsPage(
	supabase: SupabaseClient<Database>,
	profileId: string,
	currentUserId: string | null,
	options: { cursor?: TimelineCursor | undefined; limit?: number } = {},
): Promise<TimelinePageResult<Post>> {
	const limit = options.limit ?? LIST_PAGE_SIZE;
	let query = supabase
		.from("posts")
		.select(POST_LIST_SELECT)
		.eq("user_id", profileId)
		.is("parent_id", null)
		.not("image_urls", "is", null)
		// 空の配列は image_urls=neq.{} で外す（.neq は配列の値を {} に書き出さないので filter で渡す）
		.filter("image_urls", "neq", "{}")
		.order("created_at", { ascending: false })
		.order("id", { ascending: false })
		.limit(limit);
	if (options.cursor) query = query.or(timelineCursorFilter(options.cursor, "id"));

	const { data, error } = await query;
	if (error) return { posts: [], error, nextCursor: null };
	const rows = (data ?? []) as unknown as RawPost[];
	const nextCursor = buildTimelineNextCursor(rows, limit, (row) => ({ createdAt: row.created_at, id: row.id }));
	return {
		posts: await enrichPostsWithCounts(supabase, rows, currentUserId, { showMutedUserId: profileId }),
		error: null,
		nextCursor,
	};
}

/**
 * ブックマーク・いいねした投稿の 1 ページ（#243）。ブックマーク・いいねした日時の降順
 * （投稿の作成日時ではない）。続きの目印もその日時と post_id で作る。
 */
async function getReactedPostsPage(
	supabase: SupabaseClient<Database>,
	table: "bookmarks" | "likes",
	ownerId: string,
	currentUserId: string | null,
	cursor: TimelineCursor | undefined,
	limit = LIST_PAGE_SIZE,
): Promise<TimelinePageResult<Post>> {
	// bookmarks と likes は同じ形（user_id, post_id, created_at）なので、型は likes として扱う
	let query = supabase
		.from(table as "likes")
		.select("post_id, created_at")
		.eq("user_id", ownerId)
		.order("created_at", { ascending: false })
		.order("post_id", { ascending: false })
		.limit(limit);
	if (cursor) query = query.or(timelineCursorFilter(cursor, "post_id"));

	const { data: reactionRows, error } = await query;
	if (error) return { posts: [], error, nextCursor: null };
	const rows = reactionRows ?? [];
	const nextCursor = buildTimelineNextCursor(rows, limit, (row) => ({ createdAt: row.created_at, id: row.post_id }));
	const postIds = rows.map((row) => row.post_id);
	if (postIds.length === 0) return { posts: [], error: null, nextCursor };

	const { data: rawPosts, error: postsError } = await supabase
		.from("posts")
		.select(POST_LIST_SELECT)
		.in("id", postIds);
	if (postsError) return { posts: [], error: postsError, nextCursor: null };
	// in() は順序を保たないので、ブックマーク・いいねした順に並べ直す（見えない投稿はここで抜ける）
	const order = new Map(postIds.map((id, index) => [id, index]));
	const sorted = ((rawPosts ?? []) as unknown as RawPost[]).sort(
		(a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
	);
	const posts = await enrichPostsWithCounts(supabase, sorted, currentUserId, {
		// 自分のブックマーク・いいねは自分で選んだ投稿なので、ミュートした人の投稿も出す
		includeMutedUsers: ownerId === currentUserId,
	});
	// この一覧での並びの位置（ブックマーク・いいねした日時）を付ける。続きを下に足すときに使う
	const listedAt = new Map(rows.map((row) => [row.post_id, row.created_at]));
	return {
		posts: posts.map((post) => {
			const at = listedAt.get(post.id);
			return at ? { ...post, listed_at: at } : post;
		}),
		error: null,
		nextCursor,
	};
}

/** ブックマークした投稿（本人だけが見る）。見えなくなった投稿で目減りしたページは取り足す */
export async function getBookmarkedPostsPage(
	supabase: SupabaseClient<Database>,
	userId: string,
	cursor?: TimelineCursor,
): Promise<TimelinePageResult<Post>> {
	return fillTimelinePage((next) => getReactedPostsPage(supabase, "bookmarks", userId, userId, next), cursor);
}

/** いいねした投稿（プロフィールのいいねタブ、本人だけ）。見えなくなった投稿で目減りしたページは取り足す */
export async function getLikedPostsPage(
	supabase: SupabaseClient<Database>,
	profileId: string,
	currentUserId: string | null,
	cursor?: TimelineCursor,
): Promise<TimelinePageResult<Post>> {
	return fillTimelinePage((next) => getReactedPostsPage(supabase, "likes", profileId, currentUserId, next), cursor);
}

/** プロフィールの投稿数（読み込んだ件数ではなく、閲覧者に見える本人の投稿の数。返信を含む） */
export async function getProfilePostCount(supabase: SupabaseClient<Database>, profileId: string): Promise<number> {
	const { count, error } = await supabase
		.from("posts")
		.select("id", { count: "exact", head: true })
		.eq("user_id", profileId);
	if (error) console.error("[profile] post count query failed:", error);
	return count ?? 0;
}

export async function getPostReactionUsers(
	supabase: SupabaseClient<Database>,
	postId: string,
	actionType: ReactionType,
): Promise<ReactionUser[]> {
	type ReactionUsersRpc = (
		name: string,
		args: { target_post_id: string; action_type: ReactionType },
	) => PromiseLike<{ data: ReactionUser[] | null; error: { message: string } | null }>;

	// This RPC is introduced by migration 062; generated Supabase types are refreshed separately.
	const { data, error } = await (supabase.rpc as unknown as ReactionUsersRpc)("get_post_reaction_users", {
		target_post_id: postId,
		action_type: actionType,
	});
	if (error) {
		console.error("post reaction users query error (postId=%s, type=%s):", postId, actionType, error.message);
		throw new Error("リアクションしたユーザーの取得に失敗しました");
	}
	return data ?? [];
}

// ================================================================
// アニメ クエリ
// ================================================================

export interface AnimeListOptions {
	season?: string;
	broadcastYear?: string;
	broadcastSeason?: string;
	broadcastSeasons?: string[];
	scheduleRange?: { start: string; end: string };
	genre?: string;
	genres?: string[];
	studio?: string;
	producer?: string;
	source?: string;
	broadcastStatus?: Exclude<BroadcastStatus, "unknown">;
	sortBy?: "popular" | "trending" | "top_rated" | "created";
	listedByUserId?: string | null;
	/** 明示したanime.idのみに絞る（スケジュール等、対象集合が先に決まる文脈用） */
	ids?: number[];
	limit?: number;
	userId?: string | null;
	query?: string;
	/** この曜日（0=日曜 … 6=土曜）に放送する作品を並び順を保ったまま先頭へ寄せる（放送中タブの「本日放送」用） */
	prioritizeBroadcastDay?: number | null;
	/** 新しいシーズン（例: 2026-fall）から順に並べる。同じシーズン内は sortBy の並びを保つ */
	newestSeasonFirst?: boolean;
}

/**
 * 一覧表示に必要なカラムのみ（synopsis / title_romaji / 公式URL等の重い未使用
 * テキスト列を除外）。一覧は最大1000件をHTMLにシリアライズするため、
 * 行あたりのサイズがそのままページ重量になる。詳細ページは getAnime が全列を返す。
 */
const ANIME_LIST_BASE_COLUMN_NAMES = [
	"id",
	"title",
	"title_en",
	"cover_url",
	"episode_count",
	"type",
	"status",
	"season",
	"studio",
	"studio_en",
	"producer",
	"genre",
	"genre_en",
	"official_hashtag",
	"created_at",
	"broadcast_day",
	"broadcast_time",
	"broadcast_station",
	"broadcast_duration_minutes",
	"broadcast_room_pre_open_minutes",
	"broadcast_room_post_close_minutes",
	"aired_from",
	"aired_to",
	"room_type",
	"hidden_by_admin",
	"metadata_ready",
];

/** ベーステーブル（anime）用 — computed_broadcast_status はビューにしかない */
const ANIME_LIST_BASE_COLUMNS = ANIME_LIST_BASE_COLUMN_NAMES.join(", ");
const ANIME_LIST_COLUMNS = [...ANIME_LIST_BASE_COLUMN_NAMES, "computed_broadcast_status"].join(", ");

/** applyAnimeListFilters が扱う共有フィルター条件 */
interface AnimeFilterInput {
	season?: string | undefined;
	broadcastSeason?: string | undefined;
	broadcastSeasons?: string[] | undefined;
	scheduleRange?: { start: string; end: string } | undefined;
	genre?: string | undefined;
	genres?: string[] | undefined;
	studio?: string | undefined;
	producer?: string | undefined;
	source?: string | undefined;
	broadcastStatus?: string | undefined;
	query?: string | undefined;
	listedAnimeIds?: number[] | null | undefined;
}

/** PostgREST クエリビルダーが持つ、フィルター適用に必要なメソッド群 */
interface AnimeFilterQuery<T> {
	eq(column: string, value: string | boolean): T;
	or(filters: string): T;
	in(column: string, values: (string | number)[]): T;
	not(column: string, operator: string, value: null): T;
	contains(column: string, value: string[]): T;
	gte(column: string, value: string): T;
	lt(column: string, value: string): T;
}

/**
 * アニメ一覧系クエリ（一覧・件数・候補ID取得）で共通のフィルター適用。
 * getAnimeList / getAnimeListPage / getAnimeCount で同じ条件を重複記述していたのを一元化する。
 * computed_broadcast_status で絞る broadcastStatus はビュー専用列なのでベーステーブルには渡さないこと。
 */
function applyAnimeListFilters<T extends AnimeFilterQuery<T>>(
	query: T,
	filters: AnimeFilterInput,
	seasonFilter: string | null,
): T {
	const selectedGenres = normalizeGenreFilters(filters.genres ?? filters.genre);
	let q = query.eq("metadata_ready", true);
	if (filters.listedAnimeIds) q = q.in("id", filters.listedAnimeIds);
	if (filters.season) q = q.eq("season", filters.season);
	if (seasonFilter) q = q.or(seasonFilter);
	if (filters.scheduleRange) {
		q = q
			.not("broadcast_day", "is", null)
			.or(`aired_from.is.null,aired_from.lte.${filters.scheduleRange.end}`)
			.or(`aired_to.is.null,aired_to.gte.${filters.scheduleRange.start}`);
	}
	q = applyGenreFilters(q, selectedGenres);
	if (filters.studio) q = q.or(arrayContainsAny(["studio", "studio_en"], filters.studio));
	if (filters.producer) q = q.contains("producer", [filters.producer]);
	if (filters.source) q = q.eq("source", filters.source);
	if (filters.broadcastStatus) q = q.eq("computed_broadcast_status", filters.broadcastStatus);
	if (filters.query) q = q.or(buildTitleSearchFilter(filters.query));
	return q;
}

/**
 * アニメ一覧を取得する（season / status フィルター対応）
 */
export async function getAnimeList(
	supabase: SupabaseClient<Database>,
	options: AnimeListOptions = {},
): Promise<Anime[]> {
	const {
		season,
		broadcastYear,
		broadcastSeason,
		broadcastSeasons,
		scheduleRange,
		genre,
		genres,
		studio,
		producer,
		source,
		broadcastStatus,
		sortBy = "created",
		listedByUserId,
		limit = 20,
		userId,
		query: searchQuery,
	} = options;
	const selectedGenres = normalizeGenreFilters(genres ?? genre);
	const listedIds = listedByUserId ? await getListedAnimeIds(supabase, listedByUserId) : null;
	if (listedIds && listedIds.length === 0) return [];
	const listedAnimeIds =
		options.ids != null
			? listedIds
				? listedIds.filter((id) => options.ids?.includes(id))
				: options.ids
			: listedIds;
	if (listedAnimeIds && listedAnimeIds.length === 0) return [];

	const seasonFilter = buildSeasonFilter(
		broadcastYear,
		broadcastSeasons?.length ? broadcastSeasons : broadcastSeason,
	);
	const query = applyAnimeListFilters(
		supabase
			.from("anime_with_computed_broadcast_status")
			.select(ANIME_LIST_COLUMNS)
			.order("created_at", { ascending: false })
			.limit(limit),
		{
			season,
			broadcastSeason,
			broadcastSeasons,
			scheduleRange,
			genre,
			genres,
			studio,
			producer,
			source,
			broadcastStatus,
			query: searchQuery,
			listedAnimeIds,
		},
		seasonFilter,
	);

	const { data, error } = await query;
	const rows =
		error || !data ? await getAnimeListRowsFromBaseTable(supabase, options, seasonFilter, listedAnimeIds) : data;
	if (rows.length === 0) return [];

	const mappedAnimes = (rows as Record<string, unknown>[])
		.map((row, index) => ({ anime: toAnime(row), index }))
		.filter(({ anime }) => !broadcastStatus || anime.computed_broadcast_status === broadcastStatus);
	await sortAnimeListItems(supabase, mappedAnimes, sortBy, selectedGenres);
	const animes: Anime[] = mappedAnimes.map(({ anime }) => anime);
	if (userId) return enrichAnimeWithUserEntries(supabase, animes, userId);
	return animes;
}

export interface AnimeListPageResult {
	items: Anime[];
	total: number;
}

/** 候補ID並べ替え用の軽量行（重い一覧列は含めない） */
export type AnimeCandidate = {
	id: number;
	created_at: string;
	genre: string[] | null;
	genre_en: string[] | null;
	broadcast_day?: number | null;
	season?: string | null;
};

/**
 * 候補配列を sortBy に従って並べ、ページ用に並んだ ID 配列（文字列）を返す純関数。
 * DB 側で created_at DESC 済みの前提で、配列インデックスを created 順のタイブレークに使う。
 * 既存の sortAnimeListItems と同じ優先順位（metric → top_rated件数 → ジャンル一致 → 新着）を再現する。
 */
export function rankAnimeCandidateIds(
	candidates: AnimeCandidate[],
	metrics: Map<string, { primary: number; secondary: number }>,
	sortBy: NonNullable<AnimeListOptions["sortBy"]>,
	selectedGenres: string[],
): string[] {
	const genreMatch = (c: AnimeCandidate): number => {
		if (selectedGenres.length === 0) return 0;
		const set = new Set([...(c.genre ?? []), ...(c.genre_en ?? [])].map((g) => g.toLowerCase()));
		return selectedGenres.reduce((n, g) => n + (set.has(g.toLowerCase()) ? 1 : 0), 0);
	};
	const withIndex = candidates.map((c, index) => ({ c, index }));

	if (sortBy === "created") {
		withIndex.sort((a, b) => (selectedGenres.length ? genreMatch(b.c) - genreMatch(a.c) : 0) || a.index - b.index);
		return withIndex.map(({ c }) => String(c.id));
	}

	withIndex.sort((a, b) => {
		const am = metrics.get(String(a.c.id));
		const bm = metrics.get(String(b.c.id));
		const primaryDelta = (bm?.primary ?? 0) - (am?.primary ?? 0);
		if (primaryDelta !== 0) return primaryDelta;
		if (sortBy === "top_rated") {
			const secondaryDelta = (bm?.secondary ?? 0) - (am?.secondary ?? 0);
			if (secondaryDelta !== 0) return secondaryDelta;
		}
		if (selectedGenres.length) {
			const genreDelta = genreMatch(b.c) - genreMatch(a.c);
			if (genreDelta !== 0) return genreDelta;
		}
		return a.index - b.index;
	});
	return withIndex.map(({ c }) => String(c.id));
}

const SEASON_SORT_INDEX: Record<string, number> = { winter: 0, spring: 1, summer: 2, fall: 3 };

/** "2026-fall" 形式のシーズンを新旧比較用の数値にする。形式どおりでなければ null（並びの最後へ） */
export function seasonSortKey(season: string | null | undefined): number | null {
	const match = season?.match(/^(\d{4})-(winter|spring|summer|fall)$/);
	if (!match) return null;
	return Number(match[1]) * 4 + (SEASON_SORT_INDEX[match[2] ?? ""] ?? 0);
}

/** 並び済みの ID 配列を新しいシーズン順に並べ直す純関数。同じシーズン内は元の相対順を保つ */
export function sortIdsByNewestSeason(orderedIds: string[], candidates: AnimeCandidate[]): string[] {
	const keys = new Map(candidates.map((c) => [String(c.id), seasonSortKey(c.season)]));
	const rank = (id: string) => keys.get(id) ?? Number.NEGATIVE_INFINITY;
	// -Infinity 同士の差は NaN になるので 0（同順位）に倒す
	return [...orderedIds].sort((a, b) => rank(b) - rank(a) || 0);
}

/** 並び済みの ID 配列のうち、指定曜日に放送する作品を相対順を保ったまま先頭へ寄せる純関数 */
export function moveBroadcastDayFirst(
	orderedIds: string[],
	candidates: AnimeCandidate[],
	broadcastDay: number,
): string[] {
	const dayIds = new Set(candidates.filter((c) => c.broadcast_day === broadcastDay).map((c) => String(c.id)));
	if (dayIds.size === 0) return orderedIds;
	return [...orderedIds.filter((id) => dayIds.has(id)), ...orderedIds.filter((id) => !dayIds.has(id))];
}

/** 並べ替え用の値（シーズンの新旧・人気・話題・評価）を作品の列と並べたビュー（144） */
const ANIME_LIST_SORTABLE_VIEW = "anime_list_sortable";
/** 放送中タブでアプリ側の並べ替えに使う列 */
const ANIME_CANDIDATE_BASE_COLUMNS = ["id", "created_at", "genre", "genre_en", "broadcast_day", "season"];
/** 候補を全件取る経路（放送中タブ）の安全上限。放送中の作品は数百件程度の想定 */
const MAX_ANIME_CANDIDATES = 5000;

type AnimeSortableRow = {
	id: number;
	list_count?: number | null;
	recent_count?: number | null;
	avg_score?: number | null;
	score_count?: number | null;
};

/**
 * ページ分けで取る軽量列（重い一覧列は現在ページの ID だけ後段でまとめて取る）。
 * 集計は並び順に要るものだけを取る。使わない集計の JOIN を planner が省けるので、
 * 集計を3つとも取るより本番で約3割速い。
 */
function animeSortableColumns(sortBy: NonNullable<AnimeListOptions["sortBy"]>): string[] {
	if (sortBy === "popular") return ["id", "list_count"];
	if (sortBy === "trending") return ["id", "recent_count"];
	if (sortBy === "top_rated") return ["id", "avg_score", "score_count"];
	return ["id"];
}
type AnimeMetric = { primary: number; secondary: number };

function fromAnimeListSortable(supabase: SupabaseClient<Database>) {
	return supabase.from(ANIME_LIST_SORTABLE_VIEW);
}

/**
 * sortBy ごとの DB 側の並び（すべて降順・NULL は最後）。
 *
 * 人気・話題・評価が同点のときは新しいシーズンを先にする。登録がある作品はまだ少なく大半が
 * 0件で同点になるため、登録順のままだと最後に一括で取り込んだ古い作品が上位に来てしまう。
 * 最後に created_at と id を足して順番を一意にする。一括取り込みで created_at が同じ作品が多く、
 * 一意でないとページを送るたびに同時刻の作品の並びが変わり、重複・欠落が起きるため。
 */
export function animeListOrderColumns(
	sortBy: NonNullable<AnimeListOptions["sortBy"]>,
	newestSeasonFirst: boolean,
	rankByGenreMatch = false,
): string[] {
	const columns: string[] = [];
	if (newestSeasonFirst) columns.push("season_sort_key");
	if (sortBy === "popular") columns.push("list_count");
	else if (sortBy === "trending") columns.push("recent_count");
	else if (sortBy === "top_rated") columns.push("rating_sort_score", "score_count");
	// 選んだタグに多く当てはまる作品を先に（rankAnimeCandidateIds と同じく、集計値の次に効かせる）
	if (rankByGenreMatch) columns.push("genre_match");
	if (sortBy !== "created" && !newestSeasonFirst) columns.push("season_sort_key");
	columns.push("created_at", "id");
	return columns;
}

/** ビューの集計列を、一覧カードに出す値（rankAnimeCandidateIds の metrics と同じ形）にする */
function metricFromSortableRow(
	row: AnimeSortableRow,
	sortBy: Exclude<NonNullable<AnimeListOptions["sortBy"]>, "created">,
): AnimeMetric {
	if (sortBy === "popular") return { primary: Number(row.list_count ?? 0), secondary: 0 };
	if (sortBy === "trending") return { primary: Number(row.recent_count ?? 0), secondary: 0 };
	const scoreCount = Number(row.score_count ?? 0);
	return { primary: normalizeAverageScore(Number(row.avg_score ?? 0), scoreCount) ?? 0, secondary: scoreCount };
}

function metricsFromSortableRows(
	rows: AnimeSortableRow[],
	sortBy: NonNullable<AnimeListOptions["sortBy"]>,
): Map<string, AnimeMetric> {
	if (sortBy === "created") return new Map();
	return new Map(rows.map((row) => [String(row.id), metricFromSortableRow(row, sortBy)]));
}

/** 範囲を指定した取得の順番を付ける（すべて降順・NULL は最後） */
function orderAnimeQuery<T extends { order(column: string, options: object): T }>(query: T, orderColumns: string[]): T {
	return orderColumns.reduce((q, column) => q.order(column, { ascending: false, nullsFirst: false }), query);
}

/** 絞り込み後の件数だけを数える（一致数の並びに関係なく、ビューで数えられる） */
async function countAnimeSortable(
	supabase: SupabaseClient<Database>,
	filters: AnimeFilterInput,
	seasonFilter: string | null,
): Promise<number | null> {
	const { count, error } = await applyAnimeListFilters(
		fromAnimeListSortable(supabase).select("id", { count: "exact", head: true }),
		filters,
		seasonFilter,
	);
	if (error) {
		console.error("countAnimeSortable error:", error);
		return null;
	}
	return count ?? 0;
}

/**
 * 絞り込み・並べ替え・ページ分け・件数を DB で行う（#322）。
 * offset が件数を超えると PostgREST は範囲外エラー（PGRST103）を返すので、そのときは件数だけ取り直す。
 */
async function fetchAnimeSortedPage(
	supabase: SupabaseClient<Database>,
	filters: AnimeFilterInput,
	seasonFilter: string | null,
	orderColumns: string[],
	selectColumns: string[],
	offset: number,
	limit: number,
	/** 一致数で並べるときの、表記をそろえた選択タグ（並べないときは空） */
	rankGenres: string[] = [],
): Promise<{ rows: AnimeSortableRow[]; total: number } | null> {
	if (rankGenres.length > 0) {
		return fetchAnimeGenreRankedPage(
			supabase,
			filters,
			seasonFilter,
			orderColumns,
			selectColumns,
			offset,
			limit,
			rankGenres,
		);
	}

	const { data, error, count } = await orderAnimeQuery(
		applyAnimeListFilters(
			fromAnimeListSortable(supabase).select(selectColumns.join(", "), { count: "exact" }),
			filters,
			seasonFilter,
		),
		orderColumns,
	).range(offset, offset + limit - 1);

	if (error?.code === "PGRST103") {
		const total = await countAnimeSortable(supabase, filters, seasonFilter);
		return total === null ? null : { rows: [], total };
	}
	if (error || !data) {
		console.error("fetchAnimeSortedPage error:", error);
		return null;
	}
	// 取得する列は並び順に応じて実行時に組み立てるので、型は読み取れない
	return { rows: data as unknown as AnimeSortableRow[], total: count ?? data.length };
}

/**
 * 選んだタグの一致数（genre_match）で並べる経路。一致数は選んだタグで決まるので、引数を受け取る
 * 関数（145）から1ページ分を取る。
 *
 * - GET で呼ぶ。POST だと PostgREST が関数を間接的に呼び出す形になり、planner が関数を展開できず
 *   絞り込みが効かない（本番で 84 件に絞っても約0.55秒）。GET なら展開されビューと同程度になる。
 * - 件数は関数経由で数えると遅いので、同じ絞り込みのビューで並行して数える（一致数は件数に関係しない）。
 * - PostgREST は関数の結果を並べ替えるとき、並べ替えに使う列も select に含まれている必要がある。
 */
async function fetchAnimeGenreRankedPage(
	supabase: SupabaseClient<Database>,
	filters: AnimeFilterInput,
	seasonFilter: string | null,
	orderColumns: string[],
	selectColumns: string[],
	offset: number,
	limit: number,
	rankGenres: string[],
): Promise<{ rows: AnimeSortableRow[]; total: number } | null> {
	const columns = [...new Set([...selectColumns, ...orderColumns])].join(", ");
	const [page, total] = await Promise.all([
		orderAnimeQuery(
			applyAnimeListFilters(
				supabase.rpc("anime_list_with_genre_match", { p_genres: rankGenres }, { get: true }).select(columns),
				filters,
				seasonFilter,
			),
			orderColumns,
		).range(offset, offset + limit - 1),
		countAnimeSortable(supabase, filters, seasonFilter),
	]);
	if (page.error || !page.data || total === null) {
		if (page.error) console.error("fetchAnimeGenreRankedPage error:", page.error);
		return null;
	}
	return { rows: page.data as unknown as AnimeSortableRow[], total };
}

/**
 * 候補を全件取る（放送中タブのように、DB で表せない並べ方をアプリ側でする経路用）。
 * PostgREST の max_rows で1回の取得が切られるので、返ってきた件数ずつ進めて空になるまで取る。
 */
async function fetchAllAnimeCandidates(
	supabase: SupabaseClient<Database>,
	filters: AnimeFilterInput,
	seasonFilter: string | null,
	sortableColumns: string[],
): Promise<(AnimeCandidate & AnimeSortableRow)[] | null> {
	const columns = [...new Set([...ANIME_CANDIDATE_BASE_COLUMNS, ...sortableColumns])].join(", ");
	const rows: (AnimeCandidate & AnimeSortableRow)[] = [];
	while (rows.length < MAX_ANIME_CANDIDATES) {
		const { data, error } = await applyAnimeListFilters(
			fromAnimeListSortable(supabase).select(columns),
			filters,
			seasonFilter,
		)
			.order("created_at", { ascending: false })
			.order("id", { ascending: false })
			.range(rows.length, MAX_ANIME_CANDIDATES - 1);
		if (error || !data) {
			console.error("fetchAllAnimeCandidates error:", error);
			return null;
		}
		if (data.length === 0) return rows;
		rows.push(...(data as unknown as (AnimeCandidate & AnimeSortableRow)[]));
	}
	console.warn(`fetchAllAnimeCandidates: truncated at ${MAX_ANIME_CANDIDATES} candidates`);
	return rows;
}

/**
 * アニメ一覧を1ページ分だけ取得する。
 *
 * 並べ替え・ページ分け・件数は anime_list_sortable（144）で DB に任せ、重い一覧列は現在ページの
 * ID 群（最大 pageSize 件）だけ後段でまとめて取得する。以前は候補をアプリに取ってきて並べていたため、
 * PostgREST の max_rows（本番 1000）で候補が切れていた（#322）。
 * 放送中タブの「本日放送を先頭に」だけは DB の並びで表せないので、候補を全件取ってアプリで並べる。
 */
export async function getAnimeListPage(
	supabase: SupabaseClient<Database>,
	options: AnimeListOptions & { page?: number; pageSize?: number },
): Promise<AnimeListPageResult> {
	const { page = 1, pageSize = 50, sortBy = "created", userId, listedByUserId } = options;
	const selectedGenres = normalizeGenreFilters(options.genres ?? options.genre);

	const listedAnimeIds = listedByUserId ? await getListedAnimeIds(supabase, listedByUserId) : null;
	if (listedAnimeIds && listedAnimeIds.length === 0) return { items: [], total: 0 };

	const seasonFilter = buildSeasonFilter(
		options.broadcastYear,
		options.broadcastSeasons?.length ? options.broadcastSeasons : options.broadcastSeason,
	);
	const filters: AnimeFilterInput = {
		season: options.season,
		broadcastSeason: options.broadcastSeason,
		broadcastSeasons: options.broadcastSeasons,
		scheduleRange: options.scheduleRange,
		genre: options.genre,
		genres: options.genres,
		studio: options.studio,
		producer: options.producer,
		source: options.source,
		broadcastStatus: options.broadcastStatus,
		query: options.query,
		listedAnimeIds,
	};
	const start = Math.max(0, (page - 1) * pageSize);

	let total: number;
	let pageIds: string[];
	let metrics: Map<string, AnimeMetric>;
	if (options.prioritizeBroadcastDay != null) {
		const candidates = await fetchAllAnimeCandidates(supabase, filters, seasonFilter, animeSortableColumns(sortBy));
		if (!candidates) return { items: [], total: 0 };
		total = candidates.length;
		metrics = metricsFromSortableRows(candidates, sortBy);
		// 優先順位: 本日放送 → 新しいシーズン → sortBy の並び（いずれも安定な並べ替えを重ねる）
		let orderedIds = rankAnimeCandidateIds(candidates, metrics, sortBy, selectedGenres);
		if (options.newestSeasonFirst) orderedIds = sortIdsByNewestSeason(orderedIds, candidates);
		orderedIds = moveBroadcastDayFirst(orderedIds, candidates, options.prioritizeBroadcastDay);
		pageIds = orderedIds.slice(start, start + pageSize);
	} else {
		// 同じ種類のタグは OR で絞るので、2つ以上選ぶと一致数が作品ごとに変わる（1つなら全件同じ）
		const rankByGenreMatch = selectedGenres.length >= 2;
		const result = await fetchAnimeSortedPage(
			supabase,
			filters,
			seasonFilter,
			animeListOrderColumns(sortBy, Boolean(options.newestSeasonFirst), rankByGenreMatch),
			animeSortableColumns(sortBy),
			start,
			pageSize,
			rankByGenreMatch ? selectedGenres : [],
		);
		if (!result) return { items: [], total: 0 };
		total = result.total;
		pageIds = result.rows.map((row) => String(row.id));
		metrics = metricsFromSortableRows(result.rows, sortBy);
	}
	if (total === 0 || pageIds.length === 0) return { items: [], total };

	const animes = await fetchAnimesByIds(supabase, pageIds);

	// メトリクス値を一覧カード表示用に反映（sortAnimeListItems と同じ規則）
	for (const anime of animes) {
		const metric = metrics.get(anime.id);
		if (!metric) continue;
		if (sortBy === "popular") anime.list_count = metric.primary;
		if (sortBy === "trending") anime.recent_count = metric.primary;
		if (sortBy === "top_rated") {
			anime.avg_score = normalizeAverageScore(metric.primary, metric.secondary);
			anime.score_count = metric.secondary;
		}
	}

	if (userId) return { items: await enrichAnimeWithUserEntries(supabase, animes, userId), total };
	return { items: animes, total };
}

export async function getAnimeCount(
	supabase: SupabaseClient<Database>,
	options: Pick<
		AnimeListOptions,
		| "genre"
		| "genres"
		| "broadcastYear"
		| "broadcastSeason"
		| "broadcastSeasons"
		| "studio"
		| "producer"
		| "source"
		| "query"
	>,
): Promise<number> {
	const {
		genre,
		genres,
		broadcastYear,
		broadcastSeason,
		broadcastSeasons,
		studio,
		producer,
		source,
		query: searchQuery,
	} = options;
	const selectedGenres = normalizeGenreFilters(genres ?? genre);

	let q = supabase
		.from("anime_with_computed_broadcast_status")
		.select("id", { count: "exact", head: true })
		.eq("metadata_ready", true);

	const seasonFilter = buildSeasonFilter(
		broadcastYear,
		broadcastSeasons?.length ? broadcastSeasons : broadcastSeason,
	);
	if (seasonFilter) q = q.or(seasonFilter);
	q = applyGenreFilters(q, selectedGenres);
	if (studio) q = q.or(arrayContainsAny(["studio", "studio_en"], studio));
	if (producer) q = q.contains("producer", [producer]);
	if (source) q = q.eq("source", source);
	if (searchQuery) q = q.or(buildTitleSearchFilter(searchQuery));

	const { count, error } = await q;

	if (error || count === null) {
		let fallback = supabase.from("anime").select("id", { count: "exact", head: true }).eq("metadata_ready", true);
		if (seasonFilter) fallback = fallback.or(seasonFilter);
		fallback = applyGenreFilters(fallback, selectedGenres);
		if (studio) fallback = fallback.or(arrayContainsAny(["studio", "studio_en"], studio));
		if (producer) fallback = fallback.contains("producer", [producer]);
		if (source) fallback = fallback.eq("source", source);
		if (searchQuery) fallback = fallback.or(buildTitleSearchFilter(searchQuery));
		const { count: fallbackCount } = await fallback;
		return fallbackCount ?? 0;
	}

	return count;
}

async function getAnimeListRowsFromBaseTable(
	supabase: SupabaseClient<Database>,
	options: AnimeListOptions,
	seasonFilter: string | null,
	listedAnimeIds: number[] | null = null,
): Promise<Record<string, unknown>[]> {
	const { season, scheduleRange, genre, genres, studio, producer, source, limit = 20, query: searchQuery } = options;
	const selectedGenres = normalizeGenreFilters(genres ?? genre);

	let query = supabase
		.from("anime")
		.select(ANIME_LIST_BASE_COLUMNS)
		.eq("metadata_ready", true)
		.order("created_at", { ascending: false })
		.limit(limit);

	if (listedAnimeIds) query = query.in("id", listedAnimeIds);
	if (season) query = query.eq("season", season);
	if (seasonFilter) query = query.or(seasonFilter);
	if (scheduleRange) {
		query = query
			.not("broadcast_day", "is", null)
			.or(`aired_from.is.null,aired_from.lte.${scheduleRange.end}`)
			.or(`aired_to.is.null,aired_to.gte.${scheduleRange.start}`);
	}
	query = applyGenreFilters(query, selectedGenres);
	if (studio) query = query.or(arrayContainsAny(["studio", "studio_en"], studio));
	if (producer) query = query.contains("producer", [producer]);
	if (source) query = query.eq("source", source);
	if (searchQuery) query = query.or(buildTitleSearchFilter(searchQuery));

	const { data } = await query;
	return (data ?? []) as unknown as Record<string, unknown>[];
}

export function buildSeasonFilter(year: string | undefined, seasons: string | string[] | undefined): string | null {
	// 年は4桁数字のみ受け付ける（.or() 文字列への注入を防ぐ）
	const trimmedYear = year?.trim();
	const normalizedYear = trimmedYear && /^\d{4}$/.test(trimmedYear) ? trimmedYear : undefined;
	const normalizedSeasons = [
		...new Set((Array.isArray(seasons) ? seasons : [seasons]).map((season) => season?.trim()).filter(Boolean)),
	] as string[];
	if (!normalizedYear && normalizedSeasons.length === 0) return null;

	if (normalizedYear && normalizedSeasons.length) {
		return normalizedSeasons
			.flatMap((season) => seasonSearchTerms(season))
			.map((term) => `season.ilike.${quoteOrFilterValue(`${normalizedYear}%${term}`)}`)
			.join(",");
	}

	if (normalizedYear) return `season.ilike.${quoteOrFilterValue(`${normalizedYear}%`)}`;

	return normalizedSeasons
		.flatMap((season) => seasonSearchTerms(season))
		.flatMap((term) => [
			`season.ilike.${quoteOrFilterValue(`%${term}`)}`,
			`season.ilike.${quoteOrFilterValue(`%-${term}`)}`,
		])
		.join(",");
}

/**
 * PostgREST の .or() フィルターに埋め込む値を二重引用符リテラル化する。
 * カンマ・括弧はフィルター構文のトークンとして解釈され条件注入につながるため、
 * ユーザー入力を .or() 文字列に連結する際は必ずこれで包むこと。
 */
export function quoteOrFilterValue(value: string): string {
	return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * title / title_en / title_yomi の部分一致検索用 .or() フィルターを生成する
 * （入力は引用符リテラル化される）。title_yomi はしょぼい由来のひらがな読みで、
 * かな入力からカタカナ題・英字題（BEYBLADE X等）を引けるようにする。
 */
export function buildTitleSearchFilter(searchQuery: string): string {
	const pattern = quoteOrFilterValue(`%${escapeIlikePattern(searchQuery)}%`);
	return `title.ilike.${pattern},title_en.ilike.${pattern},title_yomi.ilike.${pattern},source.ilike.${pattern}`;
}

/**
 * 作品名（日本語題・英題・読み）が検索語と同じ（exact）、または検索語で始まる（prefix）作品の .or() フィルター。
 * 候補を数件に絞る検索で、検索語に近い作品を先に並べるために使う。大文字・小文字は区別しない。
 * 原作の名前（source）は見ない（題名に検索語が無い作品を、題名が合う作品より前に出さない）。
 */
export function buildTitleMatchFilter(searchQuery: string, match: "exact" | "prefix"): string {
	const escaped = escapeIlikePattern(searchQuery);
	const pattern = quoteOrFilterValue(match === "prefix" ? `${escaped}%` : escaped);
	return `title.ilike.${pattern},title_en.ilike.${pattern},title_yomi.ilike.${pattern}`;
}

/**
 * 配列の列のどれかが value を含む、という .or() フィルター。
 * 配列リテラルの中身のエスケープに加えて、リテラル全体も引用符で包む。包まないと、値に `{` や `}` が
 * 入ったときに PostgREST がそこで値の終わりと読み、式が壊れて 400 になる。
 */
function arrayContainsAny(columns: string[], value: string) {
	const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
	const literal = quoteOrFilterValue(`{"${escaped}"}`);
	return columns.map((column) => `${column}.cs.${literal}`).join(",");
}

function buildGenreFilter(genres: string[]): string {
	return genres
		.filter(Boolean)
		.map((genre) => arrayContainsAny(["genre", "genre_en"], genre))
		.join(",");
}

// 同じ種類(ジャンル/テーマ/対象層)のタグは OR、種類をまたぐと AND。
// PostgREST では or フィルターを重ねると AND になるので、種類ごとに or を 1 つ足す。
function applyGenreFilters<T extends { or(filters: string): T }>(query: T, genres: string[]): T {
	return groupGenreFilters(genres).reduce((q, group) => q.or(buildGenreFilter(group)), query);
}

function normalizeGenreFilters(value: string | string[] | undefined): string[] {
	const rawGenres = Array.isArray(value) ? value : (value ?? "").split(",");
	return translateAnimeGenres(rawGenres.map((genre) => genre.trim()).filter(Boolean));
}

function countGenreMatches(anime: Anime, selectedGenres: string[]): number {
	const animeGenres = new Set(
		[...(anime.genre ?? []), ...(anime.genre_en ?? [])].map((genre) => genre.toLowerCase()),
	);
	return selectedGenres.reduce((count, genre) => count + (animeGenres.has(genre.toLowerCase()) ? 1 : 0), 0);
}

async function getListedAnimeIds(supabase: SupabaseClient<Database>, userId: string): Promise<number[]> {
	const { data, error } = await supabase.from("user_anime_list").select("anime_id").eq("user_id", userId);
	if (error || !data) return [];
	return data.map((row) => Number(row.anime_id)).filter((id) => Number.isFinite(id));
}

async function sortAnimeListItems(
	supabase: SupabaseClient<Database>,
	items: { anime: Anime; index: number }[],
	sortBy: NonNullable<AnimeListOptions["sortBy"]>,
	selectedGenres: string[],
): Promise<void> {
	if (items.length === 0) return;

	if (sortBy === "created") {
		if (selectedGenres.length) {
			items.sort(
				(a, b) =>
					countGenreMatches(b.anime, selectedGenres) - countGenreMatches(a.anime, selectedGenres) ||
					a.index - b.index,
			);
		}
		return;
	}

	const metrics = await getAnimeRankingMetrics(
		supabase,
		items.map(({ anime }) => anime.id),
		sortBy,
	);
	for (const { anime } of items) {
		const metric = metrics.get(anime.id);
		if (!metric) continue;
		if (sortBy === "popular") anime.list_count = metric.primary;
		if (sortBy === "trending") anime.recent_count = metric.primary;
		if (sortBy === "top_rated") {
			anime.avg_score = normalizeAverageScore(metric.primary, metric.secondary);
			anime.score_count = metric.secondary;
		}
	}

	items.sort((a, b) => {
		const aMetric = metrics.get(a.anime.id);
		const bMetric = metrics.get(b.anime.id);
		const metricDelta = (bMetric?.primary ?? 0) - (aMetric?.primary ?? 0);
		if (metricDelta !== 0) return metricDelta;
		if (sortBy === "top_rated") {
			const scoreCountDelta = (bMetric?.secondary ?? 0) - (aMetric?.secondary ?? 0);
			if (scoreCountDelta !== 0) return scoreCountDelta;
		}
		if (selectedGenres.length) {
			const genreDelta = countGenreMatches(b.anime, selectedGenres) - countGenreMatches(a.anime, selectedGenres);
			if (genreDelta !== 0) return genreDelta;
		}
		return a.index - b.index;
	});
}

/**
 * 一覧カードに出す平均スコア（公開リストの評価のみ。作品ページの値と同じ anime_top_rated）。
 * 取得に失敗したときは score_count を入れずに返す（「評価なし」と区別するため）
 */
export async function attachAnimeAverageScores(supabase: SupabaseClient<Database>, animes: Anime[]): Promise<void> {
	const missing = animes.filter((anime) => anime.score_count == null);
	const ids = missing.map((anime) => Number(anime.id)).filter((id) => Number.isFinite(id));
	if (ids.length === 0) return;
	const { data, error } = await supabase
		.from("anime_top_rated")
		.select("anime_id, avg_score, score_count")
		.in("anime_id", ids);
	if (error) {
		console.error("[attachAnimeAverageScores]", error);
		return;
	}
	const rows = new Map((data ?? []).map((row) => [String(row.anime_id), row]));
	for (const anime of missing) {
		const row = rows.get(anime.id);
		const count = Number(row?.score_count ?? 0);
		anime.score_count = count;
		anime.avg_score = normalizeAverageScore(Number(row?.avg_score ?? 0), count);
	}
}

async function getAnimeRankingMetrics(
	supabase: SupabaseClient<Database>,
	animeIds: string[],
	sortBy: Exclude<NonNullable<AnimeListOptions["sortBy"]>, "created">,
): Promise<Map<string, { primary: number; secondary: number }>> {
	const ids = animeIds.map(Number).filter((id) => Number.isFinite(id));
	if (ids.length === 0) return new Map();

	if (sortBy === "popular") {
		const { data } = await supabase.from("anime_popularity").select("anime_id, list_count").in("anime_id", ids);
		return new Map(
			(data ?? []).map((row) => [String(row.anime_id), { primary: Number(row.list_count ?? 0), secondary: 0 }]),
		);
	}

	if (sortBy === "trending") {
		const { data } = await supabase.from("anime_trending").select("anime_id, recent_count").in("anime_id", ids);
		return new Map(
			(data ?? []).map((row) => [String(row.anime_id), { primary: Number(row.recent_count ?? 0), secondary: 0 }]),
		);
	}

	const { data } = await supabase
		.from("anime_top_rated")
		.select("anime_id, avg_score, score_count")
		.in("anime_id", ids);
	return new Map(
		(data ?? []).map((row) => [
			String(row.anime_id),
			{
				primary: normalizeAverageScore(Number(row.avg_score ?? 0), Number(row.score_count ?? 0)) ?? 0,
				secondary: Number(row.score_count ?? 0),
			},
		]),
	);
}

function seasonSearchTerms(season: string): string[] {
	const aliases: Record<string, string[]> = {
		春: ["春", "spring"],
		夏: ["夏", "summer"],
		秋: ["秋", "autumn", "fall"],
		冬: ["冬", "winter"],
		spring: ["spring", "春"],
		summer: ["summer", "夏"],
		autumn: ["autumn", "fall", "秋"],
		fall: ["fall", "autumn", "秋"],
		winter: ["winter", "冬"],
	};

	return [...new Set(aliases[season.toLowerCase()] ?? [season])];
}

/**
 * アニメ詳細を取得する（全集計フィールド + ログインユーザーのエントリ付き）
 */
export async function getAnime(
	supabase: SupabaseClient<Database>,
	animeId: string,
	userId?: string | null,
): Promise<Anime | null> {
	const { data, error } = await supabase
		.from("anime_with_computed_broadcast_status")
		.select("*")
		.eq("id", Number(animeId))
		.maybeSingle();

	const animeRow =
		error || !data ? (await supabase.from("anime").select("*").eq("id", Number(animeId)).maybeSingle()).data : data;

	if (!animeRow) return null;

	const anime = toAnime(animeRow as Record<string, unknown>);

	const [popularityRes, trendingRes, topRatedRes] = await Promise.all([
		supabase
			.from("anime_popularity" as never)
			.select("list_count")
			.eq("anime_id", animeId)
			.maybeSingle(),
		supabase
			.from("anime_trending" as never)
			.select("recent_count")
			.eq("anime_id", animeId)
			.maybeSingle(),
		supabase
			.from("anime_top_rated" as never)
			.select("avg_score, score_count")
			.eq("anime_id", animeId)
			.maybeSingle(),
	]);

	anime.list_count = (popularityRes.data as { list_count?: number } | null)?.list_count ?? 0;
	anime.recent_count = (trendingRes.data as { recent_count?: number } | null)?.recent_count ?? 0;
	const topRated = topRatedRes.data as { avg_score?: number | null; score_count?: number } | null;
	anime.score_count = topRated?.score_count ?? 0;
	anime.avg_score = normalizeAverageScore(topRated?.avg_score, anime.score_count);

	if (userId) {
		const { data: entry } = await supabase
			.from("user_anime_list")
			.select(`${OWN_ENTRY_COLUMNS}`)
			.eq("anime_id", Number(animeId))
			.eq("user_id", userId)
			.maybeSingle();
		anime.user_entry = entry ? toOwnUserAnimeEntry(entry) : null;
	}

	return anime;
}

/** 作品詳細のリソース欄に並べる、しょぼいカレンダーの作品ページURL */
export async function getAnimeSyobocalUrl(
	supabase: SupabaseClient<Database>,
	malId: number | null,
): Promise<string | null> {
	if (malId == null) return null;

	const { data, error } = await supabase
		.from("anime_data_attributions" as never)
		.select("source_url")
		.eq("anime_mal_id", malId)
		.eq("source", "syobocal")
		.maybeSingle();

	if (error || !data) return null;
	return (data as unknown as { source_url: string }).source_url;
}

export async function getAnimeRelations(
	supabase: SupabaseClient<Database>,
	malId: number | null,
): Promise<AnimeRelation[]> {
	if (malId == null) return [];

	const { data, error } = await supabase
		.from("anime_relations" as never)
		.select("relation_type, related_anime_mal_id, related_title")
		.eq("anime_mal_id", malId);

	if (error || !data) return [];

	type AnimeRelationRow = { relation_type: string; related_anime_mal_id: number; related_title: string };
	const rows = data as unknown as AnimeRelationRow[];
	const relatedMalIds = [...new Set(rows.map((row) => row.related_anime_mal_id))];
	const { data: relatedAnimes } =
		relatedMalIds.length > 0
			? await supabase.from("anime").select("id, mal_id, title, cover_url").in("mal_id", relatedMalIds)
			: { data: [] };
	const animesByMalId = new Map(
		(relatedAnimes ?? [])
			.filter((anime) => anime.mal_id != null)
			.map((anime) => [
				anime.mal_id as number,
				{ id: String(anime.id), title: anime.title, cover_url: anime.cover_url },
			]),
	);

	// 読めない作品（未取り込み・非公開・情報未整備）は、MAL の題名だけの枠になるので出さない
	return rows.flatMap((row) => {
		const anime = animesByMalId.get(row.related_anime_mal_id);
		return anime ? [{ ...row, anime }] : [];
	});
}

/**
 * 人気ランキング（総マイリスト登録数順）
 */
/** ランキングビューの総件数（ページャの総ページ算出用） */
export async function countAnimeRanking(
	supabase: SupabaseClient<Database>,
	kind: "popular" | "trending" | "top_rated",
): Promise<number> {
	if (kind === "top_rated") {
		const { count } = await supabase
			.from("anime_top_rated")
			.select("anime_id", { count: "exact", head: true })
			.gt("score_count", 0);
		return count ?? 0;
	}
	const view = kind === "popular" ? "anime_popularity" : "anime_trending";
	const { count } = await supabase.from(view).select("anime_id", { count: "exact", head: true });
	return count ?? 0;
}

export async function getAnimeRankingPopularity(
	supabase: SupabaseClient<Database>,
	limit = 20,
	offset = 0,
): Promise<Anime[]> {
	const { data, error } = await supabase
		.from("anime_popularity")
		.select("anime_id, list_count")
		.order("list_count", { ascending: false })
		.order("anime_id", { ascending: true })
		.range(offset, offset + limit - 1);
	// サイドバーなどの補助の情報: 読めなくてもページは出すが、失敗はログに残す（#262）
	if (error) logQueryFailure("getAnimeRankingPopularity", error);
	if (error || !data || data.length === 0) return [];

	const rankedIds = data.map((row) => String(row.anime_id));
	const countMap = new Map(data.map((row) => [String(row.anime_id), Number(row.list_count)]));
	const animes = await fetchAnimesByIds(supabase, rankedIds);
	return animes.map((a) => ({ ...a, list_count: countMap.get(a.id) ?? 0 }));
}

/**
 * トレンドランキング（直近7日間のアクティビティ順）
 */
export async function getAnimeRankingTrending(
	supabase: SupabaseClient<Database>,
	limit = 20,
	offset = 0,
): Promise<Anime[]> {
	// サイドバーなどの補助の情報: 読めなくてもページは出すが、失敗はログに残す（#262）
	return (await findAnimeRankingTrending(supabase, limit, offset)) ?? [];
}

/** getAnimeRankingTrending と同じ。ランキングを読めなかったときは null（空の結果と区別する） */
export async function findAnimeRankingTrending(
	supabase: SupabaseClient<Database>,
	limit = 20,
	offset = 0,
): Promise<Anime[] | null> {
	const { data, error } = await supabase
		.from("anime_trending")
		.select("anime_id, recent_count")
		.order("recent_count", { ascending: false })
		.order("anime_id", { ascending: true })
		.range(offset, offset + limit - 1);
	if (error) {
		logQueryFailure("getAnimeRankingTrending", error);
		return null;
	}
	if (!data || data.length === 0) return [];

	const rankedIds = data.map((row) => String(row.anime_id));
	const countMap = new Map(data.map((row) => [String(row.anime_id), Number(row.recent_count)]));
	const animes = await fetchAnimesByIds(supabase, rankedIds);
	return animes.map((a) => ({ ...a, recent_count: countMap.get(a.id) ?? 0 }));
}

/** トレンドのハッシュタグ。読めなかったときは null（空の結果と区別する） */
export async function getTrendingHashtags(
	supabase: SupabaseClient<Database>,
	limit = 10,
): Promise<TrendingHashtag[] | null> {
	const { data, error } = await supabase.rpc("get_trending_hashtags", { limit_count: limit });
	if (error) {
		logQueryFailure("getTrendingHashtags", error);
		return null;
	}
	return data ?? [];
}

/**
 * 高評価ランキング（平均スコア順）
 */
export async function getAnimeRankingTopRated(
	supabase: SupabaseClient<Database>,
	limit = 20,
	offset = 0,
): Promise<Anime[]> {
	const { data, error } = await supabase
		.from("anime_top_rated")
		.select("anime_id, avg_score, score_count")
		.gt("score_count", 0)
		.order("avg_score", { ascending: false })
		.order("score_count", { ascending: false })
		.order("anime_id", { ascending: true })
		.range(offset, offset + limit - 1);
	// サイドバーなどの補助の情報: 読めなくてもページは出すが、失敗はログに残す（#262）
	if (error) logQueryFailure("getAnimeRankingTopRated", error);
	if (error || !data || data.length === 0) return [];

	const rankedIds = data.map((row) => String(row.anime_id));
	const cntMap = new Map(data.map((row) => [String(row.anime_id), Number(row.score_count)]));
	const avgMap = new Map(
		data.map((row) => [
			String(row.anime_id),
			normalizeAverageScore(Number(row.avg_score ?? 0), Number(row.score_count ?? 0)),
		]),
	);
	const animes = await fetchAnimesByIds(supabase, rankedIds);
	return animes.map((a) => ({
		...a,
		avg_score: avgMap.get(a.id) ?? null,
		score_count: cntMap.get(a.id) ?? 0,
	}));
}

/**
 * ユーザーのマイリストを取得する
 */
/** マイリストの総件数（ページャの総ページ算出用） */
export async function countUserAnimeList(
	supabase: SupabaseClient<Database>,
	userId: string,
	status?: AnimeStatus,
): Promise<number> {
	let query = supabase
		.from("user_anime_list")
		.select("anime_id", { count: "exact", head: true })
		.eq("user_id", userId);
	if (status) query = query.eq("status", status);
	const { count } = await query;
	return count ?? 0;
}

/** 指定した範囲だけ読む（アニメ一覧のマイリストのタブなど） */
async function fetchMylistRange(
	fetchPage: (from: number, to: number) => PromiseLike<{ data: unknown; error: PostgrestError | null }>,
	range: { limit: number; offset: number },
): Promise<UserAnimeListWithAnimeRow[]> {
	const { data, error } = await fetchPage(range.offset, range.offset + range.limit - 1);
	if (error) failQuery("getUserAnimeList", error);
	return (data ?? []) as UserAnimeListWithAnimeRow[];
}

/**
 * マイリストの行を全件読む（PostgREST の上限 max_rows で切れないようページを追う）。
 * 同じ更新日時でも行が抜けたり重なったりしないよう、呼び出し側は順序を一意にする
 */
async function fetchAllMylistRows<Row>(
	fetchPage: (from: number, to: number) => PromiseLike<{ data: unknown; error: PostgrestError | null }>,
	label: string,
): Promise<Row[]> {
	const PAGE = 1000;
	const rows: Row[] = [];
	for (let from = 0; ; from += PAGE) {
		const { data, error } = await fetchPage(from, from + PAGE - 1);
		// 取得の失敗を「マイリストが空」と見せない（#262）。補助の表示では呼び出し側が catch する
		if (error) failQuery(label, error);
		const page = (data ?? []) as Row[];
		rows.push(...page);
		if (page.length < PAGE) return rows;
	}
}

export async function getUserAnimeList(
	supabase: SupabaseClient<Database>,
	userId: string,
	status?: AnimeStatus,
	range?: { limit: number; offset: number },
): Promise<Anime[]> {
	const fetchRange = (from: number, to: number) => {
		let query = supabase
			.from("user_anime_list")
			.select(`status, score, progress, updated_at, created_at, anime:anime_id(${ANIME_LIST_BASE_COLUMNS})`)
			.eq("user_id", userId)
			.order("updated_at", { ascending: false })
			.order("anime_id", { ascending: true });
		if (status) query = query.eq("status", status);
		return query.range(from, to);
	};
	const rows = range
		? await fetchMylistRange(fetchRange, range)
		: await fetchAllMylistRows<UserAnimeListWithAnimeRow>(fetchRange, "getUserAnimeList");

	return rows
		.filter((row): row is UserAnimeListWithAnimeRow & { anime: Record<string, unknown> } => row.anime !== null)
		.map((row) => ({
			...toAnime(row.anime),
			user_entry: {
				status: row.status as AnimeStatus,
				score: normalizeScore(row.score as number | null),
				progress: row.progress as number,
				updated_at: row.updated_at as string,
				created_at: row.created_at,
			} satisfies UserAnimeEntry,
		}));
}

/** 自分のマイリスト全件。詳細のモーダルで直せるよう、日付とメモも読む */
export async function getOwnAnimeList(supabase: SupabaseClient<Database>, userId: string): Promise<Anime[]> {
	type Row = OwnEntryRow & { created_at: string; anime: Record<string, unknown> | null };
	const rows = await fetchAllMylistRows<Row>(
		(from, to) =>
			supabase
				.from("user_anime_list")
				.select(`${OWN_ENTRY_COLUMNS}, created_at, anime:anime_id(${ANIME_LIST_BASE_COLUMNS})`)
				.eq("user_id", userId)
				.order("updated_at", { ascending: false })
				.order("anime_id", { ascending: true })
				.range(from, to),
		"getOwnAnimeList",
	);
	return rows.flatMap((row) =>
		row.anime
			? [{ ...toAnime(row.anime), user_entry: { ...toOwnUserAnimeEntry(row), created_at: row.created_at } }]
			: [],
	);
}

/** プロフィールの「コレクション」タブに並べる要約（#515） */
export interface CollectionSummary {
	id: string;
	title: string;
	description: string | null;
	is_public: boolean;
	kind: CollectionKind;
	tiers: string[];
	updated_at: string;
	item_count: number;
	/** 先頭の作品のカバー（最大4枚。カバーの無い作品は飛ばす） */
	covers: string[];
}

/** 自分のコレクションを新しく更新した順に読み、その作品が入っているかを添える */
export async function getCollectionsForAnime(
	supabase: SupabaseClient<Database>,
	userId: string,
	animeId: number,
): Promise<CollectionMembership[]> {
	const { data, error } = await supabase
		.from("user_collections")
		.select(
			"id, title, is_public, item_count:user_collection_items(count), hit:user_collection_items(anime_id), preview:user_collection_items(position, anime:anime_id(cover_url))",
		)
		.eq("user_id", userId)
		.eq("hit.anime_id", animeId)
		.order("updated_at", { ascending: false })
		.order("position", { referencedTable: "preview" })
		.limit(8, { referencedTable: "preview" });
	if (error) failQuery("getCollectionsForAnime", error);

	type Row = {
		id: string;
		title: string;
		is_public: boolean;
		item_count: { count: number }[];
		hit: { anime_id: number }[];
		preview: { anime: { cover_url: string | null } | null }[];
	};
	return ((data ?? []) as unknown as Row[]).map((row) => ({
		id: row.id,
		title: row.title,
		is_public: row.is_public,
		item_count: row.item_count[0]?.count ?? 0,
		has_anime: row.hit.length > 0,
		cover: row.preview.find((item) => item.anime?.cover_url)?.anime?.cover_url ?? null,
	}));
}

/** 作品のカバー（読めない・無ければ null）。コレクションのサムネイル用 */
export async function getAnimeCoverUrl(supabase: SupabaseClient<Database>, animeId: number): Promise<string | null> {
	const { data, error } = await supabase.from("anime").select("cover_url").eq("id", animeId).maybeSingle();
	if (error) logQueryFailure("getAnimeCoverUrl", error);
	return data?.cover_url ?? null;
}

const COLLECTION_SUMMARY_COLUMNS =
	"id, title, description, is_public, kind, tiers, updated_at, item_count:user_collection_items(count), preview:user_collection_items(position, anime:anime_id(cover_url))";

type CollectionSummaryRow = {
	id: string;
	title: string;
	description: string | null;
	is_public: boolean;
	kind: string;
	tiers: string[];
	updated_at: string;
	item_count: { count: number }[];
	preview: { anime: { cover_url: string | null } | null }[];
};

function toCollectionSummary(row: CollectionSummaryRow): CollectionSummary {
	return {
		id: row.id,
		title: row.title,
		description: row.description,
		is_public: row.is_public,
		kind: isCollectionKind(row.kind) ? row.kind : "list",
		tiers: row.tiers,
		updated_at: row.updated_at,
		item_count: row.item_count[0]?.count ?? 0,
		covers: row.preview.flatMap((item) => (item.anime?.cover_url ? [item.anime.cover_url] : [])).slice(0, 4),
	};
}

/** その人のコレクションを新しく更新した順に読む。非公開のものは本人にだけ返る（RLS） */
export async function getUserCollections(
	supabase: SupabaseClient<Database>,
	userId: string,
): Promise<CollectionSummary[]> {
	const { data, error } = await supabase
		.from("user_collections")
		.select(COLLECTION_SUMMARY_COLUMNS)
		.eq("user_id", userId)
		.order("updated_at", { ascending: false })
		.order("position", { referencedTable: "preview" })
		.limit(8, { referencedTable: "preview" });
	if (error) failQuery("getUserCollections", error);
	return ((data ?? []) as unknown as CollectionSummaryRow[]).map(toCollectionSummary);
}

export interface CollectionDetail {
	id: string;
	title: string;
	description: string | null;
	is_public: boolean;
	kind: CollectionKind;
	/** ティア表の段の名前（上から） */
	tiers: string[];
	created_at: string;
	updated_at: string;
	owner: { id: string; username: string; display_name: string | null; avatar_url: string | null };
	items: Anime[];
	/** items と同じ並びで、各作品の段（tiers の何番目か。未分類・段が無くなったものは null） */
	item_tiers: (number | null)[];
	/** items と同じ並びで、各作品のひとこと（254。無ければ null） */
	item_notes: (string | null)[];
}

/** コレクションを作品の並び順つきで読む。見えない（非公開・鍵・ブロック）・無いときは null */
export async function getCollection(supabase: SupabaseClient<Database>, id: string): Promise<CollectionDetail | null> {
	const { data, error } = await supabase
		.from("user_collections")
		.select(
			`id, title, description, is_public, kind, tiers, created_at, updated_at, owner:profiles!user_collections_user_id_fkey(id, username, display_name, avatar_url), items:user_collection_items(position, tier, note, anime:anime_id(${ANIME_LIST_BASE_COLUMNS}))`,
		)
		.eq("id", id)
		.order("position", { referencedTable: "items" })
		.maybeSingle();
	if (error) failQuery("getCollection", error);
	if (!data) return null;

	const row = data as unknown as Omit<CollectionDetail, "items" | "item_tiers" | "item_notes" | "kind"> & {
		kind: string;
		items: { tier: number | null; note: string | null; anime: Record<string, unknown> | null }[];
	};
	// 後から非公開になった作品などは anime が読めずに null になるので、飛ばす
	const readable = row.items.filter((item) => item.anime);
	return {
		...row,
		kind: isCollectionKind(row.kind) ? row.kind : "list",
		items: readable.map((item) => toAnime(item.anime as Record<string, unknown>)),
		item_tiers: readable.map((item) => (item.tier !== null && item.tier < row.tiers.length ? item.tier : null)),
		item_notes: readable.map((item) => item.note),
	};
}

/** コレクションのいいねの数と、見ている人が付けているか（255）。読めなかったものは「0件」「付けていない」と見せず null にする */
export async function getCollectionLikeState(
	supabase: SupabaseClient<Database>,
	collectionId: string,
	viewerId: string | null,
): Promise<{ count: number | null; liked: boolean | null }> {
	const [count, mine] = await Promise.all([
		supabase.rpc("get_collection_like_count", { p_collection_id: collectionId }),
		viewerId
			? supabase
					.from("collection_likes")
					.select("collection_id")
					.eq("collection_id", collectionId)
					.eq("user_id", viewerId)
					.maybeSingle()
			: { data: null, error: null },
	]);
	if (count.error) logQueryFailure("getCollectionLikeCount", count.error);
	if (mine.error) logQueryFailure("getCollectionLiked", mine.error);
	return { count: count.error ? null : Number(count.data ?? 0), liked: mine.error ? null : mine.data !== null };
}

/** 一覧に並べる、ほかの人のコレクション */
export type LikedCollectionSummary = CollectionSummary & { owner: { username: string; display_name: string | null } };

/** 「いいねしたコレクション」に出す数（新しくいいねした順） */
const LIKED_COLLECTIONS_LIMIT = 100;

/** いいねしたコレクションを、いいねした新しい順に読む。非公開に戻ったものなど、今は見えないものは出さない（RLS） */
export async function getLikedCollections(
	supabase: SupabaseClient<Database>,
	userId: string,
): Promise<LikedCollectionSummary[]> {
	const { data, error } = await supabase
		.from("collection_likes")
		.select(
			`created_at, collection:user_collections!inner(${COLLECTION_SUMMARY_COLUMNS}, owner:profiles!user_collections_user_id_fkey(username, display_name))`,
		)
		.eq("user_id", userId)
		.order("created_at", { ascending: false })
		.order("collection_id", { ascending: false })
		.order("position", { referencedTable: "collection.preview" })
		.limit(8, { referencedTable: "collection.preview" })
		.limit(LIKED_COLLECTIONS_LIMIT);
	if (error) failQuery("getLikedCollections", error);

	type Row = { collection: CollectionSummaryRow & { owner: LikedCollectionSummary["owner"] } };
	return ((data ?? []) as unknown as Row[]).map(({ collection }) => ({
		...toCollectionSummary(collection),
		owner: collection.owner,
	}));
}

/** 見ている人のマイリストでの状態（作品 ID → ステータス）。コレクションの作品に添えて出す */
export async function getMyListStatuses(
	supabase: SupabaseClient<Database>,
	userId: string,
	animeIds: string[],
): Promise<Record<string, AnimeStatus>> {
	if (animeIds.length === 0) return {};
	const { data, error } = await supabase
		.from("user_anime_list")
		.select("anime_id, status")
		.eq("user_id", userId)
		.in("anime_id", animeIds.map(Number));
	if (error) {
		logQueryFailure("getMyListStatuses", error);
		return {};
	}
	return Object.fromEntries((data ?? []).map((row) => [String(row.anime_id), row.status as AnimeStatus]));
}

/** プロフィールのベスト作品を並び順で読む（#361）。見える相手かどうかは RLS が判定する */
export async function getFavoriteAnime(supabase: SupabaseClient<Database>, userId: string): Promise<Anime[]> {
	const { data, error } = await supabase
		.from("user_favorite_anime")
		.select(`position, anime:anime_id(${ANIME_LIST_BASE_COLUMNS})`)
		.eq("user_id", userId)
		.order("position", { ascending: true });
	if (error) failQuery("getFavoriteAnime", error);

	// 後から非公開になった作品などは anime が読めずに null になるので、飛ばす
	return ((data ?? []) as unknown as { anime: Record<string, unknown> | null }[]).flatMap((row) =>
		row.anime ? [toAnime(row.anime)] : [],
	);
}

export interface AnimeListUser {
	user_id: string;
	username: string;
	display_name: string | null;
	avatar_url: string | null;
	bio: string | null;
	status: AnimeStatus;
	score: number | null;
	progress: number;
}

export async function getUsersWhoListedAnime(
	supabase: SupabaseClient<Database>,
	animeId: string,
	limit = 24,
): Promise<AnimeListUser[]> {
	const { data, error } = await supabase
		.from("user_anime_list")
		.select(
			"user_id, status, score, progress, profiles!inner(username, display_name, avatar_url, bio, list_is_public)",
		)
		.eq("anime_id", Number(animeId))
		.order("updated_at", { ascending: false })
		.limit(limit * 2);

	if (error || !data) return [];

	return (data as UserAnimeListWithProfileRow[])
		.filter((row) => row.profiles?.list_is_public === true)
		.slice(0, limit)
		.map((row) => ({
			user_id: row.user_id,
			username: row.profiles.username as string,
			display_name: row.profiles.display_name as string | null,
			avatar_url: row.profiles.avatar_url as string | null,
			bio: row.profiles.bio,
			status: row.status as AnimeStatus,
			score: normalizeScore(row.score as number | null),
			progress: row.progress as number,
		}));
}

/** ボトルの履歴の1ページの件数 */
export const ANIME_EXCHANGE_HISTORY_PAGE_SIZE = 20;
/** 出せる行が1件も無いページを、続けて読み飛ばす回数の上限 */
const ANIME_EXCHANGE_HISTORY_MAX_ROUNDS = 5;

/**
 * ボトルの履歴の1ページ（新しい順）。取り消した行は出さない。
 * 読めなかったときは error を返す（空の一覧として返すと、「まだ流していません」と取り違える）
 */
export async function getAnimeExchangeHistoryPage(
	supabase: SupabaseClient<Database>,
	userId: string,
	cursor?: TimelineCursor,
): Promise<{ items: AnimeExchangeItem[]; nextCursor: TimelineCursor | null; error?: unknown }> {
	let pageCursor = cursor;
	for (let round = 0; round < ANIME_EXCHANGE_HISTORY_MAX_ROUNDS; round++) {
		const result = await loadAnimeExchangeEntries(supabase, userId, {
			// 続きがあるかを知るために、1件多く取る
			limit: ANIME_EXCHANGE_HISTORY_PAGE_SIZE + 1,
			cursor: pageCursor,
			skipCancelled: true,
		});
		if (result.error) return { items: [], nextCursor: null, error: result.error };

		// 続きの有無と目印は、DB から取った行で決める。作品が非表示になって出せない行は items から
		// 抜けているので、items の件数で決めると、古い履歴が残っていても「さらに読み込む」が消える
		const pageRows = result.rows.slice(0, ANIME_EXCHANGE_HISTORY_PAGE_SIZE);
		const pageIds = new Set(pageRows.map((row) => row.id));
		const items = result.items.filter((item) => pageIds.has(item.id));
		const last = pageRows.at(-1);
		const nextCursor =
			result.rows.length > ANIME_EXCHANGE_HISTORY_PAGE_SIZE && last
				? { createdAt: last.createdAt, id: last.id }
				: null;
		// 1ページ分がまるごと出せない行だったときは、空のページを返さずに次を読む
		if (items.length > 0 || !nextCursor) return { items, nextCursor };
		pageCursor = nextCursor;
	}
	return { items: [], nextCursor: pageCursor ?? null };
}

export async function getAnimeExchangeEntries(
	supabase: SupabaseClient<Database>,
	userId: string,
	limit: number | null = 20,
): Promise<AnimeExchangeItem[]> {
	return (await loadAnimeExchangeEntries(supabase, userId, { limit })).items;
}

async function loadAnimeExchangeEntries(
	supabase: SupabaseClient<Database>,
	userId: string,
	options: { limit: number | null; cursor?: TimelineCursor | undefined; skipCancelled?: boolean },
): Promise<{ items: AnimeExchangeItem[]; rows: { id: string; createdAt: string }[]; error?: unknown }> {
	const { limit, cursor, skipCancelled = false } = options;
	let query = supabase
		.from("anime_exchange_entries")
		.select(`
            id,
            status,
            created_at,
            matched_at,
            comment,
            subjective_tags,
            received_entry_id,
            anime:anime_exchange_entries_anime_id_fkey (
                id,
                title,
                title_en,
                cover_url,
                episode_count
            )
        `)
		.eq("user_id", userId);
	if (skipCancelled) query = query.neq("status", "cancelled");
	if (cursor) query = query.or(timelineCursorFilter(cursor, "id"));

	// 同じ時刻の行の並びを ID で決める（続きの目印と同じ並び）
	const orderedQuery = query.order("created_at", { ascending: false }).order("id", { ascending: false });
	const { data, error } = await (limit == null ? orderedQuery : orderedQuery.limit(limit));

	if (error || !data) return { items: [], rows: [], error: error ?? new Error("anime_exchange_entries: no data") };
	const baseRows = data as Record<string, unknown>[];
	// DB から取った行の並び（出せない行も含む）。ページの境目はこちらで決める
	const rows = baseRows.map((row) => ({ id: String(row["id"]), createdAt: String(row["created_at"]) }));
	const baseItems = baseRows
		.map((row) => toAnimeExchangeItem(row))
		.filter((item): item is AnimeExchangeItem => item !== null);
	const receivedEntryIdByItemId = new Map<string, string>();
	for (const row of baseRows) {
		const id = row["id"];
		const receivedEntryId = row["received_entry_id"];
		if (id !== undefined && typeof receivedEntryId === "string" && receivedEntryId.length > 0) {
			receivedEntryIdByItemId.set(String(id), receivedEntryId);
		}
	}
	const receivedEntryIds = [
		...new Set(
			baseRows
				.map((row) => row["received_entry_id"])
				.filter((v): v is string => typeof v === "string" && v.length > 0),
		),
	];

	let entriesWithReceived = baseItems;
	if (receivedEntryIds.length > 0) {
		const received = await fetchReceivedExchangeEntries(supabase, receivedEntryIds);
		if (!received) return { items: baseItems, rows };

		const receivedEntryById = new Map<
			string,
			Pick<
				AnimeExchangeItem,
				"received_anime" | "received_comment" | "received_subjective_tags" | "received_reported"
			>
		>();
		for (const [entryId, row] of received) {
			receivedEntryById.set(entryId, {
				received_anime: { ...EXCHANGE_ANIME_CARD_DEFAULTS, ...row.anime, user_entry: null },
				received_comment: row.comment,
				received_subjective_tags: toValidExchangeSubjectiveTags(row.subjective_tags),
				received_reported: row.reported,
			});
		}

		entriesWithReceived = baseItems.map((item) => {
			const receivedEntryId = receivedEntryIdByItemId.get(item.id);
			const receivedAnime =
				typeof receivedEntryId === "string" && receivedEntryId.length > 0
					? (receivedEntryById.get(receivedEntryId)?.received_anime ?? null)
					: null;
			const receivedComment =
				typeof receivedEntryId === "string" && receivedEntryId.length > 0
					? (receivedEntryById.get(receivedEntryId)?.received_comment ?? null)
					: null;
			const receivedSubjectiveTags =
				typeof receivedEntryId === "string" && receivedEntryId.length > 0
					? (receivedEntryById.get(receivedEntryId)?.received_subjective_tags ?? [])
					: [];
			return {
				...item,
				received_anime: receivedAnime,
				received_comment: receivedComment,
				received_subjective_tags: receivedSubjectiveTags,
				received_reported:
					typeof receivedEntryId === "string"
						? (receivedEntryById.get(receivedEntryId)?.received_reported ?? false)
						: false,
			};
		});
	}

	const animeIds = [
		...new Set(
			entriesWithReceived
				.flatMap((entry) => [entry.offered_anime.id, entry.received_anime?.id])
				.filter((id): id is string => typeof id === "string" && id.length > 0),
		),
	];
	if (animeIds.length === 0) return { items: entriesWithReceived, rows };

	// アニメ一覧と同じカードで出すので、カードの項目（種別・シーズン・放送の状態・平均スコア）と、
	// 自分のマイリストの状態を足す。どちらかを読めなくても、題名とカバーだけのカードとして返す
	const [cardAnimes, userAnimeResult] = await Promise.all([
		fetchAnimesByIds(supabase, animeIds).then(async (animes) => {
			await attachAnimeAverageScores(supabase, animes);
			return animes;
		}),
		supabase
			.from("user_anime_list")
			.select("anime_id, status, score, progress, updated_at")
			.eq("user_id", userId)
			.in("anime_id", animeIds.map(Number)),
	]);

	const cardByAnimeId = new Map(cardAnimes.map((anime) => [anime.id, anime]));
	const userEntryByAnimeId = new Map<string, UserAnimeEntry>();
	for (const row of userAnimeResult.error ? [] : (userAnimeResult.data ?? [])) {
		const entry = toAnimeExchangeUserEntry(row as Record<string, unknown>);
		if (!entry) continue;
		userEntryByAnimeId.set(String(row.anime_id), entry);
	}

	const withCard = (anime: AnimeExchangeAnime): AnimeExchangeAnime => {
		const card = cardByAnimeId.get(anime.id);
		return {
			...anime,
			...(card
				? {
						season: card.season,
						type: card.type,
						broadcast_day: card.broadcast_day,
						computed_broadcast_status: card.computed_broadcast_status,
						avg_score: card.avg_score ?? null,
						...(card.score_count == null ? {} : { score_count: card.score_count }),
					}
				: {}),
			user_entry: userEntryByAnimeId.get(anime.id) ?? null,
		};
	};

	return {
		items: entriesWithReceived.map((entry) => ({
			...entry,
			offered_anime: withCard(entry.offered_anime),
			received_anime: entry.received_anime ? withCard(entry.received_anime) : null,
		})),
		rows,
	};
}

/**
 * 今日（日本時間）すでにボトルを流した回数。数えられなかったときは null。
 * DB の関数（226）と同じく、受け取りまで済んだ行だけを数える
 */
export async function getAnimeExchangeTodayCount(
	supabase: SupabaseClient<Database>,
	userId: string,
): Promise<number | null> {
	const { count, error } = await supabase
		.from("anime_exchange_entries")
		.select("id", { count: "exact", head: true })
		.eq("user_id", userId)
		.not("received_entry_id", "is", null)
		.gte("created_at", exchangeDayStartIso());
	if (error) {
		logQueryFailure("getAnimeExchangeTodayCount", error);
		return null;
	}
	return count ?? 0;
}

/**
 * 未ログインの人が1本流した結果を、結果の部品（BottleResult）に渡す形で組み立てる。
 * 流した作品・届いた作品のどちらかを読めなければ null。履歴には残らないので、id は画面の中だけで使う仮のもの
 */
export async function getGuestBottleResult(
	supabase: SupabaseClient<Database>,
	offered: { animeId: string; tags: string[] },
	received: { animeId: string; comment: string | null; tags: string[] },
): Promise<AnimeExchangeItem | null> {
	const ids = [...new Set([offered.animeId, received.animeId])];
	const { data, error } = await supabase
		.from("anime")
		.select("id, title, title_en, cover_url, episode_count")
		.in("id", ids.map(Number));
	if (error || !data) {
		if (error) logQueryFailure("getGuestBottleResult", error);
		return null;
	}
	// カードの項目（種別・シーズン・放送の状態・平均スコア）は、読めなくても題名とカバーだけで返す
	const cards = await fetchAnimesByIds(supabase, ids);
	await attachAnimeAverageScores(supabase, cards);
	const cardById = new Map(cards.map((anime) => [anime.id, anime]));
	const toCard = (animeId: string): AnimeExchangeAnime | null => {
		const row = data.find((anime) => String(anime.id) === animeId);
		if (!row) return null;
		const card = cardById.get(animeId);
		return {
			...EXCHANGE_ANIME_CARD_DEFAULTS,
			id: animeId,
			title: row.title,
			title_en: row.title_en,
			cover_url: row.cover_url,
			episode_count: row.episode_count == null ? null : String(row.episode_count),
			...(card
				? {
						season: card.season,
						type: card.type,
						broadcast_day: card.broadcast_day,
						computed_broadcast_status: card.computed_broadcast_status,
						avg_score: card.avg_score ?? null,
						...(card.score_count == null ? {} : { score_count: card.score_count }),
					}
				: {}),
			user_entry: null,
		};
	};
	const offeredAnime = toCard(offered.animeId);
	const receivedAnime = toCard(received.animeId);
	if (!offeredAnime || !receivedAnime) return null;
	return {
		id: "guest",
		status: "matched",
		created_at: new Date().toISOString(),
		matched_at: null,
		comment: null,
		subjective_tags: toValidExchangeSubjectiveTags(offered.tags),
		offered_anime: offeredAnime,
		received_anime: receivedAnime,
		received_comment: received.comment,
		received_subjective_tags: toValidExchangeSubjectiveTags(received.tags),
		received_reported: false,
	};
}

/** カードの項目を読む前の値（読めなかったときもこのまま返す） */
const EXCHANGE_ANIME_CARD_DEFAULTS = {
	season: null,
	type: null,
	broadcast_day: null,
	computed_broadcast_status: "unknown",
} as const satisfies Pick<AnimeExchangeAnime, "season" | "type" | "broadcast_day" | "computed_broadcast_status">;

// ── ヘルパー ──────────────────────────────────────────────────────

function toExchangeShareAnime(value: unknown): AnimeExchangeShare["offered_anime"] | null {
	const anime = Array.isArray(value) ? value[0] : value;
	if (!anime || typeof anime !== "object") return null;
	const record = anime as Record<string, unknown>;
	if (record["id"] === undefined || record["title"] === undefined) return null;
	return {
		id: String(record["id"]),
		title: String(record["title"]),
		title_en: typeof record["title_en"] === "string" ? record["title_en"] : null,
		cover_url: typeof record["cover_url"] === "string" ? record["cover_url"] : null,
	};
}

const EXCHANGE_SHARE_SELECT = `comment, subjective_tags, received_entry_id,
            anime:anime_exchange_entries_anime_id_fkey ( id, title, title_en, cover_url )`;

export async function getAnimeExchangeShareForUser(
	supabase: SupabaseClient<Database>,
	userId: string,
	exchangeId: string,
): Promise<AnimeExchangeShare | null> {
	// 共有対象の1件を直接引く（以前は一覧50件を取得してから探していた）
	const { data: entry } = await supabase
		.from("anime_exchange_entries")
		.select(EXCHANGE_SHARE_SELECT)
		.eq("id", exchangeId)
		.eq("user_id", userId)
		.maybeSingle();

	const entryRecord = entry as Record<string, unknown> | null;
	const receivedEntryId = entryRecord?.["received_entry_id"];
	if (!entryRecord || typeof receivedEntryId !== "string" || receivedEntryId.length === 0) return null;

	const offeredAnime = toExchangeShareAnime(entryRecord["anime"]);
	if (!offeredAnime) return null;

	const received = (await fetchReceivedExchangeEntries(supabase, [receivedEntryId]))?.get(receivedEntryId);
	if (!received) return null;
	const receivedAnime: AnimeExchangeShare["received_anime"] = {
		id: received.anime.id,
		title: received.anime.title,
		title_en: received.anime.title_en,
		cover_url: received.anime.cover_url,
	};

	return {
		type: "anime_exchange",
		offered_anime: offeredAnime,
		received_anime: receivedAnime,
		offered_comment: typeof entryRecord["comment"] === "string" ? entryRecord["comment"] : null,
		received_comment: received.comment,
		offered_subjective_tags: toValidExchangeSubjectiveTags(
			Array.isArray(entryRecord["subjective_tags"]) ? entryRecord["subjective_tags"] : [],
		),
		received_subjective_tags: toValidExchangeSubjectiveTags(received.subjective_tags),
	};
}

type ReceivedExchangeEntry = {
	anime: Pick<AnimeExchangeAnime, "id" | "title" | "title_en" | "cover_url"> & { episode_count: string | null };
	comment: string | null;
	subjective_tags: unknown[];
	/** 自分がこの行を通報済みか（230。通報済みの行は、メッセージと主観タグが返らない） */
	reported: boolean;
};

/** 1回に渡す ID の数（関数の引数と、作品を引く .in() の長さを抑える） */
const RECEIVED_EXCHANGE_BATCH_SIZE = 200;

/**
 * 自分に届いた行を、流した人の ID なしで読む（227 の get_received_anime_exchange_entries）。
 * 表から直接読むと行の全部の列（流した人の ID も）が読めてしまうので、届いた行は必ずこの関数を通す。
 * 作品の題名とカバーは、作品の表から別に引く（非表示の作品は RLS で落ちる）。読めなかったときは null
 */
async function fetchReceivedExchangeEntries(
	supabase: SupabaseClient<Database>,
	entryIds: string[],
): Promise<Map<string, ReceivedExchangeEntry> | null> {
	const result = new Map<string, ReceivedExchangeEntry>();
	for (let i = 0; i < entryIds.length; i += RECEIVED_EXCHANGE_BATCH_SIZE) {
		const { data, error } = await supabase.rpc("get_received_anime_exchange_entries", {
			p_entry_ids: entryIds.slice(i, i + RECEIVED_EXCHANGE_BATCH_SIZE),
		});
		if (error || !Array.isArray(data)) {
			if (error) logQueryFailure("fetchReceivedExchangeEntries", error);
			return null;
		}
		// 生成された型は comment を string としているが、実際は NULL も返る。値はその場で確かめる
		const rows = data as Record<string, unknown>[];
		const animeIds = [...new Set(rows.map((row) => Number(row["anime_id"])).filter((id) => Number.isFinite(id)))];
		if (animeIds.length === 0) continue;

		const { data: animeRows, error: animeError } = await supabase
			.from("anime")
			.select("id, title, title_en, cover_url, episode_count")
			.in("id", animeIds);
		if (animeError || !animeRows) {
			if (animeError) logQueryFailure("fetchReceivedExchangeEntries:anime", animeError);
			return null;
		}
		const animeById = new Map(animeRows.map((anime) => [String(anime.id), anime]));
		for (const row of rows) {
			const entryId = row["entry_id"];
			const anime = animeById.get(String(row["anime_id"]));
			if (typeof entryId !== "string" || !anime) continue;
			result.set(entryId, {
				anime: {
					id: String(anime.id),
					title: anime.title,
					title_en: anime.title_en,
					cover_url: anime.cover_url,
					episode_count: anime.episode_count == null ? null : String(anime.episode_count),
				},
				comment: typeof row["comment"] === "string" ? row["comment"] : null,
				subjective_tags: Array.isArray(row["subjective_tags"]) ? row["subjective_tags"] : [],
				reported: row["reported"] === true,
			});
		}
	}
	return result;
}

function toAnime(raw: Record<string, unknown>): Anime {
	const rawMalId = raw["mal_id"];

	return {
		id: String(raw["id"]),
		mal_id:
			typeof rawMalId === "number"
				? rawMalId
				: typeof rawMalId === "string"
					? Number.parseInt(rawMalId, 10) || null
					: null,
		title: String(raw["title"]),
		title_en: (raw["title_en"] as string | null) ?? null,
		title_romaji: (raw["title_romaji"] as string | null) ?? null,
		synopsis: (raw["synopsis"] as string | null) ?? null,
		cover_url: (raw["cover_url"] as string | null) ?? null,
		cover_source_url: (raw["cover_source_url"] as string | null) ?? null,
		season: (raw["season"] as string | null) ?? null,
		episode_count: (raw["episode_count"] as string | null) || null,
		episode_total: typeof raw["episode_total"] === "number" ? raw["episode_total"] : null,
		type: (raw["type"] as string | null) ?? null,
		status: (raw["status"] as string | null) ?? null,
		computed_broadcast_status: toBroadcastStatus(raw),
		aired_from: (raw["aired_from"] as string | null) ?? null,
		aired_to: (raw["aired_to"] as string | null) ?? null,
		source: (raw["source"] as string | null) ?? null,
		studio: (raw["studio"] as string[] | null) ?? null,
		studio_en: (raw["studio_en"] as string[] | null) ?? null,
		producer: (raw["producer"] as string[] | null) ?? null,
		genre: (raw["genre"] as string[] | null) ?? null,
		genre_en: (raw["genre_en"] as string[] | null) ?? null,
		official_site_url: (raw["official_site_url"] as string | null) ?? null,
		official_x_url: (raw["official_x_url"] as string | null) ?? null,
		official_hashtag: (raw["official_hashtag"] as string[] | null) ?? null,
		resources: toAnimeResourceLinks(raw["resources"]),
		copyright: (raw["copyright"] as string | null) ?? null,
		broadcast_day: (raw["broadcast_day"] as number | null) ?? null,
		broadcast_time: (raw["broadcast_time"] as string | null) ?? null,
		broadcast_duration_minutes: (raw["broadcast_duration_minutes"] as number | null) ?? 30,
		broadcast_room_pre_open_minutes: (raw["broadcast_room_pre_open_minutes"] as number | null) ?? 5,
		broadcast_room_post_close_minutes: (raw["broadcast_room_post_close_minutes"] as number | null) ?? 30,
		broadcast_station: (raw["broadcast_station"] as string[] | null) ?? null,
		room_type: raw["room_type"] === "global" ? "global" : "episode",
		hidden_by_admin: raw["hidden_by_admin"] === true,
		metadata_ready: raw["metadata_ready"] !== false,
		created_at: String(raw["created_at"]),
	};
}

function toAnimeResourceLinks(value: unknown): AnimeResourceLink[] {
	if (!Array.isArray(value)) return [];

	return value
		.map((item) => {
			if (!item || typeof item !== "object") return null;
			const resource = item as Record<string, unknown>;
			const name = typeof resource["name"] === "string" ? resource["name"].trim() : "";
			const url = typeof resource["url"] === "string" ? resource["url"].trim() : "";
			if (!name || !url) return null;
			return { name, url };
		})
		.filter((item): item is AnimeResourceLink => item !== null);
}

function toAnimeExchangeItem(raw: Record<string, unknown>): AnimeExchangeItem | null {
	const offeredValue = raw["anime"];
	const offered = Array.isArray(offeredValue) ? offeredValue[0] : offeredValue;

	if (!offered || typeof offered !== "object") return null;
	const offeredRecord = offered as Record<string, unknown>;
	const rawStatus = raw["status"];
	const status =
		rawStatus === "waiting" || rawStatus === "matched" || rawStatus === "cancelled" ? rawStatus : "waiting";

	return {
		id: String(raw["id"]),
		status,
		created_at: String(raw["created_at"]),
		matched_at: (raw["matched_at"] as string | null) ?? null,
		comment: typeof raw["comment"] === "string" ? raw["comment"] : null,
		subjective_tags: toValidExchangeSubjectiveTags(
			Array.isArray(raw["subjective_tags"]) ? raw["subjective_tags"] : [],
		),
		offered_anime: {
			...EXCHANGE_ANIME_CARD_DEFAULTS,
			id: String(offeredRecord["id"]),
			title: String(offeredRecord["title"]),
			title_en: typeof offeredRecord["title_en"] === "string" ? offeredRecord["title_en"] : null,
			cover_url: typeof offeredRecord["cover_url"] === "string" ? offeredRecord["cover_url"] : null,
			episode_count:
				typeof offeredRecord["episode_count"] === "string" || typeof offeredRecord["episode_count"] === "number"
					? String(offeredRecord["episode_count"])
					: null,
			user_entry: null,
		},
		received_anime: null,
		received_comment: null,
		received_subjective_tags: [],
		received_reported: false,
	};
}

function toAnimeExchangeUserEntry(raw: Record<string, unknown>): UserAnimeEntry | null {
	const status = raw["status"];
	if (
		status !== "watching" &&
		status !== "completed" &&
		status !== "plan_to_watch" &&
		status !== "dropped" &&
		status !== "on_hold"
	) {
		return null;
	}

	return {
		status,
		score: typeof raw["score"] === "number" ? raw["score"] : null,
		progress: typeof raw["progress"] === "number" ? raw["progress"] : 0,
		updated_at: typeof raw["updated_at"] === "string" ? raw["updated_at"] : "",
	};
}

async function fetchAnimesByIds(supabase: SupabaseClient<Database>, ids: string[]): Promise<Anime[]> {
	if (ids.length === 0) return [];
	const { data, error } = await supabase
		.from("anime_with_computed_broadcast_status")
		.select(ANIME_LIST_COLUMNS)
		.eq("metadata_ready", true)
		.in("id", ids.map(Number));
	const rows =
		error || !data
			? (
					await supabase
						.from("anime")
						.select(ANIME_LIST_BASE_COLUMNS)
						.eq("metadata_ready", true)
						.in("id", ids.map(Number))
				).data
			: data;
	if (!rows) return [];
	const map = new Map((rows as unknown as Record<string, unknown>[]).map((a) => [String(a["id"]), toAnime(a)]));
	return ids.map((id) => map.get(id)).filter((a): a is Anime => a !== undefined);
}

/**
 * 作品ごとの自分のマイリスト（登録していない作品は入れない）。他の人のマイリストのカードに
 * 見ている人自身の登録を出すのに使う。読めなければ投げる（未登録と見せない）
 */
export async function getOwnEntriesForAnime(
	supabase: SupabaseClient<Database>,
	userId: string,
	animeIds: string[],
): Promise<Record<string, UserAnimeEntry>> {
	// 長い一覧でも URL が長くなりすぎないよう分けて読む
	const CHUNK = 300;
	const chunks: number[][] = [];
	for (let i = 0; i < animeIds.length; i += CHUNK) chunks.push(animeIds.slice(i, i + CHUNK).map(Number));
	const results = await Promise.all(
		chunks.map((ids) =>
			supabase
				.from("user_anime_list")
				.select(`anime_id, ${OWN_ENTRY_COLUMNS}`)
				.eq("user_id", userId)
				.in("anime_id", ids),
		),
	);
	const entries: Record<string, UserAnimeEntry> = {};
	for (const { data, error } of results) {
		if (error) failQuery("getOwnEntriesForAnime", error);
		for (const row of data ?? []) entries[String(row.anime_id)] = toOwnUserAnimeEntry(row);
	}
	return entries;
}

export async function enrichAnimeWithUserEntries(
	supabase: SupabaseClient<Database>,
	animes: Anime[],
	userId: string,
): Promise<Anime[]> {
	const animeIds = animes.map((a) => a.id);
	const { data } = await supabase
		.from("user_anime_list")
		.select(`anime_id, ${OWN_ENTRY_COLUMNS}`)
		.eq("user_id", userId)
		.in("anime_id", animeIds.map(Number));

	const entryMap = new Map((data ?? []).map((e) => [Number(e.anime_id), toOwnUserAnimeEntry(e)]));

	return animes.map((a) => ({ ...a, user_entry: entryMap.get(Number(a.id)) ?? null }));
}

function toBroadcastStatus(raw: Record<string, unknown>): BroadcastStatus {
	const computed = raw["computed_broadcast_status"];
	if (computed === "airing" || computed === "finished" || computed === "upcoming" || computed === "unknown") {
		return computed;
	}

	return computeBroadcastStatus({
		airedFrom: typeof raw["aired_from"] === "string" ? raw["aired_from"] : null,
		airedTo: typeof raw["aired_to"] === "string" ? raw["aired_to"] : null,
		type: typeof raw["type"] === "string" ? raw["type"] : null,
		status: typeof raw["status"] === "string" ? raw["status"] : null,
	});
}

export async function getBroadcastSubscriptions(supabase: SupabaseClient<Database>, userId: string): Promise<string[]> {
	const { data } = await supabase
		.from("broadcast_notification_subscriptions")
		.select("anime_id")
		.eq("user_id", userId);
	return (data ?? []).map((row) => String(row.anime_id));
}

/** 作品の放送通知を登録しているか。読めなかったときは null（未登録と区別する） */
export async function isSubscribedToBroadcast(
	supabase: SupabaseClient<Database>,
	userId: string,
	animeId: string,
): Promise<boolean | null> {
	const { data, error } = await supabase
		.from("broadcast_notification_subscriptions")
		.select("anime_id")
		.eq("user_id", userId)
		.eq("anime_id", Number(animeId))
		.maybeSingle();
	if (error) return null;
	return data !== null;
}

export async function getBroadcastNotificationSettings(
	supabase: SupabaseClient<Database>,
	userId: string,
): Promise<import("#lib/types.ts").BroadcastNotificationSettings> {
	const { data } = await supabase
		.from("broadcast_notification_settings")
		.select("notify_1min, notify_5min, notify_30min")
		.eq("user_id", userId)
		.maybeSingle();
	return data ?? { notify_1min: true, notify_5min: true, notify_30min: false };
}

export async function getBroadcastRoomSession(
	supabase: SupabaseClient<Database>,
	animeId: string,
	roomDate: string,
): Promise<BroadcastRoomSession | null> {
	const { data, error } = await supabase.rpc("ensure_broadcast_room_session", {
		p_anime_id: Number(animeId),
		p_room_date: roomDate,
	});
	if (error) {
		console.error("broadcast room session query failed:", error);
		return null;
	}
	return (data?.[0] as BroadcastRoomSession | undefined) ?? null;
}

export async function getBroadcastRoomScheduleSnapshotsForAnime(
	supabase: SupabaseClient<Database>,
	animeId: number,
): Promise<(import("#lib/utils/broadcast-episodes.ts").BroadcastEpisodeSlot & { opened: boolean })[]> {
	const reader = supabase;
	// 未来セッションも返す: しょぼい話数はローリング同期の範囲でしか付かないため、
	// 未開場の番号付きセッションが過去日付への逆算の唯一のアンカーになることがある。
	// ログに表示してよいのは opened のものだけ（呼び出し側でフィルタする）。
	const nowIso = new Date().toISOString();
	const { data, error } = await reader
		.from("broadcast_room_sessions")
		.select("room_date,episode_number,episode_title,posting_opens_at")
		.eq("anime_id", animeId)
		.eq("room_kind", "episode")
		.order("room_date", { ascending: true });
	if (error) {
		console.error("getBroadcastRoomScheduleSnapshotsForAnime failed:", error);
		return [];
	}
	return (data ?? []).map((row: Record<string, unknown>) => {
		const episodeNumber = typeof row["episode_number"] === "number" ? row["episode_number"] : null;
		const postingOpensAt = typeof row["posting_opens_at"] === "string" ? row["posting_opens_at"] : null;
		return {
			date: String(row["room_date"] ?? "").slice(0, 10),
			start: episodeNumber,
			end: episodeNumber,
			label: typeof row["episode_title"] === "string" ? row["episode_title"] : null,
			opened: postingOpensAt !== null && postingOpensAt <= nowIso,
		};
	});
}

export async function getGlobalAnimeLobbySession(
	supabase: SupabaseClient<Database>,
	animeId: string,
): Promise<BroadcastRoomSession | null> {
	const reader = supabase;
	const { data, error } = await reader.rpc("ensure_global_anime_lobby_session", {
		p_anime_id: Number(animeId),
	});
	if (error) {
		console.error("global anime lobby session query failed:", error);
		return null;
	}
	return (data?.[0] as BroadcastRoomSession | undefined) ?? null;
}

export async function getBroadcastRoomOverride(
	supabase: SupabaseClient<Database>,
	animeId: string,
	roomDate: string,
): Promise<BroadcastRoomOverride | null> {
	const reader = supabase;
	const { data, error } = await reader
		.from("broadcast_room_overrides")
		.select("*")
		.eq("anime_id", Number(animeId))
		.eq("room_date", roomDate)
		.maybeSingle();
	if (error) {
		console.error("broadcast room override query failed:", error);
		return null;
	}
	return (data as BroadcastRoomOverride | null) ?? null;
}

export async function getBroadcastRoomOverridesForAnime(
	supabase: SupabaseClient<Database>,
	animeId: string,
): Promise<BroadcastRoomOverride[]> {
	const reader = supabase;
	const { data, error } = await reader
		.from("broadcast_room_overrides")
		.select("*")
		.eq("anime_id", Number(animeId))
		.order("room_date", { ascending: true });
	if (error) {
		console.error("broadcast room overrides query failed:", error);
		return [];
	}
	return (data as BroadcastRoomOverride[] | null) ?? [];
}

export async function getBroadcastRoomOverridesForAnimeIds(
	supabase: SupabaseClient<Database>,
	animeIds: string[],
): Promise<Record<string, BroadcastRoomOverride[]>> {
	if (animeIds.length === 0) return {};
	const reader = supabase;
	const { data, error } = await reader
		.from("broadcast_room_overrides")
		.select("*")
		.in(
			"anime_id",
			animeIds.map((id) => Number(id)),
		)
		.order("room_date", { ascending: true });
	if (error) {
		console.error("broadcast room overrides bulk query failed:", error);
		return {};
	}
	const grouped: Record<string, BroadcastRoomOverride[]> = {};
	for (const row of (data as BroadcastRoomOverride[] | null) ?? []) {
		const key = String(row.anime_id);
		if (!grouped[key]) grouped[key] = [];
		grouped[key].push(row);
	}
	return grouped;
}

export interface ScheduleBroadcastSession {
	anime_id: number;
	room_date: string;
	scheduled_at: string;
	episode_number: number | null;
	/** 話数異常で番号を外した（source_snapshot.episode_anomaly.applied）。週次補完も抑止する */
	episode_suppressed: boolean;
}

/**
 * 週間カレンダー用: しょぼい番組同期が作成したエピソードセッション。
 * しょぼいがカレンダーの唯一の情報源なので、schedule_source='syobocal' のみを返す
 * （オーバーライド起点の掲載は呼び出し側がオーバーライド行から組み立てる）。
 */
export async function getScheduleBroadcastSessionsInRange(
	supabase: SupabaseClient<Database>,
	startDate: string,
	endDate: string,
): Promise<ScheduleBroadcastSession[]> {
	const reader = supabase;
	const { data, error } = await reader
		.from("broadcast_room_sessions")
		.select("anime_id,room_date,scheduled_at,episode_number,source_snapshot")
		.eq("room_kind", "episode")
		.eq("schedule_source", "syobocal")
		.gte("room_date", startDate)
		.lte("room_date", endDate)
		.order("scheduled_at", { ascending: true })
		.limit(2000);
	if (error) {
		console.error("schedule broadcast sessions query failed:", error);
		return [];
	}
	return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
		anime_id: Number(row["anime_id"]),
		room_date: String(row["room_date"] ?? "").slice(0, 10),
		scheduled_at: String(row["scheduled_at"] ?? ""),
		episode_number: typeof row["episode_number"] === "number" ? row["episode_number"] : null,
		// 話数異常で番号を外したセッション: カレンダーは週次カウントで補完しない（#246）
		episode_suppressed: isEpisodeSuppressedSnapshot(row["source_snapshot"]),
	}));
}

/** 週間カレンダー用: 期間内にオーバーライドを持つanime_id（休止告知・臨時枠の掲載元） */
export async function getOverrideAnimeIdsInRange(
	supabase: SupabaseClient<Database>,
	startDate: string,
	endDate: string,
): Promise<number[]> {
	const reader = supabase;
	const { data, error } = await reader
		.from("broadcast_room_overrides")
		.select("anime_id")
		.gte("room_date", startDate)
		.lte("room_date", endDate)
		.limit(2000);
	if (error) {
		console.error("override anime ids query failed:", error);
		return [];
	}
	return [...new Set(((data ?? []) as Record<string, unknown>[]).map((row) => Number(row["anime_id"])))];
}

/** ミュートしている作品の ID。作品のルームのミュートは解除するまで効く（期間の指定は 223 でやめた） */
export async function getActiveAnimeMuteIds(
	supabase: SupabaseClient<Database>,
	userId: string | null,
): Promise<Set<string>> {
	if (!userId) return new Set();
	const { data, error } = await supabase.from("anime_mutes").select("anime_id").eq("user_id", userId);
	if (error) logQueryFailure("getActiveAnimeMuteIds", error);
	return new Set((data ?? []).map((row) => String(row.anime_id)));
}

/**
 * ユーザーがミュート中のイベントID一覧を取得する（フィード投稿フィルタ用）。
 * イベントミュートは one-shot（イベントは再放送がないため期限・繰り返しの概念がない）。
 */
export async function getMutedEventIds(
	supabase: SupabaseClient<Database>,
	userId: string | null,
): Promise<Set<string>> {
	if (!userId) return new Set();
	const { data } = await supabase.from("event_mutes").select("event_id").eq("user_id", userId);
	return new Set((data ?? []).map((row) => row.event_id));
}

export async function getAnimeMutes(supabase: SupabaseClient<Database>, userId: string): Promise<AnimeMute[]> {
	type Row = {
		id: string;
		anime_id: number;
		created_at: string;
		anime: { title: string; cover_url: string | null } | null;
	};
	const { data } = await supabase
		.from("anime_mutes")
		.select("id, anime_id, created_at, anime:anime!anime_mutes_anime_id_fkey ( title, cover_url )")
		.eq("user_id", userId)
		.order("created_at", { ascending: false });

	return ((data ?? []) as Row[]).map((row) => ({
		id: row.id,
		anime_id: String(row.anime_id),
		anime_title: row.anime?.title ?? "不明なアニメ",
		anime_cover_url: row.anime?.cover_url ?? null,
		created_at: row.created_at,
	}));
}

/** この作品のルームをミュートしているか。作品詳細の「…」に使う */
export async function hasAnimeMute(
	supabase: SupabaseClient<Database>,
	userId: string,
	animeId: number,
): Promise<boolean> {
	const { data, error } = await supabase
		.from("anime_mutes")
		.select("id")
		.eq("user_id", userId)
		.eq("anime_id", animeId)
		.maybeSingle();
	if (error) logQueryFailure("hasAnimeMute", error);
	return data != null;
}

/**
 * この作品を、自分がすでに推薦した相手の id。
 * 同じ相手に同じ作品は二度送れない（migration 235）ので、相手を選ぶ画面で「推薦済み」と出すのに使う。
 */
export async function getRecommendedRecipientIds(
	supabase: SupabaseClient<Database>,
	userId: string,
	animeId: number,
): Promise<string[]> {
	const { data, error } = await supabase
		.from("anime_recommendations")
		.select("recipient_id")
		.eq("recommender_id", userId)
		.eq("anime_id", animeId)
		.limit(1000);
	if (error) logQueryFailure("getRecommendedRecipientIds", error);
	return (data ?? []).map((row) => row.recipient_id);
}

/** settings/mutes のイベントミュート一覧を取得する（イベントタイトル・開始日時を JOIN で付加） */
export async function getEventMutes(supabase: SupabaseClient<Database>, userId: string): Promise<EventMute[]> {
	type Row = {
		id: string;
		event_id: string;
		created_at: string;
		event: { title: string; scheduled_at: string; is_cancelled: boolean } | null;
	};
	const { data } = await supabase
		.from("event_mutes")
		.select(
			"id, event_id, created_at, event:events!event_mutes_event_id_fkey ( title, scheduled_at, is_cancelled )",
		)
		.eq("user_id", userId)
		.order("created_at", { ascending: false });
	const rows = (data ?? []) as unknown as Row[];

	return rows.map((row) => ({
		id: row.id,
		event_id: row.event_id,
		created_at: row.created_at,
		event_title: row.event?.title ?? "不明なイベント",
		event_scheduled_at: row.event?.scheduled_at ?? "",
		event_is_cancelled: row.event?.is_cancelled ?? false,
	}));
}

/**
 * 通知オンにしているイベントID一覧を取得する（getBroadcastSubscriptions のイベント版）。
 * 行の存在 = 通知オン。通知タイミングはリアタイルームと共通の broadcast_notification_settings で管理。
 */
export async function getEventNotificationSubscriptions(
	supabase: SupabaseClient<Database>,
	userId: string,
): Promise<string[]> {
	const { data } = await supabase.from("event_notification_settings").select("event_id").eq("user_id", userId);
	return (data ?? []).map((row) => row.event_id);
}

/** ユーザーの全イベント通知設定を取得する（/schedule でイベントごとのベルメニューに表示するため）。テーブルが小さいため一括取得する。 */
export async function getOpenBroadcastRoomSessions(
	supabase: SupabaseClient<Database>,
	options?: { kind?: "episode" | "global" },
): Promise<OpenBroadcastRoomSummary[]> {
	const now = new Date().toISOString();
	const sessionReader = supabase;
	let query = sessionReader
		.from("broadcast_room_sessions")
		.select(
			"id, anime_id, room_date, room_kind, room_key, scheduled_at, duration_minutes, episode_room_id, schedule_source, episode_number, anime:anime!broadcast_room_sessions_anime_id_fkey ( id, title, cover_url, aired_from, aired_to, broadcast_day )",
		)
		.lte("posting_opens_at", now)
		.gte("posting_closes_at", now)
		.order("scheduled_at");
	if (options?.kind) query = query.eq("room_kind", options.kind);
	const { data, error } = await query;
	if (error) {
		console.error("getOpenBroadcastRoomSessions failed:", error);
		return [];
	}
	type RawOpenBroadcastRoomRow = {
		id: string;
		anime_id: number;
		room_date: string;
		room_kind: "episode" | "global";
		room_key: string;
		scheduled_at: string;
		duration_minutes: number | null;
		episode_room_id: string | null;
		schedule_source: string | null;
		episode_number: number | null;
		anime: unknown;
	};
	const rows = (data ?? []) as RawOpenBroadcastRoomRow[];
	const episodeRows = rows.filter((row) => row.room_kind === "episode");
	const overrideBySessionKey = new Map<string, { is_cancelled: boolean | null }>();
	let overrideLookupFailed = false;
	if (episodeRows.length > 0) {
		const animeIds = [...new Set(episodeRows.map((row) => row.anime_id))];
		const roomDates = [...new Set(episodeRows.map((row) => row.room_date))];
		const reader = supabase;
		const { data: overrides, error: overrideError } = await reader
			.from("broadcast_room_overrides")
			.select("anime_id, room_date, is_cancelled")
			.in("anime_id", animeIds)
			.in("room_date", roomDates);
		if (overrideError) {
			console.error("getOpenBroadcastRoomSessions overrides failed:", overrideError);
			overrideLookupFailed = true;
		}
		for (const override of (overrides as
			| Pick<BroadcastRoomOverride, "anime_id" | "room_date" | "is_cancelled">[]
			| null) ?? []) {
			overrideBySessionKey.set(`${override.anime_id}:${override.room_date.slice(0, 10)}`, {
				is_cancelled: override.is_cancelled,
			});
		}
	}
	type RawAnime = {
		id: number;
		title: string;
		cover_url: string | null;
		aired_from: string | null;
		aired_to: string | null;
		broadcast_day: number | null;
	};
	const rawAnimeForRow = (anime: unknown): RawAnime | null => {
		const raw = Array.isArray(anime) ? anime[0] : anime;
		return raw ? (raw as RawAnime) : null;
	};
	return rows
		.filter((row) => {
			// 作品を読めない（情報がまだそろっていない・管理者が隠した）ルームは出さない。総合ロビーも同じ
			// （作品名が「不明」のまま一覧に出て、開いても見つからなかった）
			const anime = rawAnimeForRow(row.anime);
			if (!anime) return false;
			if (row.room_kind !== "episode") return true;
			const override = overrideBySessionKey.get(`${row.anime_id}:${row.room_date.slice(0, 10)}`);
			if (override?.is_cancelled) return false;
			if (row.schedule_source === "syobocal") return true;
			if (overrideLookupFailed) {
				// override取得の一時失敗でエピソードルームを全滅させない(fail-open)。
				// 中止判定はできないため、通常スケジュール判定のみで表示する。
				return animeIsScheduledForRoomDate(anime, row.room_date, false);
			}
			return animeIsScheduledForRoomDate(anime, row.room_date, override != null);
		})
		.map((row) => {
			const anime = rawAnimeForRow(row.anime);
			return {
				id: row.id,
				anime_id: String(row.anime_id),
				room_date: row.room_date,
				room_kind: row.room_kind as "episode" | "global",
				room_key: row.room_key,
				scheduled_at: row.scheduled_at,
				episode_number: row.episode_number ?? null,
				duration_minutes: row.duration_minutes ?? null,
				episode_room_id: row.episode_room_id ?? null,
				anime: anime ? { id: String(anime.id), title: anime.title, cover_url: anime.cover_url ?? null } : null,
			};
		});
}

/** マイリストの書き出し（#358）。本人のリストを作品の MAL の ID・題名つきで全部読む */
export async function getMylistForExport(
	supabase: SupabaseClient<Database>,
	userId: string,
): Promise<
	{
		malId: number | null;
		title: string;
		type: string | null;
		episodeCount: number | null;
		status: AnimeStatus;
		score: number | null;
		progress: number;
		startedOn: string | null;
		finishedOn: string | null;
		rewatchCount: number;
	}[]
> {
	const rows: {
		status: string;
		score: number | null;
		progress: number;
		started_on: string | null;
		finished_on: string | null;
		rewatch_count: number;
		// episode_count は DB では文字列で返ってくる（生成型も string）
		anime: {
			mal_id: number | null;
			title: string;
			type: string | null;
			episode_count: string | number | null;
		} | null;
	}[] = [];
	// 本番の max_rows は 1000 なので、ページに分けて読む
	for (let start = 0; ; start += 1000) {
		const { data, error } = await supabase
			.from("user_anime_list")
			.select(
				"status, score, progress, started_on, finished_on, rewatch_count, anime:anime_id ( mal_id, title, type, episode_count )",
			)
			.eq("user_id", userId)
			.order("anime_id", { ascending: true })
			.range(start, start + 999);
		if (error) failQuery("getMylistForExport", error);
		rows.push(...((data ?? []) as unknown as typeof rows));
		if (!data || data.length < 1000) break;
	}
	return rows.flatMap((row) =>
		row.anime
			? [
					{
						malId: row.anime.mal_id,
						title: row.anime.title,
						type: row.anime.type,
						episodeCount:
							row.anime.episode_count === null || !Number.isFinite(Number(row.anime.episode_count))
								? null
								: Number(row.anime.episode_count),
						status: row.status as AnimeStatus,
						score: row.score,
						progress: row.progress,
						startedOn: row.started_on,
						finishedOn: row.finished_on,
						rewatchCount: row.rewatch_count,
					},
				]
			: [],
	);
}

/**
 * 作品の共有用カード（/og/anime/[id]、#271）を決めるための最小限の列。
 * 公開されている作品の列だけなので、未ログイン（クローラー）でも読める
 */
export async function getAnimeOgSource(
	supabase: SupabaseClient<Database>,
	animeId: number,
): Promise<{
	title: string;
	cover_url: string | null;
	copyright: string | null;
	season: string | null;
	type: string | null;
} | null> {
	const { data, error } = await supabase
		.from("anime")
		.select("title,cover_url,copyright,season,type")
		.eq("id", animeId)
		.maybeSingle();
	if (error) {
		logQueryFailure("getAnimeOgSource", error);
		return null;
	}
	return data;
}

/**
 * フォローのおすすめ（203）。招待してくれた人がいれば先頭（243）。マイリストの共通の作品が多い人、足りなければ最近よく投稿している人。
 * 案内の補助なので、読めなければ空にする（失敗はログに残す）
 */
export async function getFollowSuggestions(supabase: SupabaseClient<Database>, limit = 5): Promise<FollowSuggestion[]> {
	const { data, error } = await supabase.rpc("get_follow_suggestions", { p_limit: limit });
	if (error) {
		logQueryFailure("getFollowSuggestions", error);
		return [];
	}
	return (data ?? []).map((row) => ({
		id: row.user_id,
		username: row.username,
		displayName: row.display_name,
		avatarUrl: row.avatar_url,
		sharedCount: row.shared_count,
		sharedTitles: row.shared_titles ?? [],
		isInviter: row.is_inviter === true,
	}));
}

// ---- マイリストの読み込み（#358）----

/** 読み込む行を作品に突き合わせたもの（import_mylist_entries に渡す形） */
export interface MatchedMylistRow {
	anime_id: number;
	status: TransferEntry["status"];
	score: number | null;
	progress: number;
	started_on: string | null;
	finished_on: string | null;
	/** 読み込む側に回数が無ければ null（登録済みの作品の回数を残す） */
	rewatch_count: number | null;
}

/**
 * 読み込んだ行を MAL の ID で作品に突き合わせる。話数の進捗は作品の話数を超えないように丸める。
 * 突き合わせに失敗したら null
 */
export async function matchMylistEntries(
	supabase: SupabaseClient<Database>,
	entries: TransferEntry[],
): Promise<{ rows: MatchedMylistRow[]; unmatched: { malId: number; title: string }[] } | null> {
	const malIds = [...new Set(entries.map((entry) => entry.malId))];
	const animeByMalId = new Map<number, { id: number; episode_count: number | null }>();
	for (let start = 0; start < malIds.length; start += 300) {
		const { data, error } = await supabase
			.from("anime")
			.select("id, mal_id, episode_count")
			.in("mal_id", malIds.slice(start, start + 300))
			.order("id", { ascending: true });
		if (error) {
			logQueryFailure("matchMylistEntries", error);
			return null;
		}
		for (const row of data ?? []) {
			// 同じ MAL の ID の作品が複数あれば、先に登録された方を使う
			if (row.mal_id !== null && !animeByMalId.has(row.mal_id)) {
				const episodes = row.episode_count === null ? null : Number(row.episode_count);
				animeByMalId.set(row.mal_id, {
					id: row.id,
					episode_count: episodes !== null && Number.isFinite(episodes) ? episodes : null,
				});
			}
		}
	}

	const unmatched: { malId: number; title: string }[] = [];
	const rows: MatchedMylistRow[] = [];
	for (const entry of entries) {
		const anime = animeByMalId.get(entry.malId);
		if (!anime) {
			unmatched.push({ malId: entry.malId, title: entry.title });
			continue;
		}
		const maxEpisodes = anime.episode_count && anime.episode_count > 0 ? anime.episode_count : null;
		rows.push({
			anime_id: anime.id,
			status: entry.status,
			score: entry.score,
			progress: maxEpisodes ? Math.min(entry.progress, maxEpisodes) : entry.progress,
			started_on: entry.startedOn,
			finished_on: entry.finishedOn,
			rewatch_count: entry.rewatchCount,
		});
	}
	return { rows, unmatched };
}

export interface MylistImportPreview {
	/** 新しくマイリストに入る作品の数 */
	newCount: number;
	/** すでにマイリストにある作品の数（残すか上書きするかを選んでもらう） */
	existingCount: number;
	unmatched: { malId: number; title: string }[];
}

/** 読み込む前に、新しく入る作品・登録済みの作品・Anipolis に無い作品を数える（書き込まない） */
export async function previewMylistImport(
	supabase: SupabaseClient<Database>,
	userId: string,
	entries: TransferEntry[],
): Promise<MylistImportPreview | null> {
	const matched = await matchMylistEntries(supabase, entries);
	if (!matched) return null;
	const animeIds = [...new Set(matched.rows.map((row) => row.anime_id))];
	let existingCount = 0;
	for (let start = 0; start < animeIds.length; start += 300) {
		const { data, error } = await supabase
			.from("user_anime_list")
			.select("anime_id")
			.eq("user_id", userId)
			.in("anime_id", animeIds.slice(start, start + 300));
		if (error) {
			logQueryFailure("previewMylistImport", error);
			return null;
		}
		existingCount += data?.length ?? 0;
	}
	return { newCount: animeIds.length - existingCount, existingCount, unmatched: matched.unmatched };
}
