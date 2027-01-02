import { postPath } from "#lib/post-id.ts";
import { buildAnimeRoomLabel, buildAnimeRoomLabelSuffix, buildEventRoomLabel, type Post } from "#lib/types.ts";

/**
 * title はルーム名の全文。suffix があるときは title が「{name} {suffix}」の形で、
 * 幅が足りないときは name（作品名）を省略し、suffix（話数など）は残す
 */
export type PostRoomContext = { href: string; title: string; name: string; suffix: string | null };

function normalizeRoomTag(value: string) {
	return value.trim().replace(/^#+/, "").toLowerCase();
}

function fallbackRoomTag(title: string) {
	return title.replace(/\s+/g, "").replace(/[^\p{L}\p{N}_]/gu, "");
}

function getRoomTagCandidates(post: Post) {
	// イベントルームリンク付き投稿: 旧仕様で自動付与されていた末尾タグを非表示にする
	if (post.event_room) {
		return [normalizeRoomTag(post.event_room.hashtag)].filter((tag) => tag.length > 0);
	}
	const anime = post.anime_quote;
	if ((!post.broadcast_room_session_id && !post.episode_room_id) || !anime?.room_href) return [];
	return [
		...(anime.official_hashtag ?? []).map(normalizeRoomTag),
		normalizeRoomTag(fallbackRoomTag(anime.title)),
	].filter((tag) => tag.length > 0);
}

/** Room posts already show their room, so the auto-appended trailing room tag is redundant. */
export function getPostDisplayContent(post: Post): string {
	const content = post.content;
	const roomTags = getRoomTagCandidates(post);
	if (roomTags.length === 0) return content;
	const trimmed = content.trimEnd();
	const normalized = trimmed.toLowerCase();
	for (const tag of roomTags) {
		const suffix = `#${tag}`;
		if (!normalized.endsWith(suffix)) continue;
		const before = trimmed.slice(0, trimmed.length - suffix.length);
		if (before.length > 0 && !/\s$/.test(before)) continue;
		return before.trimEnd();
	}
	return content;
}

/**
 * 話数ルーム・特番ルームへの投稿のリンクには、その投稿の位置で開くよう ?post= を付ける
 * （返信は一覧に出ないので、返信先の位置にする）。作品ルーム・イベントのルームには付けない
 */
function roomHrefAtPost(post: Post, href: string): string {
	if (!post.episode_room_id || !/^\/rooms\/anime\/[^/]+\/(ep|sp)\//.test(href)) return href;
	const targetPostId = post.parent_id ? post.parent_short_id || post.parent_id : post.short_id || post.id;
	return `${href}?post=${encodeURIComponent(targetPostId)}`;
}

/**
 * 投稿 1 件へのリンク（共有）。話数ルーム・特番ルームの投稿は、ルームをその投稿の位置で開く
 * （Discord のメッセージリンクと同じ考え方）。場所を持たない普通の投稿だけ /posts/… を使う
 */
export function getPostPermalink(post: Post): string {
	const room = getPostRoomContext(post);
	return room?.href.includes("?post=") ? room.href : postPath(post);
}

export function getPostRoomContext(post: Post): PostRoomContext | null {
	if (post.anime_quote?.room_href) {
		const title = buildAnimeRoomLabel(post.anime_quote);
		const suffix = buildAnimeRoomLabelSuffix(post.anime_quote);
		return {
			href: roomHrefAtPost(post, post.anime_quote.room_href),
			title,
			name: suffix ? post.anime_quote.title : title,
			suffix,
		};
	}
	if (post.event_room) {
		const title = buildEventRoomLabel(post.event_room);
		return { href: `/events/${post.event_room.id}`, title, name: title, suffix: null };
	}
	return null;
}
