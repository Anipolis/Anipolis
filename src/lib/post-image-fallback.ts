import type { Attachment } from "svelte/attachments";
import { postImageMediaUrlFromSigned } from "./post-image-url.ts";

// 投稿画像の <img> に付ける。
//
//   <img src={url} {@attach postImageFallback} alt="…" loading="lazy">
//
// ページに出す投稿画像の URL は1時間で切れる（#316）。画像は画面に入るまで読み込まないので、
// 実況ルームやタイムラインを長く開いたあとで出てきた画像は、期限切れの URL を読みに行って壊れる（#721）。
// 読み込みに失敗したら、期限の無い固定リンク（/api/media/post-images/…）へ切り替える。固定リンクは
// アクセスのたびに閲覧できるかを確かめるので、見えなくなった投稿の画像が出ることはない。
//
// onerror={...} と書かないのは UserAvatar と同じ理由（SSR がインラインの onerror 属性を出し、CSP に止められる）。

/** 期限付き URL の読み込みに失敗した投稿画像を、固定リンクへ切り替える */
export const postImageFallback: Attachment<HTMLImageElement> = (img) => {
	const fallBack = () => {
		// 固定リンクに切り替えたあとの失敗（削除済み・見えない投稿）では null が返り、繰り返さない
		const mediaUrl = postImageMediaUrlFromSigned(img.getAttribute("src") ?? "");
		if (mediaUrl) img.src = mediaUrl;
	};
	// SSR の HTML で先に読み込みに失敗した画像には error が届かないので、付けたときにも確かめる
	if (img.complete && img.naturalWidth === 0 && img.getAttribute("src")) fallBack();
	img.addEventListener("error", fallBack);
	return () => img.removeEventListener("error", fallBack);
};
