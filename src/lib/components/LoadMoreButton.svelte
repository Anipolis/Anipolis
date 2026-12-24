<script lang="ts">
/**
 * 一覧の下の「さらに読み込む」。押すと、続きがその場で下に足される（別のページへは移らない）。
 * 読み込み中は押せなくして文字を変え、失敗したら理由を出して押し直せるようにする
 */
interface Props {
	loading: boolean;
	failed: boolean;
	onclick: () => void;
}

let { loading, failed, onclick }: Props = $props();
</script>

{#if failed}
	<p class="load-more-error" role="alert">続きを読み込めませんでした。もう一度押してください。</p>
{/if}
<button type="button" class="load-more-btn" disabled={loading} aria-busy={loading} {onclick}>
	{loading ? "読み込み中…" : "さらに読み込む"}
</button>

<style>
.load-more-btn {
	display: block;
	width: 100%;
	padding: 14px 16px;
	border: 0;
	border-top: 1px solid var(--color-border);
	border-radius: 0;
	background: transparent;
	color: var(--color-accent);
	font-family: inherit;
	font-size: 0.9rem;
	font-weight: 500;
	text-align: center;
	cursor: pointer;
	transition: background 0.12s;
}
.load-more-btn:hover:not(:disabled) {
	background: color-mix(in srgb, var(--color-accent) 6%, transparent);
}
.load-more-btn:disabled {
	color: var(--color-text-muted);
	cursor: default;
}
.load-more-error {
	margin: 0;
	padding: 12px 16px 0;
	border-top: 1px solid var(--color-border);
	color: var(--color-error-text);
	font-size: 0.85rem;
	text-align: center;
}
.load-more-error + .load-more-btn {
	border-top: 0;
}
</style>
