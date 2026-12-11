/** 要素が見える範囲の上端と下端（スクロールする・はみ出しを隠す祖先すべてと、画面の重なり） */
export function visibleBounds(element: HTMLElement): { top: number; bottom: number } {
	let top = 0;
	let bottom = window.innerHeight;
	for (let parent = element.parentElement; parent; parent = parent.parentElement) {
		const overflowY = getComputedStyle(parent).overflowY;
		if (overflowY === "auto" || overflowY === "scroll" || overflowY === "hidden") {
			const rect = parent.getBoundingClientRect();
			top = Math.max(top, rect.top);
			bottom = Math.min(bottom, rect.bottom);
		}
	}
	return { top, bottom };
}
