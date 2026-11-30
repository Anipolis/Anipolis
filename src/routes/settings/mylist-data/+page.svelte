<script lang="ts">
import SettingsBackLink from "#lib/components/SettingsBackLink.svelte";
import { invalidateAll } from "$app/navigation";

// マイリストの読み込み・書き出し（#358）。MyAnimeList のエクスポートをそのまま読み込める

interface ImportResponse {
	inserted: number;
	updated: number;
	skipped: number;
	total: number;
	unmatched: { malId: number; title: string }[];
	invalid: { line: string; reason: string }[];
	invalidCount: number;
}

// /api/mylist/import と同じ上限。画面には書かず、超えたファイルを選んだときだけ伝える
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

let file = $state<File | null>(null);
let fileError = $state<string | null>(null);
let overwrite = $state(false);
let importing = $state(false);
let errorMessage = $state<string | null>(null);
let result = $state<ImportResponse | null>(null);

function pickFile(event: Event & { currentTarget: HTMLInputElement }) {
	const picked = event.currentTarget.files?.[0] ?? null;
	result = null;
	errorMessage = null;
	if (picked && picked.size > MAX_UPLOAD_BYTES) {
		file = null;
		fileError = "ファイルが大きすぎます（5MB まで）";
		event.currentTarget.value = "";
		return;
	}
	file = picked;
	fileError = null;
}

async function submit(event: SubmitEvent) {
	event.preventDefault();
	if (!file || importing) return;
	importing = true;
	errorMessage = null;
	result = null;
	const body = new FormData();
	body.set("file", file);
	body.set("overwrite", String(overwrite));
	try {
		const response = await fetch("/api/mylist/import", { method: "POST", body });
		const payload = await response.json().catch(() => null);
		if (!response.ok) {
			errorMessage = payload?.message ?? "読み込みに失敗しました";
			return;
		}
		result = payload as ImportResponse;
		await invalidateAll();
	} catch {
		errorMessage = "通信に失敗しました。もう一度お試しください";
	} finally {
		importing = false;
	}
}
</script>

<svelte:head><title>マイリストの読み込み・書き出し - Anipolis</title></svelte:head>

<div class="page-container" style="justify-content: center;">
	<main style="flex: 0 1 640px; min-width: 0;">
		<div class="settings-card">
			<SettingsBackLink />
			<h1 class="settings-title">マイリストの読み込み・書き出し</h1>

			<section class="transfer-section" aria-labelledby="import-heading">
				<h2 id="import-heading" class="transfer-heading">読み込む</h2>
				<!-- MyAnimeList から移ってくる人が、ファイルの入手先で行き止まりにならないように -->
				<p class="transfer-link">
					<a href="https://myanimelist.net/panel.php?go=export" target="_blank" rel="noopener noreferrer"
						>MyAnimeList でエクスポートする<span class="i-lucide-external-link" aria-hidden="true"></span
						><span class="sr-only">（新しいタブで開く）</span></a
					>
				</p>
				<form class="auth-form" onsubmit={submit}>
					<div class="field">
						<span class="field-label" aria-hidden="true">ファイル</span>
						<div class="transfer-file">
							<!-- 入力欄は見た目だけ隠し、Tab の移動先と読み上げには残す -->
							<label class="btn btn-secondary transfer-file-button">
								{file ? "ファイルを変更" : "ファイルを選択"}
								<input
									id="mylist-file"
									type="file"
									class="sr-only"
									aria-invalid={fileError ? "true" : undefined}
									aria-describedby={fileError ? "mylist-file-error" : undefined}
									accept=".xml,.gz,.csv,application/xml,text/xml,text/csv,application/gzip"
									disabled={importing}
									onchange={pickFile}
								>
							</label>
							{#if file}
								<span class="transfer-file-name">{file.name}</span>
							{/if}
						</div>
						{#if fileError}
							<p class="field-error-msg" id="mylist-file-error">{fileError}</p>
						{/if}
						<p class="field-hint">読み込んだ記録はアクティビティに出ません</p>
					</div>
					<fieldset class="field transfer-policy">
						<legend class="field-label">登録済みの作品</legend>
						<label class="transfer-radio">
							<input type="radio" name="overwrite" value={false} bind:group={overwrite}>
							今の記録を残す（新しい作品だけ追加）
						</label>
						<label class="transfer-radio">
							<input type="radio" name="overwrite" value={true} bind:group={overwrite}>
							読み込んだ記録で上書きする
						</label>
					</fieldset>
					<button type="submit" class="btn btn-primary" disabled={!file || importing}>
						{importing ? "読み込み中…" : "読み込む"}
					</button>
				</form>

				{#if errorMessage}
					<div class="flash-error" role="alert">{errorMessage}</div>
				{/if}

				{#if result}
					<div class="flash-success" role="status">
						{result.total.toLocaleString()}
						件のうち、{result.inserted.toLocaleString()}
						件を追加
						{#if result.updated > 0}
							、{result.updated.toLocaleString()}
							件を上書き
						{/if}
						{#if result.skipped > 0}
							、{result.skipped.toLocaleString()}
							件は登録済みのため残しました
						{/if}
						。
						<a href="/mylist">マイリストを見る</a>
					</div>
					{#if result.unmatched.length > 0}
						<details class="transfer-details">
							<summary>
								Anipolis に見つからなかった作品（{result.unmatched.length.toLocaleString()}
								件）
							</summary>
							<ul class="transfer-list">
								{#each result.unmatched as item (item.malId)}
									<li>
										<a
											href="https://myanimelist.net/anime/{item.malId}"
											target="_blank"
											rel="noopener noreferrer"
											>{item.title || `MAL ${item.malId}`}<span
												class="i-lucide-external-link"
												aria-hidden="true"
											></span><span class="sr-only">（新しいタブで開く）</span></a
										>
									</li>
								{/each}
							</ul>
						</details>
					{/if}
					{#if result.invalidCount > 0}
						<details class="transfer-details">
							<summary>読めなかった行（{result.invalidCount.toLocaleString()} 件）</summary>
							<ul class="transfer-list">
								{#each result.invalid as item, index (index)}
									<li>{item.line} — {item.reason}</li>
								{/each}
							</ul>
						</details>
					{/if}
				{/if}
			</section>

			<section class="transfer-section" aria-labelledby="export-heading">
				<h2 id="export-heading" class="transfer-heading">書き出す</h2>
				<div class="transfer-actions">
					<a class="btn btn-secondary" href="/api/mylist/export?format=mal" download
						>MyAnimeList 用に書き出す</a
					>
					<a class="btn btn-secondary" href="/api/mylist/export?format=csv" download>CSV で書き出す</a>
				</div>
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
	margin: 0 0 8px;
	font-size: 1rem;
	font-weight: 700;
}

.transfer-link {
	margin: 0 0 16px;
	font-size: 0.875rem;
}

.transfer-link a,
.transfer-list a {
	display: inline-flex;
	align-items: center;
	gap: 4px;
}

.transfer-link [class^="i-lucide"],
.transfer-list [class^="i-lucide"] {
	width: 13px;
	height: 13px;
	flex-shrink: 0;
}

.transfer-file {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px 12px;
}

.transfer-file-button {
	cursor: pointer;
}

.transfer-file-button:has(input:focus-visible) {
	outline: 2px solid var(--color-accent);
	outline-offset: 2px;
}

.transfer-file-name {
	min-width: 0;
	overflow-wrap: anywhere;
	font-size: 0.875rem;
}

.transfer-policy {
	border: none;
	margin: 0;
	padding: 0;
}

.transfer-radio {
	display: flex;
	align-items: center;
	gap: 8px;
	min-height: 36px;
	font-size: 0.875rem;
	cursor: pointer;
}

.transfer-details {
	margin-top: 12px;
	font-size: 0.875rem;
}

.transfer-details summary {
	cursor: pointer;
	min-height: 36px;
	display: flex;
	align-items: center;
}

.transfer-list {
	max-height: 240px;
	overflow-y: auto;
	margin: 8px 0 0;
	padding-left: 20px;
	line-height: 1.8;
}

.transfer-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}
</style>
