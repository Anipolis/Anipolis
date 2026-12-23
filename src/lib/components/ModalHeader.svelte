<script lang="ts">
import type { Snippet } from "svelte";
import CloseButton from "./CloseButton.svelte";

/**
 * モーダルと、下から出るシートの見出し。題名（左）と「×」（右）。
 * 題名の大きさ・太さ、「×」の大きさ・形、余白が画面ごとに違っていたので、これ1つにそろえる。
 * 親の <Modal labelledby={id}> と同じ id を渡す
 */
interface Props {
	/** 題名の id（Modal の labelledby で指す） */
	id: string;
	title: string;
	onclose: () => void;
	closeLabel?: string;
	closeDisabled?: boolean;
	/** 余白のあるカードの中に置くとき。左右の余白と下の線を付けない */
	inset?: boolean;
	/** 題名の左に置くもの（戻るボタン、色の印など） */
	leading?: Snippet;
	/** 題名の右に添えるもの（件数など） */
	children?: Snippet;
	/** 「×」の左に置く操作（投稿画面の「投稿」ボタンなど）。題名の一部ではないので見出しの外に出す */
	actions?: Snippet;
}

let {
	id,
	title,
	onclose,
	closeLabel = "閉じる",
	closeDisabled = false,
	inset = false,
	leading,
	children,
	actions,
}: Props = $props();
</script>

<header class="modal-header" class:modal-header--inset={inset}>
	{@render leading?.()}
	<h2 {id} class="modal-header-title">
		<span class="modal-header-title-text">{title}</span>
		{#if children}
			<span class="modal-header-extra">{@render children()}</span>
		{/if}
	</h2>
	{@render actions?.()}
	<CloseButton onclick={onclose} label={closeLabel} disabled={closeDisabled} />
</header>

<style>
.modal-header {
	display: flex;
	flex: none;
	align-items: center;
	gap: 8px;
	padding: 12px 12px 12px 16px;
	border-bottom: 1px solid var(--color-border);
}
.modal-header--inset {
	padding: 0;
	border-bottom: 0;
}
/* 段の見出しと同じ大きさ・太さ（--text-md・700） */
.modal-header-title {
	display: flex;
	flex: 1;
	align-items: baseline;
	gap: 8px;
	min-width: 0;
	margin: 0;
	color: var(--color-text);
	font-size: var(--text-md);
	font-weight: 700;
	line-height: 1.4;
}
.modal-header-title-text {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.modal-header-extra {
	flex: none;
	color: var(--color-text-muted);
	font-size: var(--text-sm);
	font-weight: 500;
}
</style>
