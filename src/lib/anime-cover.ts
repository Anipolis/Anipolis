// アニメカバー画像のサムネイル規約。アプリ（表示）とスクリプト（生成）で共有するので
// SvelteKit 固有の import（$app/*・$env/*）を持ち込まないこと。#lib は Node でも解決できる。
//
// 原寸: anime-covers/<name>.<ext>
// サムネイル: anime-covers/thumbs/160/<name>.avif
// サムネイルは scripts/generate-cover-thumbnails.ts が後追いで生成するため、
// 存在しない可能性がある。表示側（CoverImage）は読み込み失敗時に原寸へ戻す。
//
// 原寸の名前には内容ハッシュを入れ、同じ名前を別の画像で上書きしない。差し替えると URL も
// サムネイルの名前も変わるので、長期キャッシュしても古い画像が残らない。

export const ANIME_COVER_BUCKET = "anime-covers";
export const COVER_THUMB_WIDTH = 160;
export const COVER_THUMB_PREFIX = `thumbs/${COVER_THUMB_WIDTH}/`;
/** 内容ハッシュ入りの名前で上書きしないので、1年の長期キャッシュにしてよい */
export const COVER_IMMUTABLE_CACHE_SECONDS = "31536000";

const PUBLIC_OBJECT_MARKER = `/storage/v1/object/public/${ANIME_COVER_BUCKET}/`;

/** バケット直下の原寸カバーのオブジェクト名か（サムネイルやサブフォルダは除く） */
export function isCoverSourceObject(name: string): boolean {
	return name.length > 0 && !name.includes("/") && !name.startsWith(".") && /\.[a-z0-9]+$/i.test(name);
}

/** 原寸カバーのオブジェクト名からサムネイルのオブジェクト名を得る */
export function coverThumbObjectName(sourceName: string): string {
	return `${COVER_THUMB_PREFIX}${sourceName.replace(/\.[^.]+$/, "")}.avif`;
}

/**
 * 管理画面でアップロードしたカバーのオブジェクト名。`<作品ID>-<内容のsha256先頭12桁>.<拡張子>`。
 * 取り込みスクリプトの mal-<MAL ID>-<sha256先頭12桁>.avif と同じく内容で名前が決まる。
 */
export function uploadedCoverObjectName(animeId: string, sha256Hex: string, ext: string): string {
	return `${animeId}-${sha256Hex.slice(0, 12)}.${ext}`;
}

const UPLOADED_COVER_EXTENSIONS = ["jpg", "png", "webp", "avif"];

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 管理画面でカバーを差し替えたとき、片付けてよい古い原寸とサムネイルのオブジェクト名。
 * 差し替え前の URL が anime-covers 直下の、その作品の管理画面アップロード
 * （旧来の `<作品ID>.<拡張子>` か `<作品ID>-<ハッシュ>.<拡張子>`）を指すときだけ返す。
 * 取り込みスクリプトのカバー（mal-…、出典を anime_cover_assets に残す）や新規登録時の pending_…、
 * 外部 URL、他の作品のファイル、差し替え後と同じファイルは消さない。
 */
export function replacedCoverObjectNames(
	animeId: string,
	previousUrl: string | null | undefined,
	nextObjectName: string,
): string[] {
	if (!previousUrl) return [];
	const previous = coverObjectNameFromUrl(previousUrl);
	if (!previous || previous === nextObjectName) return [];
	const pattern = new RegExp(
		`^${escapeRegExp(animeId)}(?:-[0-9a-f]{12})?\\.(?:${UPLOADED_COVER_EXTENSIONS.join("|")})$`,
	);
	if (!pattern.test(previous)) return [];
	return [previous, coverThumbObjectName(previous)];
}

/** anime-covers の公開 URL ならバケット内のオブジェクト名を返す */
export function coverObjectNameFromUrl(url: string): string | null {
	const index = url.indexOf(PUBLIC_OBJECT_MARKER);
	if (index < 0) return null;
	const rest = url.slice(index + PUBLIC_OBJECT_MARKER.length).split(/[?#]/)[0] ?? "";
	let name: string;
	try {
		name = decodeURIComponent(rest);
	} catch {
		return null;
	}
	return isCoverSourceObject(name) ? name : null;
}

/** カバーの公開 URL からサムネイルの公開 URL を得る。対象外の URL は null */
export function coverThumbUrl(url: string | null | undefined): string | null {
	if (!url) return null;
	const name = coverObjectNameFromUrl(url);
	if (!name) return null;
	const index = url.indexOf(PUBLIC_OBJECT_MARKER);
	const base = url.slice(0, index + PUBLIC_OBJECT_MARKER.length);
	return base + coverThumbObjectName(name).split("/").map(encodeURIComponent).join("/");
}

/**
 * © の無い作品は cover_url が隠れる（migration 136）。画像の実体はあるのに © が無いため
 * 表示されていない状態か。管理画面で「保存したのに出ない」理由を示すのに使う
 */
export function isCoverHiddenWithoutCopyright(anime: {
	copyright: string | null;
	cover_source_url: string | null;
}): boolean {
	return !anime.copyright?.trim() && !!anime.cover_source_url;
}
