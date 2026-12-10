import { describe, expect, it } from "vitest";
import { postImageFallback } from "./post-image-fallback";

const SIGNED = "https://project.supabase.co/storage/v1/object/sign/post-images/user-1/a.png?token=expired";
const MEDIA = "/api/media/post-images/user-1/a.png";

function createImage(src: string) {
	const img = document.createElement("img");
	img.setAttribute("src", src);
	return img;
}

describe("postImageFallback（#721）", () => {
	it("期限付き URL の読み込みに失敗したら、固定リンクへ切り替える", () => {
		const img = createImage(SIGNED);
		postImageFallback(img);
		img.dispatchEvent(new Event("error"));
		expect(img.getAttribute("src")).toBe(MEDIA);
	});

	it("固定リンクも読み込めなかったら、そのままにする（繰り返さない）", () => {
		const img = createImage(SIGNED);
		postImageFallback(img);
		img.dispatchEvent(new Event("error"));
		img.dispatchEvent(new Event("error"));
		expect(img.getAttribute("src")).toBe(MEDIA);
	});

	it("投稿画像でない URL には何もしない", () => {
		const img = createImage("https://example.com/a.png");
		postImageFallback(img);
		img.dispatchEvent(new Event("error"));
		expect(img.getAttribute("src")).toBe("https://example.com/a.png");
	});

	it("付ける前に失敗していた画像（SSR の HTML）も切り替える", () => {
		const img = createImage(SIGNED);
		Object.defineProperty(img, "complete", { value: true });
		Object.defineProperty(img, "naturalWidth", { value: 0 });
		postImageFallback(img);
		expect(img.getAttribute("src")).toBe(MEDIA);
	});

	it("まだ読み込んでいない画像（loading=lazy）には触らない", () => {
		const img = createImage(SIGNED);
		Object.defineProperty(img, "complete", { value: false });
		postImageFallback(img);
		expect(img.getAttribute("src")).toBe(SIGNED);
	});

	it("外したあとは見張らない", () => {
		const img = createImage(SIGNED);
		Object.defineProperty(img, "complete", { value: false });
		const cleanup = postImageFallback(img);
		if (typeof cleanup === "function") cleanup();
		img.dispatchEvent(new Event("error"));
		expect(img.getAttribute("src")).toBe(SIGNED);
	});
});
