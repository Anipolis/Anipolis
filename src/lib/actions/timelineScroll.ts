interface Options {
	following: boolean;
	newestFirst: boolean;
}

/** Preserve the first visible post when media or earlier rows change height. */
export function timelineScroll(node: HTMLElement, options: Options) {
	let anchor: HTMLElement | undefined;
	let offset = 0;
	// 押して開け閉めした行。この行の高さが変わったとき（操作や返信が開く・返信が読み込まれる）は、
	// 最新へ寄せずに行の上端を動かさない。追従中に最新へ寄せると、行が上へ開いたように見える
	let opened: HTMLElement | undefined;
	let openedHeight = 0;
	let openedOffset = 0;
	function rememberOpened() {
		if (!opened?.isConnected) return;
		openedOffset = opened.getBoundingClientRect().top - node.getBoundingClientRect().top;
	}
	function handleClick(event: MouseEvent) {
		const row = (event.target as Element | null)?.closest<HTMLElement>("[data-post-id]");
		if (!row || !node.contains(row)) return;
		opened = row;
		openedHeight = row.getBoundingClientRect().height;
		rememberOpened();
	}
	/** 押した行の高さが変わっていたら、上端を保って下へ開く。入りきらない分だけ、行の上端が隠れない範囲で送る */
	function keepOpenedRow(): boolean {
		if (!opened?.isConnected) return false;
		const height = opened.getBoundingClientRect().height;
		if (height === openedHeight) return false;
		openedHeight = height;
		const view = node.getBoundingClientRect();
		node.scrollTop += opened.getBoundingClientRect().top - view.top - openedOffset;
		const row = opened.getBoundingClientRect();
		const below = row.bottom - view.bottom;
		if (below > 0) node.scrollTop += Math.min(below, Math.max(0, row.top - view.top));
		return true;
	}
	function remember() {
		rememberOpened();
		const top = node.getBoundingClientRect().top;
		anchor = Array.from(node.querySelectorAll<HTMLElement>("[data-post-id]")).find(
			(post) => post.getBoundingClientRect().bottom > top,
		);
		if (anchor) offset = anchor.getBoundingClientRect().top - top;
	}
	function restore() {
		if (keepOpenedRow()) {
			remember();
			return;
		}
		if (options.following) {
			node.scrollTop = options.newestFirst ? 0 : node.scrollHeight;
		} else if (anchor?.isConnected) {
			node.scrollTop += anchor.getBoundingClientRect().top - node.getBoundingClientRect().top - offset;
		}
		remember();
	}
	const observer = new ResizeObserver(restore);
	// The viewport can shrink without the content changing, e.g. when the room composer grows.
	observer.observe(node);
	if (node.firstElementChild) observer.observe(node.firstElementChild);
	node.addEventListener("scroll", remember);
	node.addEventListener("click", handleClick);
	remember();
	return {
		update(next: Options) {
			// 追従に戻っただけでは動かさない。スクロールで最新の近くまで戻ったときに、残りの分だけ
			// 最新へ吸い付くように動いてしまうため（「最新へ」や自分の投稿では、呼ぶ側が最新へ動かす）。
			// 次に中身が増えたとき・高さが変わったときには、restore が最新へ合わせる
			const reorder = options.newestFirst !== next.newestFirst;
			options = next;
			if (reorder) queueMicrotask(restore);
		},
		destroy() {
			observer.disconnect();
			node.removeEventListener("scroll", remember);
			node.removeEventListener("click", handleClick);
		},
	};
}
