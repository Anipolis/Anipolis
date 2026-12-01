<script lang="ts">
import SettingsBackLink from "#lib/components/SettingsBackLink.svelte";
import { MYLIST_IMPORT_SOURCES } from "#lib/mylist-import-sources.ts";

// マイリストの読み込み・書き出し（#358）。読み込む元を 1 つ選んでもらい、元ごとのページ
// （/settings/mylist-data/{id}）へ移る。ページを分けると、ブラウザの「戻る」でここへ戻れる
</script>

<svelte:head><title>マイリストの読み込み・書き出し - Anipolis</title></svelte:head>

<div class="page-container" style="justify-content: center;">
	<main style="flex: 0 1 640px; min-width: 0;">
		<div class="settings-card">
			<SettingsBackLink />
			<h1 class="settings-title">マイリストの読み込み・書き出し</h1>

			<section class="transfer-section" aria-labelledby="import-heading">
				<h2 id="import-heading" class="transfer-heading">読み込む</h2>
				<!-- ログイン画面の手段のボタンと同じ並び -->
				<ul class="transfer-sources">
					{#each MYLIST_IMPORT_SOURCES as source (source.id)}
						<li>
							<a class="btn btn-secondary transfer-source" href="/settings/mylist-data/{source.id}"
								>{source.title}</a
							>
						</li>
					{/each}
				</ul>
			</section>

			<!-- 書き出しは読み込みとは別の用事なので、ページの下に控えめに置く -->
			<section class="transfer-section transfer-export" aria-labelledby="export-heading">
				<h2 id="export-heading" class="transfer-export-heading">書き出す</h2>
				<ul class="transfer-export-links">
					<li>
						<a href="/api/mylist/export?format=mal" download
							><span class="i-lucide-download" aria-hidden="true"></span>MyAnimeList・AniList 用（XML）</a
						>
					</li>
					<li>
						<a href="/api/mylist/export?format=csv" download
							><span class="i-lucide-download" aria-hidden="true"></span>CSV</a
						>
					</li>
				</ul>
			</section>
		</div>
	</main>
</div>

<style>
.transfer-section + .transfer-section {
	margin-top: 28px;
	padding-top: 20px;
	border-top: 1px solid var(--color-border);
}

.transfer-heading {
	margin: 0 0 12px;
	font-size: 1rem;
	font-weight: 700;
}

.transfer-sources {
	display: flex;
	flex-direction: column;
	gap: 10px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.transfer-source {
	width: 100%;
	justify-content: center;
}

/* 書き出し: 見出しも小さくし、リンクを 1 行に並べる */
.transfer-export {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px 16px;
}

.transfer-export-heading {
	margin: 0;
	color: var(--color-text-muted);
	font-size: 0.875rem;
	font-weight: 600;
}

.transfer-export-links {
	display: flex;
	flex-wrap: wrap;
	gap: 4px 16px;
	margin: 0;
	padding: 0;
	list-style: none;
	font-size: 0.875rem;
}

.transfer-export-links a {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	min-height: 36px;
}

.transfer-export-links [class^="i-lucide"] {
	width: 14px;
	height: 14px;
	flex-shrink: 0;
}
</style>
