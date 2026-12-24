/**
 * 投稿を削除できたことを、画面の一覧へ知らせる。
 * 「さらに読み込む」で足した分は画面側で持っていて、削除のあとの読み直しでは取り直さないので、
 * 一覧はこの知らせで、消えた投稿を外す（ルームのミュートの知らせ ROOM_MUTED_EVENT と同じ形）
 */
export const POST_DELETED_EVENT = "anipolis:post-deleted";

export function announcePostDeleted(postId: string) {
	window.dispatchEvent(new CustomEvent(POST_DELETED_EVENT, { detail: { id: postId } }));
}

/**
 * 削除の知らせを聞いて、消えた投稿の ID を渡す。戻り値で聞くのをやめる（$effect の後片づけにそのまま返せる）。
 * 続きを下に足す一覧は、これで足した分からも投稿を外す
 */
export function listenPostDeleted(onDeleted: (postId: string) => void): () => void {
	const handle = (event: Event) => {
		const id = deletedPostId(event);
		if (id) onDeleted(id);
	};
	window.addEventListener(POST_DELETED_EVENT, handle);
	return () => window.removeEventListener(POST_DELETED_EVENT, handle);
}

/** 知らせ（POST_DELETED_EVENT）から、削除された投稿の ID を取り出す */
export function deletedPostId(event: Event): string | null {
	const detail = (event as CustomEvent<{ id?: unknown }>).detail;
	return typeof detail?.id === "string" ? detail.id : null;
}
