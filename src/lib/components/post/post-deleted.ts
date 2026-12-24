/**
 * 投稿を削除できたことを、画面の一覧へ知らせる。
 * 「さらに読み込む」で足した分は画面側で持っていて、削除のあとの読み直しでは取り直さないので、
 * 一覧はこの知らせで、消えた投稿を外す（ルームのミュートの知らせ ROOM_MUTED_EVENT と同じ形）
 */
export const POST_DELETED_EVENT = "anipolis:post-deleted";

export function announcePostDeleted(postId: string) {
	window.dispatchEvent(new CustomEvent(POST_DELETED_EVENT, { detail: { id: postId } }));
}

/** 知らせ（POST_DELETED_EVENT）から、削除された投稿の ID を取り出す */
export function deletedPostId(event: Event): string | null {
	const detail = (event as CustomEvent<{ id?: unknown }>).detail;
	return typeof detail?.id === "string" ? detail.id : null;
}
