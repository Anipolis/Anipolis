<script lang="ts">
import { tick, untrack } from "svelte";
import {
	AnilistImportError,
	type AnilistTransferRow,
	fetchAnilistRows,
	isValidAnilistUsername,
	normalizeAnilistUsername,
} from "#lib/anilist-import.ts";
import SettingsBackLink from "#lib/components/SettingsBackLink.svelte";
import { invalidateAll } from "$app/navigation";
import type { PageProps } from "./$types";

// マイリストを読み込む元（MyAnimeList・AniList・Anipolis の CSV）ごとのページ（#358）。
// 入力したら、すぐには書き込まず「内容を確かめる」で件数を見せ、登録済みの作品があるときだけ
// 残すか上書きするかを件数付きで選んでもらってから読み込む。
// AniList はユーザー名を入れると、公開している作品をブラウザから直接取ってきて読み込む

interface UnmatchedItem {
	malId: number;
	title: string;
}

interface InvalidItem {
	line: string;
	reason: string;
}

interface PreviewResponse {
	total: number;
	newCount: number;
	existingCount: number;
	unmatched: UnmatchedItem[];
	invalid: InvalidItem[];
	invalidCount: number;
}

interface ImportResponse {
	inserted: number;
	updated: number;
	skipped: number;
	total: number;
	unmatched: UnmatchedItem[];
	invalid: InvalidItem[];
	invalidCount: number;
}

let { data }: PageProps = $props();
const source = $derived(data.source.id);

// /api/mylist/import と同じ上限。画面には書かず、超えたファイルを選んだときだけ伝える
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

let file = $state<File | null>(null);
let fileError = $state<string | null>(null);
let anilistName = $state("");
// ユーザー名が原因のエラー。送ったときの名前のままの間だけ出す
let anilistError = $state<{ name: string; message: string } | null>(null);
let anilistInput = $state<HTMLInputElement | null>(null);
let previewHeading = $state<HTMLElement | null>(null);
let overwrite = $state(false);
let busy = $state<"fetching" | "checking" | "saving" | null>(null);
let errorMessage = $state<string | null>(null);
let preview = $state<PreviewResponse | null>(null);
// 確かめたときの AniList の名前と、取ってきた行（読み込むときに AniList へ取りに行き直さない）
let previewName = $state<string | null>(null);
let anilistRows = $state<AnilistTransferRow[] | null>(null);
let result = $state<ImportResponse | null>(null);

// URL や @ 付きで貼られても名前だけにする
const trimmedAnilistName = $derived(normalizeAnilistUsername(anilistName));
const anilistFieldError = $derived(
	anilistError && anilistError.name === trimmedAnilistName ? anilistError.message : null,
);
const hasInput = $derived(source === "anilist" ? trimmedAnilistName !== "" : file !== null);
// 確かめた後に入力を変えたら、確かめ直してもらう
const previewCurrent = $derived(
	preview !== null && (source !== "anilist" || previewName === trimmedAnilistName) ? preview : null,
);
const overwriteCount = $derived(previewCurrent && overwrite ? previewCurrent.existingCount : 0);
const confirmLabel = $derived.by(() => {
	const added = previewCurrent?.newCount ?? 0;
	if (added > 0 && overwriteCount > 0) {
		return `${added.toLocaleString()} 件を追加し、${overwriteCount.toLocaleString()} 件を上書きする`;
	}
	if (overwriteCount > 0) return `${overwriteCount.toLocaleString()} 件を上書きする`;
	if (added > 0) return `${added.toLocaleString()} 件を追加する`;
	return "読み込む作品はありません";
});
const canConfirm = $derived(busy === null && ((previewCurrent?.newCount ?? 0) > 0 || overwriteCount > 0));

function clearPreview() {
	preview = null;
	previewName = null;
	anilistRows = null;
	overwrite = false;
}

function resetForm() {
	file = null;
	fileError = null;
	anilistError = null;
	errorMessage = null;
	result = null;
	clearPreview();
}

// 別の読み込む元のページへ移ったら（同じ部品が使い回される）、入力と結果を空にする。
// 読み込み後の invalidateAll でも data は新しくなるので、元が実際に変わったときだけにする
// （data だけを見ると、読み込んだ結果をすぐ消してしまう）
let shownSourceId = untrack(() => data.source.id);
$effect.pre(() => {
	const id = data.source.id;
	if (id === shownSourceId) return;
	shownSourceId = id;
	untrack(resetForm);
});

function pickFile(event: Event & { currentTarget: HTMLInputElement }) {
	const picked = event.currentTarget.files?.[0] ?? null;
	result = null;
	errorMessage = null;
	clearPreview();
	if (picked && picked.size > MAX_UPLOAD_BYTES) {
		file = null;
		fileError = "ファイルが大きすぎます（5MB まで）";
		event.currentTarget.value = "";
		return;
	}
	file = picked;
	fileError = null;
}

async function postImport(body: FormData): Promise<unknown> {
	const response = await fetch("/api/mylist/import", { method: "POST", body });
	const payload = await response.json().catch(() => null);
	if (!response.ok) {
		errorMessage = payload?.message ?? "読み込みに失敗しました";
		return null;
	}
	return payload;
}

/** AniList から公開しているリストを取る。名前が原因の失敗は欄の下に出す */
async function loadAnilistRows(): Promise<AnilistTransferRow[] | null> {
	const name = trimmedAnilistName;
	if (!isValidAnilistUsername(name)) {
		anilistError = { name, message: "AniList のユーザー名を確かめてください" };
		return null;
	}
	busy = "fetching";
	try {
		const rows = await fetchAnilistRows(name);
		if (rows.length === 0) {
			errorMessage = "AniList のリストに公開している作品がありませんでした";
			return null;
		}
		return rows;
	} catch (cause) {
		if (cause instanceof AnilistImportError && cause.kind === "username") {
			anilistError = { name, message: cause.message };
		} else {
			errorMessage = cause instanceof Error ? cause.message : "AniList からリストを取得できませんでした";
		}
		return null;
	}
}

function bodyFor(rows: AnilistTransferRow[] | null): FormData | null {
	const body = new FormData();
	if (source === "anilist") {
		if (!rows) return null;
		body.set("entries", JSON.stringify(rows));
	} else {
		if (!file) return null;
		body.set("file", file);
	}
	return body;
}

/** 書き込まずに件数を数えてもらう */
async function check() {
	clearPreview();
	const name = trimmedAnilistName;
	const rows = source === "anilist" ? await loadAnilistRows() : null;
	const body = bodyFor(rows);
	if (!body) return;
	body.set("preview", "true");
	busy = "checking";
	const payload = (await postImport(body)) as PreviewResponse | null;
	if (!payload) return;
	preview = payload;
	previewName = source === "anilist" ? name : null;
	anilistRows = rows;
	busy = null;
	await tick();
	previewHeading?.focus();
}

/** 確かめた内容で読み込む */
async function confirmImport() {
	const body = bodyFor(anilistRows);
	if (!body) return;
	body.set("overwrite", String(overwrite));
	busy = "saving";
	const payload = (await postImport(body)) as ImportResponse | null;
	if (!payload) return;
	result = payload;
	clearPreview();
	await invalidateAll();
}

async function submit(event: SubmitEvent) {
	event.preventDefault();
	if (busy !== null) return;
	errorMessage = null;
	anilistError = null;
	result = null;
	try {
		if (previewCurrent) {
			if (canConfirm) await confirmImport();
		} else if (hasInput) {
			await check();
		}
	} catch {
		errorMessage = "通信に失敗しました。もう一度お試しください";
	} finally {
		busy = null;
		// 取得中は入力欄を押せなくしているので、戻してから直すべき欄へ移る
		if (anilistError) {
			await tick();
			anilistInput?.focus();
		}
	}
}
</script>

<svelte:head><title>{data.source.title} - Anipolis</title></svelte:head>

{#snippet fileField(label: string, accept: string)}
	<div class="field">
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
					disabled={busy !== null}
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
	</div>
{/snippet}

{#snippet unmatchedList(items: UnmatchedItem[])}
	<details class="transfer-details">
		<summary>Anipolis に見つからなかった作品（{items.length.toLocaleString()} 件）</summary>
		<ul class="transfer-list">
			{#each items as item (item.malId)}
				<li>
					<a href="https://myanimelist.net/anime/{item.malId}" target="_blank" rel="noopener noreferrer"
						>{item.title || `MAL ${item.malId}`}<span
							class="i-lucide-external-link"
							aria-hidden="true"
						></span><span class="sr-only">（新しいタブで開く）</span></a
					>
				</li>
			{/each}
		</ul>
	</details>
{/snippet}

{#snippet invalidList(items: InvalidItem[], count: number)}
	<details class="transfer-details">
		<summary>読めなかった行（{count.toLocaleString()} 件）</summary>
		<ul class="transfer-list">
			{#each items as item, index (index)}
				<li>{item.line} — {item.reason}</li>
			{/each}
		</ul>
	</details>
{/snippet}

<div class="page-container" style="justify-content: center;">
	<main style="flex: 0 1 640px; min-width: 0;">
		<div class="settings-card">
			<SettingsBackLink href="/settings/mylist-data" label="マイリストの読み込み・書き出し" />
			<h1 class="settings-title">{data.source.title}</h1>

			<form class="auth-form" onsubmit={submit}>
				{#if source === "mal"}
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
							disabled={busy !== null}
							bind:value={anilistName}
							bind:this={anilistInput}
						>
						{#if anilistFieldError}
							<p class="field-error-msg" id="anilist-name-error">{anilistFieldError}</p>
						{/if}
						<p class="field-hint" id="anilist-name-hint">AniList で公開している作品だけを読み込みます</p>
					</div>
				{/if}

				{#if previewCurrent}
					<div class="transfer-preview">
						<p class="transfer-preview-title" tabindex="-1" bind:this={previewHeading}>
							{previewCurrent.total.toLocaleString()}
							件の作品が見つかりました
						</p>
						<dl class="transfer-counts">
							<div>
								<dt>新しく追加</dt>
								<dd>{previewCurrent.newCount.toLocaleString()} 件</dd>
							</div>
							<div>
								<dt>登録済み</dt>
								<dd>{previewCurrent.existingCount.toLocaleString()} 件</dd>
							</div>
						</dl>
						{#if previewCurrent.unmatched.length > 0}
							{@render unmatchedList(previewCurrent.unmatched)}
						{/if}
						{#if previewCurrent.invalidCount > 0}
							{@render invalidList(previewCurrent.invalid, previewCurrent.invalidCount)}
						{/if}

						{#if previewCurrent.existingCount > 0}
							<fieldset class="field transfer-policy">
								<legend class="field-label">
									登録済みの {previewCurrent.existingCount.toLocaleString()} 件
								</legend>
								<label class="transfer-radio">
									<input type="radio" name="overwrite" value={false} bind:group={overwrite}>
									今の記録を残す
								</label>
								<label class="transfer-radio">
									<input type="radio" name="overwrite" value={true} bind:group={overwrite}>
									読み込んだ内容で上書きする
								</label>
								{#if overwrite}
									<p class="field-hint transfer-warning">
										ステータス・スコア・話数・日付が、読み込んだ内容に置き換わります
									</p>
								{/if}
							</fieldset>
						{/if}

						<!-- 押せない間は灰色、押せるようになったら青（ガイドラインの「保存する」と同じ） -->
						<button
							type="submit"
							class="btn {canConfirm || busy === "saving" ? "btn-primary" : "btn-secondary"}"
							disabled={!canConfirm}
						>
							{busy === "saving" ? "読み込み中…" : confirmLabel}
						</button>
						<p class="field-hint transfer-note">読み込んだ記録はアクティビティに出ません</p>
					</div>
				{:else}
					<button
						type="submit"
						class="btn {hasInput ? "btn-primary" : "btn-secondary"}"
						disabled={!hasInput || busy !== null}
					>
						{busy === "fetching"
							? "AniList から取得中…"
							: busy === "checking"
								? "確かめています…"
								: "内容を確かめる"}
					</button>
					{#if source === "mal"}
						<!-- まだファイルが無い人が行き止まりにならないように、入手先をボタンの下に控えめに示す -->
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
					{/if}
				{/if}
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
					{@render unmatchedList(result.unmatched)}
				{/if}
				{#if result.invalidCount > 0}
					{@render invalidList(result.invalid, result.invalidCount)}
				{/if}
			{/if}
		</div>
	</main>
</div>

<style>
.transfer-link {
	margin: 12px 0 0;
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

/* 確かめた結果。入力欄との境目に線を引き、件数を並べる */
.transfer-preview {
	padding-top: 16px;
	border-top: 1px solid var(--color-border);
}

.transfer-preview-title {
	margin: 0 0 8px;
	font-size: 0.95rem;
	font-weight: 700;
}

.transfer-preview-title:focus {
	outline: none;
}

.transfer-counts {
	display: flex;
	flex-wrap: wrap;
	gap: 4px 24px;
	margin: 0;
	font-size: 0.875rem;
}

.transfer-counts > div {
	display: flex;
	gap: 8px;
}

.transfer-counts dt {
	color: var(--color-text-muted);
}

.transfer-counts dd {
	margin: 0;
	font-weight: 600;
	font-variant-numeric: tabular-nums;
}

.transfer-policy {
	border: none;
	margin: 16px 0;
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

.transfer-preview > .btn {
	margin-top: 16px;
}

.transfer-policy + .btn {
	margin-top: 0;
}

.transfer-note {
	margin: 8px 0 0;
}

.transfer-flash {
	margin-top: 16px;
}

.transfer-details {
	margin-top: 8px;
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
</style>
