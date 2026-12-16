<script lang="ts">
/**
 * 「×」で閉じるボタン（モーダルの見出し、下から出るシート、お知らせのカード）。
 * 見た目は 32px 四方・角丸（--radius-sm）で、押せる範囲は 40px 四方（スマホの決まり）。
 * 画面ごとに大きさ・形・記号（× ✕ アイコン）が違っていたので、これ1つにそろえる
 */
interface Props {
	onclick: () => void;
	/** 読み上げ用の名前。閉じた先が分かるほうがよいときは変える（「案内を閉じる」など） */
	label?: string;
	disabled?: boolean;
}

let { onclick, label = "閉じる", disabled = false }: Props = $props();
</script>

<button type="button" class="close-button" aria-label={label} {disabled} {onclick}>
	<span class="i-lucide-x" aria-hidden="true"></span>
</button>

<style>
.close-button {
	position: relative;
	display: grid;
	flex: none;
	place-items: center;
	width: 32px;
	height: 32px;
	padding: 0;
	border: 0;
	border-radius: var(--radius-sm);
	background: none;
	color: var(--color-text-muted);
	cursor: pointer;
}
/* 押せる範囲だけ 40px 四方に広げる */
.close-button::before {
	position: absolute;
	inset: -4px;
	content: "";
}
.close-button:hover:not(:disabled) {
	background: var(--color-surface-hover);
	color: var(--color-text);
}
.close-button:focus-visible {
	outline: 2px solid var(--color-accent);
	outline-offset: 2px;
}
.close-button:disabled {
	opacity: 0.5;
	cursor: not-allowed;
}
.close-button .i-lucide-x {
	width: 20px;
	height: 20px;
}
</style>
