<script lang="ts">
import type { Snippet } from "svelte";
import Modal from "./Modal.svelte";

/**
 * スマホで画面の下端からせり上がるシート。開く・閉じる・フォーカスは Modal が受け持つ。
 * 開いた瞬間、シートはまだ画面の下の外にあり、ブラウザは中のボタンへフォーカスを移して見える位置まで
 * <dialog> をスクロールする。そのままだと動きが打ち消されるので、はみ出しを外枠で切り、スクロールできなくする
 */
interface Props {
	onclose: () => void;
	/** 見出し（ModalHeader）の id */
	labelledby: string;
	children: Snippet;
}

let { onclose, labelledby, children }: Props = $props();
</script>

<Modal {onclose} {labelledby}>
	<div class="bottom-sheet-area">
		<div class="bottom-sheet">{@render children()}</div>
	</div>
</Modal>

<style>
.bottom-sheet-area {
	position: fixed;
	inset: 0;
	/* hidden だとフォーカスでスクロールするので clip にする */
	overflow: clip;
	/* シートの外を押したら、<dialog> が受け取って閉じる */
	pointer-events: none;
}

.bottom-sheet {
	position: absolute;
	right: 0;
	bottom: 0;
	left: 0;
	display: flex;
	flex-direction: column;
	max-height: 85dvh;
	padding-bottom: env(safe-area-inset-bottom);
	border-top: 1px solid var(--color-border);
	border-radius: var(--radius-lg) var(--radius-lg) 0 0;
	background: var(--color-bg-card);
	box-shadow: 0 -8px 40px rgba(0, 0, 0, 0.25);
	pointer-events: auto;
	animation: bottom-sheet-enter 0.25s cubic-bezier(0.32, 0.72, 0, 1);
}

@keyframes bottom-sheet-enter {
	from {
		transform: translateY(100%);
	}
}

@media (prefers-reduced-motion: reduce) {
	.bottom-sheet {
		animation: none;
	}
}
</style>
