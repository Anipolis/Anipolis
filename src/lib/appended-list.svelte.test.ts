import { flushSync } from "svelte";
import { describe, expect, it, vi } from "vitest";
import { createAppendedList, type ListPage } from "./appended-list.svelte.ts";
import type { TimelineCursor } from "./timeline-cursor.ts";

type Row = { id: string; created_at: string };

/** n が大きいほど新しい行。ID は並びの確認がしやすいよう番号にする */
function row(n: number): Row {
	return { id: `p${String(n).padStart(3, "0")}`, created_at: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString() };
}
function rows(from: number, to: number): Row[] {
	const result: Row[] = [];
	for (let n = from; n >= to; n -= 1) result.push(row(n));
	return result;
}
function cursorOf(item: Row): TimelineCursor {
	return { createdAt: item.created_at, id: item.id };
}
/** from から to まで（新しい順）の1ページ。続きがあれば、最後の行を目印にする */
function page(from: number, to: number, more = true): ListPage<Row> {
	const items = rows(from, to);
	const last = items[items.length - 1];
	return { items, nextCursor: more && last ? cursorOf(last) : null };
}

function setup(first: ListPage<Row> | null, fetchPage: (cursor: TimelineCursor) => Promise<ListPage<Row>>) {
	const state = $state({ first, key: "me:all" });
	let list!: ReturnType<typeof createAppendedList<Row>>;
	const cleanup = $effect.root(() => {
		list = createAppendedList<Row>({
			first: () => state.first,
			key: () => state.key,
			position: cursorOf,
			fetchPage,
		});
	});
	flushSync();
	return { state, list, cleanup, ids: () => list.items.map((item) => item.id) };
}

describe("続きを下に足していく一覧", () => {
	it("「さらに読み込む」で、続きが下に足され、目印が進む", async () => {
		const fetchPage = vi.fn(async () => page(7, 5));
		const { list, ids, cleanup } = setup(page(10, 8), fetchPage);
		expect(ids()).toEqual(["p010", "p009", "p008"]);
		expect(list.nextCursor).toEqual(cursorOf(row(8)));

		await list.loadMore();
		expect(fetchPage).toHaveBeenCalledWith(cursorOf(row(8)));
		expect(ids()).toEqual(["p010", "p009", "p008", "p007", "p006", "p005"]);
		expect(list.nextCursor).toEqual(cursorOf(row(5)));

		// 最後のページ（続きの目印なし）まで読んだら、もう取りに行かない
		fetchPage.mockResolvedValueOnce(page(4, 3, false));
		await list.loadMore();
		expect(list.nextCursor).toBeNull();
		await list.loadMore();
		expect(fetchPage).toHaveBeenCalledTimes(2);
		cleanup();
	});

	it("新しい投稿で先頭のページがずれても、押し出された行を引き継ぎ、穴も重複も作らない", async () => {
		const { state, list, ids, cleanup } = setup(page(10, 8), async () => page(7, 5));
		await list.loadMore();

		// 新しい p011 が入り、p008 は先頭のページ（3件）の外へ押し出された
		state.first = page(11, 9);
		flushSync();
		expect(ids()).toEqual(["p011", "p010", "p009", "p008", "p007", "p006", "p005"]);
		// 続きの目印は、足した分のもののまま
		expect(list.nextCursor).toEqual(cursorOf(row(5)));
		cleanup();
	});

	it("先頭のページから消えた行（削除・非表示）は引き継がず、繰り上がった行も重ねない", async () => {
		const { state, ids, list, cleanup } = setup(page(10, 8), async () => page(7, 5));
		await list.loadMore();

		// p009 が消え、先頭のページは p010・p008・p007 になった（p007 は足した分にもある）
		state.first = { items: [row(10), row(8), row(7)], nextCursor: cursorOf(row(7)) };
		flushSync();
		expect(ids()).toEqual(["p010", "p008", "p007", "p006", "p005"]);
		cleanup();
	});

	it("足した行が先頭のページに繰り上がったあとで消えたら、足した分からも出てこない", async () => {
		const { state, ids, list, cleanup } = setup(page(10, 8), async () => page(7, 5));
		await list.loadMore();

		// p009 が消えて p007 が先頭のページに繰り上がる
		state.first = { items: [row(10), row(8), row(7)], nextCursor: cursorOf(row(7)) };
		flushSync();
		expect(ids()).toEqual(["p010", "p008", "p007", "p006", "p005"]);

		// その p007 も、ほかの人の削除で消えた（先頭のページは p010・p008・p006）
		state.first = { items: [row(10), row(8), row(6)], nextCursor: cursorOf(row(6)) };
		flushSync();
		expect(ids()).toEqual(["p010", "p008", "p006", "p005"]);
		cleanup();
	});

	it("最初の読み込みが届く前に先頭のページがずれても、押し出された行を落とさない", async () => {
		let resolve!: (value: ListPage<Row>) => void;
		const fetchPage = vi.fn(() => new Promise<ListPage<Row>>((done) => (resolve = done)));
		const { state, list, ids, cleanup } = setup(page(10, 8), fetchPage);
		const pending = list.loadMore();

		// 応答の前に p011 が入り、p008 が先頭のページの外へ押し出された
		state.first = page(11, 9);
		flushSync();
		// 続きは、押した時点の目印（p008 より前）から取っている
		resolve(page(7, 5));
		await pending;
		expect(fetchPage).toHaveBeenCalledWith(cursorOf(row(8)));
		expect(ids()).toEqual(["p011", "p010", "p009", "p008", "p007", "p006", "p005"]);
		cleanup();
	});

	it("最初の読み込みに失敗しても、押した時点の目印から押し直せる", async () => {
		const fetchPage = vi
			.fn<(cursor: TimelineCursor) => Promise<ListPage<Row>>>()
			.mockRejectedValueOnce(new Error("503"))
			.mockResolvedValueOnce(page(7, 5));
		const { state, list, ids, cleanup } = setup(page(10, 8), fetchPage);
		await list.loadMore();
		state.first = page(11, 9);
		flushSync();
		expect(ids()).toEqual(["p011", "p010", "p009", "p008"]);

		await list.loadMore();
		expect(fetchPage).toHaveBeenLastCalledWith(cursorOf(row(8)));
		expect(ids()).toEqual(["p011", "p010", "p009", "p008", "p007", "p006", "p005"]);
		cleanup();
	});

	it("先頭のページの読み直しに失敗しても（null）、足した分と目印を持ったまま、次に読めたら続ける", async () => {
		const fetchPage = vi.fn(async () => page(7, 5));
		const { state, list, ids, cleanup } = setup(page(10, 8), fetchPage);
		await list.loadMore();

		// 読み直しに失敗した。画面は「読み込めませんでした」を出す（一覧は空）
		state.first = null;
		flushSync();
		expect(ids()).toEqual([]);

		// 次に読めた。足した分はそのまま、続きも足した分の目印から読める
		state.first = page(10, 8);
		flushSync();
		expect(ids()).toEqual(["p010", "p009", "p008", "p007", "p006", "p005"]);
		expect(list.nextCursor).toEqual(cursorOf(row(5)));
		cleanup();
	});

	it("先頭のページが最後まで届いたあとで続きができたら、「さらに読み込む」が戻る", async () => {
		const fetchPage = vi.fn(async () => page(7, 5));
		const { state, list, ids, cleanup } = setup(page(10, 8), fetchPage);
		await list.loadMore();

		// 行が減って、先頭のページだけで最後まで届いた（続きなし）
		state.first = page(10, 9, false);
		flushSync();
		expect(ids()).toEqual(["p010", "p009"]);
		expect(list.nextCursor).toBeNull();

		// 行が増えて、先頭のページにまた続きができた。その目印から足せる
		state.first = page(12, 10);
		flushSync();
		expect(list.nextCursor).toEqual(cursorOf(row(10)));
		fetchPage.mockResolvedValueOnce(page(9, 9, false));
		await list.loadMore();
		expect(fetchPage).toHaveBeenLastCalledWith(cursorOf(row(10)));
		expect(ids()).toEqual(["p012", "p011", "p010", "p009"]);
		cleanup();
	});

	it("読み込みの途中で先頭のページが最後まで届いたら、遅れて届いた続きは足さない", async () => {
		let resolve!: (value: ListPage<Row>) => void;
		const fetchPage = vi.fn(() => new Promise<ListPage<Row>>((done) => (resolve = done)));
		const { state, list, ids, cleanup } = setup(page(10, 8), fetchPage);
		const pending = list.loadMore();

		state.first = page(10, 9, false);
		flushSync();
		expect(list.loading).toBe(false);
		resolve(page(7, 5));
		await pending;
		expect(ids()).toEqual(["p010", "p009"]);
		expect(list.nextCursor).toBeNull();
		cleanup();
	});

	it("まだ足していないときは、読み直しで前のページの行を引き継がない", () => {
		const { state, ids, cleanup } = setup(page(10, 8), async () => page(7, 5));
		state.first = page(11, 9);
		flushSync();
		expect(ids()).toEqual(["p011", "p010", "p009"]);
		cleanup();
	});

	it("足した分の中の行が消えたら（自分で削除した）、一覧から外す", async () => {
		const { list, ids, cleanup } = setup(page(10, 8), async () => page(7, 5));
		await list.loadMore();
		list.remove("p006");
		flushSync();
		expect(ids()).toEqual(["p010", "p009", "p008", "p007", "p005"]);
		cleanup();
	});

	it("読み込めなかったら失敗を伝え、押し直すと続きが足される", async () => {
		const fetchPage = vi
			.fn<(cursor: TimelineCursor) => Promise<ListPage<Row>>>()
			.mockRejectedValueOnce(new Error("503"))
			.mockResolvedValueOnce(page(7, 5));
		const { list, ids, cleanup } = setup(page(10, 8), fetchPage);
		await list.loadMore();
		expect(list.failed).toBe(true);
		expect(list.loading).toBe(false);
		// 失敗しても、続きの目印は残る（「続きなし」にしない）
		expect(list.nextCursor).toEqual(cursorOf(row(8)));

		await list.loadMore();
		expect(list.failed).toBe(false);
		expect(ids()).toHaveLength(6);
		cleanup();
	});

	it("読み込み中にもう一度押しても、二重に取りに行かない", async () => {
		let resolve!: (value: ListPage<Row>) => void;
		const fetchPage = vi.fn(() => new Promise<ListPage<Row>>((done) => (resolve = done)));
		const { list, ids, cleanup } = setup(page(10, 8), fetchPage);
		const first = list.loadMore();
		expect(list.loading).toBe(true);
		await list.loadMore();
		expect(fetchPage).toHaveBeenCalledTimes(1);
		resolve(page(7, 5));
		await first;
		expect(ids()).toHaveLength(6);
		cleanup();
	});

	it("別の一覧に切り替わったら足した分を捨て、遅れて届いた続きも足さない", async () => {
		let resolve!: (value: ListPage<Row>) => void;
		const fetchPage = vi.fn(() => new Promise<ListPage<Row>>((done) => (resolve = done)));
		const { state, list, ids, cleanup } = setup(page(10, 8), fetchPage);
		const pending = list.loadMore();

		// タブを切り替えた（別の一覧）。前の一覧への読み込みは、まだ返っていない
		state.key = "me:following";
		state.first = page(30, 28);
		flushSync();
		expect(list.loading).toBe(false);
		resolve(page(7, 5));
		await pending;
		expect(ids()).toEqual(["p030", "p029", "p028"]);
		expect(list.nextCursor).toEqual(cursorOf(row(28)));
		cleanup();
	});
});
