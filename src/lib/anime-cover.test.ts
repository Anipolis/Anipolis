import { describe, expect, it } from "vitest";
import {
	coverObjectNameFromUrl,
	coverThumbObjectName,
	coverThumbUrl,
	isCoverSourceObject,
	replacedCoverObjectNames,
	uploadedCoverObjectName,
} from "./anime-cover";

const BASE = "https://example.supabase.co/storage/v1/object/public/anime-covers/";

describe("isCoverSourceObject", () => {
	it("accepts root-level image objects", () => {
		expect(isCoverSourceObject("1158.avif")).toBe(true);
		expect(isCoverSourceObject("pending_1700000000_abc.jpg")).toBe(true);
	});

	it("rejects thumbnails, folders, placeholders and names without an extension", () => {
		expect(isCoverSourceObject("thumbs/160/1158.avif")).toBe(false);
		expect(isCoverSourceObject(".emptyFolderPlaceholder")).toBe(false);
		expect(isCoverSourceObject("1158")).toBe(false);
		expect(isCoverSourceObject("")).toBe(false);
	});
});

describe("coverThumbObjectName", () => {
	it("replaces the extension with .avif under the thumbnail prefix", () => {
		expect(coverThumbObjectName("1158.avif")).toBe("thumbs/160/1158.avif");
		expect(coverThumbObjectName("pending_1_x.jpg")).toBe("thumbs/160/pending_1_x.avif");
	});
});

describe("coverObjectNameFromUrl", () => {
	it("extracts the object name and ignores query strings", () => {
		expect(coverObjectNameFromUrl(`${BASE}1158.avif`)).toBe("1158.avif");
		expect(coverObjectNameFromUrl(`${BASE}1158.avif?v=2`)).toBe("1158.avif");
	});

	it("returns null for other buckets, thumbnails and external hosts", () => {
		expect(
			coverObjectNameFromUrl("https://example.supabase.co/storage/v1/object/public/post-images/a.jpg"),
		).toBeNull();
		expect(coverObjectNameFromUrl(`${BASE}thumbs/160/1158.avif`)).toBeNull();
		expect(coverObjectNameFromUrl("https://cdn.example.com/cover.jpg")).toBeNull();
		expect(coverObjectNameFromUrl(`${BASE}%E0%A4%A.jpg`)).toBeNull();
	});
});

describe("coverThumbUrl", () => {
	it("builds the thumbnail URL on the same host", () => {
		expect(coverThumbUrl(`${BASE}1158.avif`)).toBe(`${BASE}thumbs/160/1158.avif`);
		expect(coverThumbUrl(`${BASE}5.jpg?t=1`)).toBe(`${BASE}thumbs/160/5.avif`);
	});

	it("returns null when there is no thumbnail convention for the URL", () => {
		expect(coverThumbUrl(null)).toBeNull();
		expect(coverThumbUrl(undefined)).toBeNull();
		expect(coverThumbUrl("")).toBeNull();
		expect(coverThumbUrl("blob:http://localhost/abc")).toBeNull();
	});
});

const SHA = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("uploadedCoverObjectName", () => {
	it("puts the first 12 hex digits of the content hash in the name", () => {
		expect(uploadedCoverObjectName("1158", SHA, "webp")).toBe("1158-0123456789ab.webp");
	});

	it("keeps the thumbnail derivation unique per content", () => {
		const name = uploadedCoverObjectName("1158", SHA, "png");
		expect(isCoverSourceObject(name)).toBe(true);
		expect(coverThumbObjectName(name)).toBe("thumbs/160/1158-0123456789ab.avif");
		expect(coverThumbUrl(`${BASE}${name}`)).toBe(`${BASE}thumbs/160/1158-0123456789ab.avif`);
	});
});

describe("replacedCoverObjectNames", () => {
	const next = "1158-ffffffffffff.webp";

	it("returns the previous admin upload and its thumbnail", () => {
		expect(replacedCoverObjectNames("1158", `${BASE}1158.png`, next)).toEqual(["1158.png", "thumbs/160/1158.avif"]);
		expect(replacedCoverObjectNames("1158", `${BASE}1158-0123456789ab.jpg?t=1`, next)).toEqual([
			"1158-0123456789ab.jpg",
			"thumbs/160/1158-0123456789ab.avif",
		]);
	});

	it("does not remove the cover that is still in use", () => {
		expect(replacedCoverObjectNames("1158", `${BASE}${next}`, next)).toEqual([]);
	});

	it("does not remove files of other anime, imports, pending uploads or other buckets", () => {
		expect(replacedCoverObjectNames("1158", `${BASE}11580.png`, next)).toEqual([]);
		expect(replacedCoverObjectNames("1158", `${BASE}115.png`, next)).toEqual([]);
		expect(replacedCoverObjectNames("1158", `${BASE}1158-x.png`, next)).toEqual([]);
		expect(replacedCoverObjectNames("1158", `${BASE}mal-52991-0123456789ab.avif`, next)).toEqual([]);
		expect(replacedCoverObjectNames("1158", `${BASE}pending_1700000000_abc.jpg`, next)).toEqual([]);
		expect(replacedCoverObjectNames("1158", `${BASE}thumbs/160/1158.avif`, next)).toEqual([]);
		expect(replacedCoverObjectNames("1158", `${BASE}og/1158-abc.jpg`, next)).toEqual([]);
		expect(
			replacedCoverObjectNames(
				"1158",
				"https://example.supabase.co/storage/v1/object/public/post-images/1158.png",
				next,
			),
		).toEqual([]);
		expect(replacedCoverObjectNames("1158", "https://cdn.example.com/1158.png", next)).toEqual([]);
		expect(replacedCoverObjectNames("1158", null, next)).toEqual([]);
	});

	it("treats the anime id literally", () => {
		expect(replacedCoverObjectNames("1.5", `${BASE}1x5.png`, next)).toEqual([]);
	});
});
