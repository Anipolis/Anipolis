interface Options {
	following: boolean;
	newestFirst: boolean;
}

/** Preserve the first visible post when media or earlier rows change height. */
export function timelineScroll(node: HTMLElement, options: Options) {
	let anchor: HTMLElement | undefined;
	let offset = 0;
	function remember() {
		const top = node.getBoundingClientRect().top;
		anchor = Array.from(node.querySelectorAll<HTMLElement>("[data-post-id]")).find(
			(post) => post.getBoundingClientRect().bottom > top,
		);
		if (anchor) offset = anchor.getBoundingClientRect().top - top;
	}
	function restore() {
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
		},
	};
}
