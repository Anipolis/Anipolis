import { describe, expect, it } from "vitest";
import { waitingExchangeBecameMatched } from "./exchange-match.ts";

const anime = { id: "1", title: "作品" };

describe("waitingExchangeBecameMatched", () => {
	it("待機していた行が成立に変わったら true", () => {
		expect(waitingExchangeBecameMatched("w1", null, { id: "w1", received_anime: anime })).toBe(true);
	});

	it("待機を取り消しただけなら、前回の成立が残っていても false", () => {
		expect(waitingExchangeBecameMatched("w2", null, { id: "w1", received_anime: anime })).toBe(false);
	});

	it("まだ待機中なら false", () => {
		expect(waitingExchangeBecameMatched("w1", "w1", { id: "w0", received_anime: anime })).toBe(false);
	});

	it("もともと待機していなければ false", () => {
		expect(waitingExchangeBecameMatched(null, null, { id: "w1", received_anime: anime })).toBe(false);
	});

	it("成立が1件もなければ false", () => {
		expect(waitingExchangeBecameMatched("w1", null, null)).toBe(false);
	});

	it("届いた作品が読めない成立は false", () => {
		expect(waitingExchangeBecameMatched("w1", null, { id: "w1", received_anime: null })).toBe(false);
	});
});
