<script lang="ts">
import { tick } from "svelte";
import {
	AnilistImportError,
	fetchAnilistRows,
	isValidAnilistUsername,
	normalizeAnilistUsername,
} from "#lib/anilist-import.ts";
import SettingsBackLink from "#lib/components/SettingsBackLink.svelte";
import { invalidateAll } from "$app/navigation";

// マイリストの読み込み・書き出し（#358）。読み込む元を先に 1 つ選び、その入力だけを出す
// （ログイン画面と同じく、手段のボタンを並べ、選んだら他を隠して「ほかの方法で」で戻る）。
// AniList はユーザー名を入れると、公開している作品をブラウザから直接取ってきて読み込む

interface ImportResponse {
	inserted: number;
	updated: number;
	skipped: number;
	total: number;
	unmatched: { malId: number; title: string }[];
	invalid: { line: string; reason: string }[];
	invalidCount: number;
}

type ImportSource = "mal" | "anilist" | "csv";

const SOURCES: { id: ImportSource; label: string; icon: string }[] = [
	{ id: "mal", label: "MyAnimeList から読み込む", icon: "i-lucide-file-code" },
	{ id: "anilist", label: "AniList から読み込む", icon: "i-lucide-user-round" },
	{ id: "csv", label: "Anipolis の CSV から読み込む", icon: "i-lucide-file-spreadsheet" },
];

// /api/mylist/import と同じ上限。画面には書かず、超えたファイルを選んだときだけ伝える
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

let source = $state<ImportSource | null>(null);
let file = $state<File | null>(null);
let fileError = $state<string | null>(null);
let anilistName = $state("");
// ユーザー名が原因のエラー。送ったときの名前のままの間だけ出す
let anilistError = $state<{ name: string; message: string } | null>(null);
let anilistInput = $state<HTMLInputElement | null>(null);
let fileInput = $state<HTMLInputElement | null>(null);
let sourceList = $state<HTMLElement | null>(null);
let overwrite = $state(false);
let importing = $state<"fetching" | "saving" | null>(null);
let errorMessage = $state<string | null>(null);
let result = $state<ImportResponse | null>(null);

// URL や @ 付きで貼られても名前だけにする
const trimmedAnilistName = $derived(normalizeAnilistUsername(anilistName));
const anilistFieldError = $derived(
	anilistError && anilistError.name === trimmedAnilistName ? anilistError.message : null,
);
const canSubmit = $derived(
	!importing && source !== null && (source === "anilist" ? trimmedAnilistName !== "" : file !== null),
);

function resetForm() {
	file = null;
	fileError = null;
	anilistError = null;
	errorMessage = null;
	result = null;
}

/** 読み込む元を選んだら、その入力欄から始められるようにする（押した操作をきっかけに移す） */
async function chooseSource(next: ImportSource) {
	resetForm();
	source = next;
	await tick();
	(next === "anilist" ? anilistInput : fileInput)?.focus();
}

/** 「ほかの方法で読み込む」: 選ぶ画面に戻し、選んでいた元のボタンにフォーカスを戻す */
async function backToSources() {
	const previous = source;
	resetForm();
	source = null;
	await tick();
	sourceList?.querySelector<HTMLButtonElement>(`[data-source="${previous}"]`)?.focus();
}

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

async function sendImport(body: FormData) {
	importing = "saving";
	const response = await fetch("/api/mylist/import", { method: "POST", body });
	const payload = await response.json().catch(() => null);
	if (!response.ok) {
		errorMessage = payload?.message ?? "読み込みに失敗しました";
		return;
	}
	result = payload as ImportResponse;
	await invalidateAll();
}

async function importAnilist(): Promise<FormData | null> {
	const name = trimmedAnilistName;
	if (!isValidAnilistUsername(name)) {
		anilistError = { name, message: "AniList のユーザー名を確かめてください" };
		return null;
	}
	importing = "fetching";
	try {
		const rows = await fetchAnilistRows(name);
		if (rows.length === 0) {
			errorMessage = "AniList のリストに公開している作品がありませんでした";
			return null;
		}
		const body = new FormData();
		body.set("entries", JSON.stringify(rows));
		return body;
	} catch (cause) {
		if (cause instanceof AnilistImportError && cause.kind === "username") {
			anilistError = { name, message: cause.message };
		} else {
			errorMessage = cause instanceof Error ? cause.message : "AniList からリストを取得できませんでした";
		}
		return null;
	}
}

async function submit(event: SubmitEvent) {
	event.preventDefault();
	if (!canSubmit) return;
	errorMessage = null;
	anilistError = null;
	result = null;
	try {
		let body: FormData | null;
		if (source === "anilist") {
			body = await importAnilist();
		} else if (file) {
			body = new FormData();
			body.set("file", file);
		} else {
			body = null;
		}
		if (!body) return;
		body.set("overwrite", String(overwrite));
		await sendImport(body);
	} catch {
		errorMessage = "通信に失敗しました。もう一度お試しください";
	} finally {
		importing = null;
		// 取得中は入力欄を押せなくしているので、戻してから直すべき欄へ移る
		if (anilistError) {
			await tick();
			anilistInput?.focus();
		}
	}
}
</script>

<svelte:head><title>マイリストの読み込み・書き出し - Anipolis</title></svelte:head>

{#snippet fileField(label: string, accept: string)}
	<div class="field">
		<span class="field-label" aria-hidden="true">{label}</span>
		<div class="transfer-file">
			<!-- 入力欄は見た目だけ隠し、Tab の移動先と読み上げには残す -->
			<label class="btn btn-secondary transfer-file-button">
				{file ? "ファイルを変更" : "ファイルを選択"}
				<input
					id="mylist-file"
					type="file"
					class="sr-only"
					aria-label={label}
					aria-invalid={fileError ? "true" : undefined}
					aria-describedby={fileError ? "mylist-file-error" : undefined}
					{accept}
					disabled={importing !== null}
					onchange={pickFile}
					bind:this={fileInput}
				>
			</label>
			{#if file}
				<span class="transfer-file-name">{file.name}</span>
			{/if}
		</div>
		{#if fileError}
			<p class="field-error-msg" id="mylist-file-error">{fileError}</p>
		{/if}
	</div>
{/snippet}

<div class="page-container" style="justify-content: center;">
	<main style="flex: 0 1 640px; min-width: 0;">
		<div class="settings-card">
			<SettingsBackLink />
			<h1 class="settings-title">マイリストの読み込み・書き出し</h1>

			<section class="transfer-section" aria-labelledby="import-heading">
				<h2 id="import-heading" class="transfer-heading">読み込む</h2>

				{#if source === null}
					<div class="transfer-sources" bind:this={sourceList}>
						{#each SOURCES as option (option.id)}
							<button
								type="button"
								class="btn btn-secondary transfer-source"
								data-source={option.id}
								onclick={() => chooseSource(option.id)}
							>
								<span class="transfer-source-icon {option.icon}" aria-hidden="true"></span>
								{option.label}
							</button>
						{/each}
					</div>
				{:else}
					<!-- 選んだ元の入力だけを出すので、戻る手段を置く -->
					<button
						type="button"
						class="btn btn-ghost transfer-back"
						disabled={importing !== null}
						onclick={backToSources}
					>
						<span class="i-lucide-arrow-left" aria-hidden="true"></span>
						ほかの方法で読み込む
					</button>

					<form class="auth-form" onsubmit={submit}>
						{#if source === "mal"}
							<!-- MyAnimeList から移ってくる人が、ファイルの入手先で行き止まりにならないように -->
							<p class="transfer-link">
								<a
									href="https://myanimelist.net/panel.php?go=export"
									target="_blank"
									rel="noopener noreferrer"
									>MyAnimeList でエクスポートする<span
										class="i-lucide-external-link"
										aria-hidden="true"
									></span><span class="sr-only">（新しいタブで開く）</span></a
								>
							</p>
							{@render fileField(
								"エクスポートしたファイル",
								".xml,.gz,application/xml,text/xml,application/gzip",
							)}
						{:else if source === "csv"}
							{@render fileField("Anipolis で書き出した CSV", ".csv,text/csv")}
						{:else}
							<div class="field">
								<label class="field-label" for="anilist-name">AniList のユーザー名</label>
								<input
									id="anilist-name"
									type="text"
									class="field-input"
									class:field-error={anilistFieldError !== null}
									autocomplete="off"
									autocapitalize="off"
									spellcheck="false"
									aria-invalid={anilistFieldError ? "true" : undefined}
									aria-describedby={anilistFieldError
										? "anilist-name-error anilist-name-hint"
										: "anilist-name-hint"}
									disabled={importing !== null}
									bind:value={anilistName}
									bind:this={anilistInput}
								>
								{#if anilistFieldError}
									<p class="field-error-msg" id="anilist-name-error">{anilistFieldError}</p>
								{/if}
								<p class="field-hint" id="anilist-name-hint">
									AniList で公開している作品だけを読み込みます
								</p>
							</div>
						{/if}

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
							{#if overwrite}
								<p class="field-hint transfer-warning">
									登録済みの作品のステータス・スコア・話数・日付が、読み込んだ内容に置き換わります
								</p>
							{/if}
						</fieldset>
						<button type="submit" class="btn btn-primary" disabled={!canSubmit}>
							{importing === "fetching" ? "AniList から取得中…" : importing ? "読み込み中…" : "読み込む"}
						</button>
						<p class="field-hint transfer-note">読み込んだ記録はアクティビティに出ません</p>
					</form>

					{#if errorMessage}
						<div class="flash-error transfer-flash" role="alert">{errorMessage}</div>
					{/if}

					{#if result}
						<div class="flash-success transfer-flash" role="status">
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
				{/if}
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

/* 読み込む元のボタン（ログイン画面の手段のボタンと同じ並び） */
.transfer-sources {
	display: flex;
	flex-direction: column;
	gap: 10px;
}

.transfer-source {
	position: relative;
	width: 100%;
	justify-content: center;
}

/* アイコンはボタンの左端に固定して縦一列にそろえ、文字だけを中央に置く */
.transfer-source-icon {
	position: absolute;
	top: 50%;
	left: 16px;
	width: 18px;
	height: 18px;
	transform: translateY(-50%);
}

.transfer-back {
	margin: -4px 0 12px -12px;
	color: var(--color-text-muted);
	font-size: 0.85rem;
}

.transfer-back [class^="i-lucide"] {
	width: 16px;
	height: 16px;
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
	margin: 0 0 16px;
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

.transfer-warning {
	margin: 4px 0 0;
}

.transfer-note {
	margin: 8px 0 0;
}

.transfer-flash {
	margin-top: 16px;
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
