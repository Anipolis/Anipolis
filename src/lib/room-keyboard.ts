/**
 * スマホのルームで、ソフトウェアキーボードの高さを CSS 変数 --room-keyboard-offset に入れる。
 * 投稿欄と下のナビを、キーボードの分だけ持ち上げるのに使う。
 * VirtualKeyboard API があればキーボードを画面に重ねる設定にし、外すときに元へ戻す。
 * 戻り値は後片付けの関数
 */
export function installRoomKeyboardTracking(): () => void {
	const virtualKeyboard = (navigator as Navigator & { virtualKeyboard?: { overlaysContent: boolean } })
		.virtualKeyboard;
	const previousOverlaysContent = virtualKeyboard?.overlaysContent;
	if (virtualKeyboard) virtualKeyboard.overlaysContent = true;

	const update = () => {
		const viewport = window.visualViewport;
		const offset = viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0;
		document.documentElement.style.setProperty("--room-keyboard-offset", `${Math.round(offset)}px`);
	};
	update();
	window.addEventListener("resize", update);
	window.visualViewport?.addEventListener("resize", update);
	window.visualViewport?.addEventListener("scroll", update);

	return () => {
		window.removeEventListener("resize", update);
		window.visualViewport?.removeEventListener("resize", update);
		window.visualViewport?.removeEventListener("scroll", update);
		document.documentElement.style.removeProperty("--room-keyboard-offset");
		if (virtualKeyboard && previousOverlaysContent !== undefined) {
			virtualKeyboard.overlaysContent = previousOverlaysContent;
		}
	};
}
