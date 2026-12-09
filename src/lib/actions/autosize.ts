/** Re-measure after binding updates and width changes, including clearing a submitted draft. */
export function autosize(node: HTMLTextAreaElement, _value: string) {
	function resize() {
		// 高さを測り直すと、欄の中のスクロール位置が動く。末尾で打っている間は一番下に固定し、
		// 途中を直している間は元の位置へ戻す（上限の高さを超えたあと、改行と次の1文字で位置が揺れていた）
		const scrollTop = node.scrollTop;
		const atEnd = node.selectionEnd >= node.value.length;
		node.style.height = "auto";
		node.style.height = `${node.scrollHeight}px`;
		node.scrollTop = atEnd ? node.scrollHeight : scrollTop;
	}
	let width = 0;
	const observer = new ResizeObserver(() => {
		if (width === node.clientWidth) return;
		width = node.clientWidth;
		resize();
	});
	observer.observe(node);
	queueMicrotask(resize);
	return {
		update(_value: string) {
			queueMicrotask(resize);
		},
		destroy() {
			observer.disconnect();
		},
	};
}
