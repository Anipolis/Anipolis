<script lang="ts">
import Modal from "#lib/components/Modal.svelte";

/**
 * 編集のモーダルを、保存していない変更があるまま閉じようとしたときの確認。
 * 「×」・Esc・背景のクリック・「キャンセル」のどれでも、変更があればこれを出す（押し間違いで入力が消えないように）。
 * この確認を Esc や背景のクリックで閉じると「編集を続ける」と同じ。
 * 親のモーダルの <dialog> の中に置く（外に置くと、showModal() で開いた親の後ろに隠れる）
 */
type Props = {
	oncontinue: () => void;
	ondiscard: () => void;
};

let { oncontinue, ondiscard }: Props = $props();
</script>

<Modal
	onclose={oncontinue}
	role="alertdialog"
	labelledby="discard-changes-title"
	describedby="discard-changes-description"
>
	<div class="discard-changes">
		<h3 id="discard-changes-title">変更を破棄しますか？</h3>
		<p id="discard-changes-description">保存していない変更は消えます。</p>
		<div class="discard-changes-actions">
			<button type="button" class="btn btn-secondary" onclick={oncontinue}>編集を続ける</button>
			<button type="button" class="btn btn-secondary discard-changes-discard" onclick={ondiscard}>
				破棄する
			</button>
		</div>
	</div>
</Modal>

<style>
.discard-changes {
	width: min(100%, 360px);
	padding: 22px;
	border: 1px solid var(--color-border-hover);
	border-radius: var(--radius);
	background: var(--color-surface);
	text-align: center;
}

.discard-changes h3 {
	margin: 0;
	color: var(--color-text);
	font-size: 1rem;
}

.discard-changes p {
	margin: 10px 0 18px;
	color: var(--color-text-muted);
	font-size: 0.84rem;
	line-height: 1.6;
}

.discard-changes-actions {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 10px;
}

.discard-changes-actions .btn {
	justify-content: center;
	min-height: 40px;
}

.discard-changes-discard {
	color: var(--color-danger);
}
</style>
