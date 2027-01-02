/** 投稿の公開 URL に使う NanoID（英数字 62 文字・10 文字、261_posts_short_id） */
export const POST_SHORT_ID_LENGTH = 10;
export const POST_SHORT_ID_PATTERN = /^[0-9A-Za-z]{10}$/;
export const POST_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPostShortId(value: string): boolean {
	return POST_SHORT_ID_PATTERN.test(value);
}

export function isPostUuid(value: string): boolean {
	return POST_UUID_PATTERN.test(value);
}

/** 公開 URL に使う投稿 ID。short_id が未取得のときだけ従来の id（UUID）にフォールバックする */
export function postPublicId(post: { id: string; short_id?: string | null | undefined }): string {
	return post.short_id || post.id;
}

/** 投稿詳細ページのパス（/posts/<short_id>） */
export function postPath(post: { id: string; short_id?: string | null | undefined }): string {
	return `/posts/${postPublicId(post)}`;
}

/** 現在のパスがこの投稿の詳細ページ（short_id または旧 UUID）を指しているか */
export function isPostDetailPath(
	pathname: string,
	post: { id: string; short_id?: string | null | undefined },
): boolean {
	return pathname === `/posts/${post.id}` || (Boolean(post.short_id) && pathname === `/posts/${post.short_id}`);
}
