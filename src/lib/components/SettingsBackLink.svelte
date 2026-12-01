<script lang="ts">
import { settingsBackHref } from "#lib/settings-back.ts";
import { page } from "$app/state";

/**
 * 設定の各ページの上に置く戻るリンク。ふつうは設定メニューの、そのページがあるカテゴリーへ戻る。
 * 設定の中の下のページ（マイリストの読み込み元ごとのページなど）は、href と label で一つ上のページへ戻す
 */
type Props = {
	href?: string;
	label?: string;
};

let { href, label = "設定" }: Props = $props();

const backHref = $derived(href ?? settingsBackHref(page.url.pathname));
</script>

<a href={backHref} class="btn btn-ghost settings-back-link" aria-label={href ? `${label}へ戻る` : "設定メニューへ戻る"}>
	<span class="i-lucide-arrow-left" aria-hidden="true"></span>
	{label}
</a>

<style>
.settings-back-link {
	margin-bottom: 16px;
}
</style>
