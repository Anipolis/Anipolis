/**
 * 画面のうち実際に見えている高さ（ソフトウェアキーボードを除いた分）を、CSS 変数 --visual-viewport-height に入れる。
 * スマホの全画面の作品選びなど、キーボードの上に収めたい画面の高さに使う（100dvh は、キーボードが出ても縮まない端末がある）。
 * 指で拡大している間は見えている範囲が狭くなるだけなので、拡大前の画面の高さを入れる。
 * 戻り値は後片付けの関数
 */
export function installVisualViewportHeight(): () => void {
	const viewport = window.visualViewport;
	const update = () => {
		const zoomed = viewport ? Math.abs(viewport.scale - 1) > 0.01 : false;
		const height = viewport && !zoomed ? viewport.height : window.innerHeight;
		document.documentElement.style.setProperty("--visual-viewport-height", `${Math.round(height)}px`);
	};
	update();
	window.addEventListener("resize", update);
	viewport?.addEventListener("resize", update);

	return () => {
		window.removeEventListener("resize", update);
		viewport?.removeEventListener("resize", update);
		document.documentElement.style.removeProperty("--visual-viewport-height");
	};
}
