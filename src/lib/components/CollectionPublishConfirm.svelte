<script lang="ts">
import { enhance } from "#lib/enhance.ts";
import Modal from "./Modal.svelte";

/**
 * 非公開のコレクションで共有を押したときに尋ねる画面。公開にしてから、続けて共有してもらう。
 * コレクションは非公開で作られるので、共有の入口を隠すと「共有できる」ことに気づけない。
 * 入口は出しておき、押したときにここで公開にしてもらう（あとから設定で非公開に戻せる）
 */
interface Props {
	/** 公開にするフォームアクション（/collections/{id}?/publishCollection） */
	action: string;
	onclose: () => void;
	/** 公開にできた。呼ぶ側はここで共有のメニューを開く */
	onpublished: () => void;
}

let { action, onclose, onpublished }: Props = $props();

let submitting = $state(false);
let errorMessage = $state("");
</script>

<Modal
	{onclose}
	dismissible={!submitting}
	labelledby="collection-publish-title"
	describedby="collection-publish-description"
>
	<form
		method="POST"
		{action}
		class="publish-confirm"
		use:enhance={() => {
			submitting = true;
			errorMessage = "";
			return async ({ result, update }) => {
				if (result.type === "success") {
					// 公開になった一覧・詳細を読み直してから、共有へ進む
					await update({ reset: false });
					submitting = false;
					onpublished();
					return;
				}
				submitting = false;
				errorMessage =
					result.type === "failure"
						? (((result.data ?? {}) as { message?: string }).message ?? "公開にできませんでした")
						: "公開にできませんでした";
			};
		}}
	>
		<h3 id="collection-publish-title">このコレクションを公開しますか？</h3>
		<p id="collection-publish-description">
			いまは非公開です。公開すると、投稿でシェアしたり、リンクを送ったりできます。あとから設定で非公開に戻せます。
		</p>
		{#if errorMessage}
			<p class="field-error-msg" role="alert">{errorMessage}</p>
		{/if}
		<div class="publish-confirm-actions">
			<button type="button" class="btn btn-secondary" disabled={submitting} onclick={onclose}>やめる</button>
			<button type="submit" class="btn btn-primary" disabled={submitting}>
				{submitting ? "公開しています..." : "公開して共有する"}
			</button>
		</div>
	</form>
</Modal>

<style>
.publish-confirm {
	display: flex;
	flex-direction: column;
	gap: 12px;
	width: min(100%, 400px);
	padding: 20px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	background: var(--color-surface);
	box-shadow: 0 24px 60px rgb(0 0 0 / 0.36);
}
.publish-confirm h3 {
	margin: 0;
	font-size: 16px;
	font-weight: 700;
}
.publish-confirm p {
	margin: 0;
	color: var(--color-text-muted);
	font-size: 14px;
	line-height: 1.7;
}
.publish-confirm-actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: 8px;
	margin-top: 4px;
}
</style>
