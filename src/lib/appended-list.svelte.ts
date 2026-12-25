import { untrack } from "svelte";
import { SvelteSet } from "svelte/reactivity";
import { compareTimelineDesc, type TimelineCursor } from "#lib/timeline-cursor.ts";

/** 一覧の1ページ。nextCursor が null なら続きは無い */
export interface ListPage<T> {
	items: T[];
	nextCursor: TimelineCursor | null;
}

/**
 * 続きの1ページを、一覧ごとの入口（/api/timeline など）から取る。params はタブなど、一覧を決める値。
 * 取れなければ例外にする（createAppendedList が「読み込めませんでした」を出して、押し直せるようにする）
 */
export async function fetchListPage<T>(
	path: string,
	cursor: TimelineCursor,
	params: Record<string, string> = {},
): Promise<ListPage<T>> {
	const query = new URLSearchParams({ ...params, before: cursor.createdAt, before_id: cursor.id });
	const response = await fetch(`${path}?${query}`);
	if (!response.ok) throw new Error(`${path} ${response.status}`);
	return (await response.json()) as ListPage<T>;
}

interface AppendedListOptions<T> {
	/**
	 * 先頭のページ（load の結果）。まだ読めていない・読み直しに失敗したときは null を返す。
	 * 失敗を空のページ（nextCursor: null）で返すと、「最後まで届いた」と取り違えて足した分を捨ててしまう
	 */
	first: () => ListPage<T> | null;
	/** 別の一覧に切り替わったら変わる値（タブ・アカウント）。変わったら、足した分を捨てる */
	key: () => string;
	/** 並びの中での位置（一覧と同じ並びの 日時・ID）。先頭のページが読み直されたとき、押し出された分を見分ける */
	position: (item: T) => TimelineCursor;
	/** 目印より前（古い側）の1ページを取る。取れなければ例外にする */
	fetchPage: (cursor: TimelineCursor) => Promise<ListPage<T>>;
}

/**
 * 「さらに読み込む」で、続きを下に足していく一覧。
 *
 * 先頭のページは load が返し、投稿や削除のあとの読み直しでも取り直すのは先頭の1ページだけ。
 * 足した分はここで持ち続ける（読み直しのたびに全部を取り直さない）。
 *
 * - 先頭のページが読み直されて新しい行が入ると、前の先頭ページの末尾は50件の外へ押し出される。
 *   足した分とのあいだに穴が空かないよう、押し出された行（新しい先頭ページの続きの目印より古いもの）を引き継ぐ。
 *   目印より新しいのに新しい先頭ページに無い行は、消えた（削除・非表示）ものなので引き継がない。
 *   足した分の中の行も、新しい先頭ページの範囲に入ったら手放す（先頭ページにあればそちらを出し、無ければ消えた行）。
 * - 最初の「さらに読み込む」を押した時点で、続きの目印を固定する。応答が届く前に先頭のページがずれても、
 *   押し出された行を引き継げるようにするため（固定しないと、ずれた分だけ穴が空く）。
 * - 先頭のページの読み直しに失敗したとき（first が null）は、足した分と続きの目印を持ったまま待つ。
 *   次に読めたとき、そこから続ける。
 * - 新しい先頭のページが最後まで届いたら（nextCursor が null）、「まだ足していない」状態に戻す。
 *   あとで行が増えて先頭のページに続きができたら、その目印からまた足せる。
 * - 足した分の中の行が消えたとき（自分で削除したなど）は、remove で外す。
 * - 読み込みの途中で別の一覧に切り替わったら、遅れて届いた結果は捨てる。
 */
export function createAppendedList<T extends { id: string }>(options: AppendedListOptions<T>) {
	// 先頭のページより後ろに並べる行（押し出された行 → 足したページの順）
	let older = $state.raw<T[]>([]);
	// 足した分の続きの目印。undefined は、まだ一度も足そうとしていない（先頭のページの目印を使う）。
	// 最初に押した時点で、そのとき使う目印に固定する（読み込み中・失敗のあいだも、先頭のページのずれに引きずられない）
	let olderCursor = $state.raw<TimelineCursor | null | undefined>(undefined);
	let loading = $state(false);
	let failed = $state(false);
	const removed = new SvelteSet<string>();

	let lastKey: string | null = null;
	let lastFirst: ListPage<T> | null = null;
	// 一覧が切り替わるたびに進める。古い一覧への読み込みの結果を見分ける
	let generation = 0;

	$effect.pre(() => {
		const key = options.key();
		const first = options.first();
		untrack(() => {
			if (key !== lastKey) {
				lastKey = key;
				lastFirst = first;
				generation += 1;
				older = [];
				olderCursor = undefined;
				loading = false;
				failed = false;
				removed.clear();
				return;
			}
			if (!first || first === lastFirst) return;
			const previous = lastFirst;
			lastFirst = first;
			// まだ足そうとしていなければ、先頭のページだけで続きの目印まで揃っている
			if (!previous || olderCursor === undefined) return;
			const boundary = first.nextCursor;
			if (!boundary) {
				// 新しい先頭のページが最後まで届いた。後ろに並べるものは無いので、まだ足していない状態に戻す
				// （null のまま固定すると、あとで先頭のページに続きができても「さらに読み込む」が戻らない）。
				// 読み込みの途中なら、その結果は古い並びのものなので捨てる
				generation += 1;
				older = [];
				olderCursor = undefined;
				loading = false;
				failed = false;
				return;
			}
			// 新しい先頭ページの続きの目印より古い行だけを、後ろに並べる
			const isBeyond = (item: T) => compareTimelineDesc(options.position(item), boundary) > 0;
			const fresh = new Set(first.items.map((item) => item.id));
			// 足した分のうち、新しい先頭ページの範囲に入った行は手放す。先頭ページにあればそちらを出す。
			// 無ければ、ほかの人の削除や非表示で消えた行（残すと、次の読み直しで出てきてしまう）
			const kept = older.filter(isBeyond);
			const held = new Set(kept.map((item) => item.id));
			const pushedOut = previous.items.filter(
				(item) => !fresh.has(item.id) && !held.has(item.id) && isBeyond(item),
			);
			if (pushedOut.length === 0 && kept.length === older.length) return;
			older = [...pushedOut, ...kept];
		});
	});

	const items = $derived.by(() => {
		const first = options.first();
		if (!first) return [];
		const seen = new Set<string>();
		const result: T[] = [];
		for (const item of [...first.items, ...older]) {
			if (seen.has(item.id) || removed.has(item.id)) continue;
			seen.add(item.id);
			result.push(item);
		}
		return result;
	});

	const nextCursor = $derived(olderCursor === undefined ? (options.first()?.nextCursor ?? null) : olderCursor);

	async function loadMore(): Promise<void> {
		const cursor = nextCursor;
		if (loading || !cursor) return;
		const startedIn = generation;
		loading = true;
		failed = false;
		// 最初に押した時点の目印に固定する（応答が届く前に先頭のページがずれても、押し出された行を引き継ぐ）
		if (olderCursor === undefined) olderCursor = cursor;
		try {
			const page = await options.fetchPage(cursor);
			if (startedIn !== generation) return;
			const held = new Set(older.map((item) => item.id));
			older = [...older, ...page.items.filter((item) => !held.has(item.id))];
			olderCursor = page.nextCursor;
		} catch {
			if (startedIn === generation) failed = true;
		} finally {
			if (startedIn === generation) loading = false;
		}
	}

	return {
		/** 先頭のページと足した分をつないだ一覧（同じ行は1回だけ） */
		get items() {
			return items;
		},
		/** 続きの目印。null なら最後まで読んだ */
		get nextCursor() {
			return nextCursor;
		},
		get loading() {
			return loading;
		},
		/** 直前の読み込みに失敗した（押し直せる） */
		get failed() {
			return failed;
		},
		loadMore,
		/** 消えた行（自分で削除した投稿など）を一覧から外す */
		remove(id: string) {
			removed.add(id);
		},
	};
}
