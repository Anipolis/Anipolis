<script lang="ts">
import LegalBody from "./LegalBody.svelte";
import Modal from "./Modal.svelte";
import ModalHeader from "./ModalHeader.svelte";

/**
 * ログイン画面の上に重ねて出す規約・ポリシー（shallow routing）。
 * URL は /terms などに変わるので、ブラウザの「戻る」で閉じられ、入力中の内容も残る
 */
interface Props {
	title: string;
	html: string;
	onclose: () => void;
	/** 本文の中のリンクを押したとき（規約からポリシーへのリンクなどを、重ねた表示の中で開くため） */
	onlink?: (event: MouseEvent, link: HTMLAnchorElement) => void;
}

let { title, html, onclose, onlink }: Props = $props();

// 中身が差し替わったら（規約 → ポリシーなど）先頭から読めるようにする
let body = $state<HTMLDivElement | null>(null);
$effect(() => {
	void html;
	if (body) body.scrollTop = 0;
});

function handleBodyClick(event: MouseEvent) {
	const link = (event.target as Element | null)?.closest("a");
	if (link) onlink?.(event, link);
}

// 本文は HTML を流し込むだけなので、リンクのクリックは監視で拾う（本文自体は操作要素にしない）
$effect(() => {
	const node = body;
	if (!node) return;
	node.addEventListener("click", handleBodyClick);
	return () => node.removeEventListener("click", handleBodyClick);
});
</script>

<!-- Esc・背景のクリックは Modal が受けて閉じる -->
<Modal {onclose} labelledby="legal-overlay-title">
	<div class="legal-overlay">
		<ModalHeader id="legal-overlay-title" {title} {onclose} closeLabel="閉じて入力画面に戻る" />
		<div class="legal-overlay-body" bind:this={body}>
			<LegalBody {html} />
		</div>
		<div class="legal-overlay-footer">
			<button type="button" class="btn btn-primary legal-overlay-back" onclick={onclose}>入力画面に戻る</button>
		</div>
	</div>
</Modal>

<style>
.legal-overlay {
	display: flex;
	flex-direction: column;
	width: min(720px, 100%);
	max-height: min(88dvh, 900px);
	overflow: hidden;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	background: var(--color-surface);
	box-shadow: 0 24px 64px rgb(0 0 0 / 0.34);
	color: var(--color-text);
}

.legal-overlay-body {
	flex: 1 1 auto;
	min-height: 0;
	padding: 18px 22px;
	overflow-y: auto;
	overscroll-behavior: contain;
}

.legal-overlay-footer {
	flex: none;
	padding: 12px 22px;
	border-top: 1px solid var(--color-border);
}

.legal-overlay-back {
	width: 100%;
	justify-content: center;
}

@media (max-width: 640px) {
	/* スマホでは画面いっぱいに出す（Modal の入れ物の余白を外す） */
	:global(dialog.modal):has(> .legal-overlay) {
		padding: 0;
	}

	.legal-overlay {
		width: 100%;
		max-height: none;
		height: 100dvh;
		border: 0;
		border-radius: 0;
	}

	.legal-overlay-body,
	.legal-overlay-footer {
		padding-inline: 16px;
	}
}
</style>
