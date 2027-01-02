import { describe, expect, it } from "vitest";
import { isPostDetailPath, isPostShortId, isPostUuid, postPath, postPublicId } from "./post-id";

describe("post-id（#6 NanoID）", () => {
	it("10文字の英数字62文字だけを short_id として認める", () => {
		expect(isPostShortId("aB3dE5fG7h")).toBe(true);
		expect(isPostShortId("0123456789")).toBe(true);
		expect(isPostShortId("ABCDEFGHIJ")).toBe(true);
		// 長さ違い・記号入り・UUID は弾く
		expect(isPostShortId("aB3dE5fG7")).toBe(false);
		expect(isPostShortId("aB3dE5fG7hK")).toBe(false);
		expect(isPostShortId("aB3dE5fG-_")).toBe(false);
		expect(isPostShortId("123e4567-e89b-12d3-a456-426614174000")).toBe(false);
	});

	it("UUID 形式を大小文字を問わず判定する", () => {
		expect(isPostUuid("123e4567-e89b-12d3-a456-426614174000")).toBe(true);
		expect(isPostUuid("123E4567-E89B-12D3-A456-426614174000")).toBe(true);
		expect(isPostUuid("aB3dE5fG7h")).toBe(false);
		expect(isPostUuid("not-a-uuid")).toBe(false);
	});

	it("short_id があれば優先し、未設定なら従来の id にフォールバックする", () => {
		expect(postPublicId({ id: "uuid-1", short_id: "aB3dE5fG7h" })).toBe("aB3dE5fG7h");
		expect(postPath({ id: "uuid-1", short_id: "aB3dE5fG7h" })).toBe("/posts/aB3dE5fG7h");
		expect(postPath({ id: "uuid-1", short_id: null })).toBe("/posts/uuid-1");
		expect(postPath({ id: "uuid-1" })).toBe("/posts/uuid-1");
	});

	it("詳細ページのパス判定は short_id と旧 id の両方に反応する", () => {
		const post = { id: "uuid-1", short_id: "aB3dE5fG7h" };
		expect(isPostDetailPath("/posts/aB3dE5fG7h", post)).toBe(true);
		expect(isPostDetailPath("/posts/uuid-1", post)).toBe(true);
		expect(isPostDetailPath("/posts/other12345", post)).toBe(false);
		expect(isPostDetailPath("/", post)).toBe(false);
	});
});
