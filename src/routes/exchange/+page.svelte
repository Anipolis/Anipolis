<script lang="ts">
import { onDestroy } from "svelte";
import { animePickMeta } from "#lib/anime-picker.ts";
import AnimeExchangeResult from "#lib/components/AnimeExchangeResult.svelte";
import AnimeRow from "#lib/components/AnimeRow.svelte";
import AnimeSearchSheet from "#lib/components/AnimeSearchSheet.svelte";
import InfoTip from "#lib/components/InfoTip.svelte";
import MyListModal from "#lib/components/MyListModal.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import WaitingStatus from "#lib/components/WaitingStatus.svelte";
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import { enhance } from "#lib/enhance.ts";
import { waitingExchangeBecameMatched } from "#lib/exchange-match.ts";
import { EXCHANGE_SUBJECTIVE_TAG_OPTIONS, MAX_EXCHANGE_SUBJECTIVE_TAGS } from "#lib/exchange-tags.ts";
import type { UserAnimeEntry } from "#lib/types.ts";
import type { SubmitFunction } from "$app/forms";
import type { PageProps } from "./$types";

interface AnimeResult {
	id: string;
	title: string;
	title_en: string | null;
	cover_url: string | null;
	type?: string | null;
	aired_from?: string | null;
}

type MyListModalAnime = {
	id: string;
	title: string;
	episode_count?: string | null;
	user_entry?: UserAnimeEntry | null;
};

let { data, form }: PageProps = $props();

let animeQuery = $state("");
let animeResults = $state<AnimeResult[]>([]);
let exchangeComment = $state("");
let selectedSubjectiveTags = $state<string[]>([]);
let selectedAnime = $state<AnimeResult | null>(null);
// スマホの全画面の作品選び（入力欄の下に重ねる形は、キーボードが出ると候補が2件しか見えない）
let animeSheetOpen = $state(false);
let animeSearching = $state(false);
let searchDebounce = $state<ReturnType<typeof setTimeout> | null>(null);
let searchController = $state<AbortController | null>(null);
let exchangeSubmitting = $state(false);
let exchangeFeedback = $state("");
let exchangeError = $state("");
let exchangeTagMessage = $state("");
let cancelSubmitting = $state(false);
let cancelFeedback = $state("");
let cancelError = $state("");
let myListModalAnime = $state<MyListModalAnime | null>(null);
let enhancedActionHandled = $state(false);
let feedbackClearTimer: ReturnType<typeof setTimeout> | null = null;
let pendingMatchedExchange = $state(false);
let activeMatchedExchangeId = $state<string | null>(null);
let lastWaitingExchangeId = $state<string | null>(null);
let trackedInitialWaitingExchange = $state(false);

const activeMatchedExchange = $derived(
	data.latestMatchedExchange?.received_anime && data.latestMatchedExchange.id === activeMatchedExchangeId
		? data.latestMatchedExchange
		: null,
);
const tradeStatus = $derived(activeMatchedExchange ? "MATCHED" : data.waitingExchange ? "WAITING" : "IDLE");
const canExchange = $derived(tradeStatus === "IDLE" && Boolean(selectedAnime) && !exchangeSubmitting);
const commentRemaining = $derived(120 - exchangeComment.length);
const selectedSubjectiveTagCount = $derived(selectedSubjectiveTags.length);
const latestCompletedOfferedAnimeId = $derived(
	data.exchanges.find((entry) => entry.status === "matched")?.offered_anime.id ?? null,
);
const showRepeatAnimeWarning = $derived(Boolean(selectedAnime && latestCompletedOfferedAnimeId === selectedAnime.id));

function clearFeedbackTimer() {
	if (feedbackClearTimer) {
		clearTimeout(feedbackClearTimer);
		feedbackClearTimer = null;
	}
}

function clearActionFeedback() {
	clearFeedbackTimer();
	exchangeFeedback = "";
	cancelFeedback = "";
}

function showTransientActionFeedback(type: "exchange" | "cancel", message: string) {
	clearActionFeedback();
	if (type === "exchange") {
		exchangeFeedback = message;
	} else {
		cancelFeedback = message;
	}

	feedbackClearTimer = setTimeout(() => {
		if (type === "exchange" && exchangeFeedback === message) {
			exchangeFeedback = "";
		}
		if (type === "cancel" && cancelFeedback === message) {
			cancelFeedback = "";
		}
		feedbackClearTimer = null;
	}, 4000);
}

function clearAnimeSearch() {
	if (searchDebounce) {
		clearTimeout(searchDebounce);
		searchDebounce = null;
	}
	searchController?.abort();
	searchController = null;
}

onDestroy(() => {
	clearFeedbackTimer();
	clearAnimeSearch();
});

$effect(() => {
	if (pendingMatchedExchange && data.latestMatchedExchange?.received_anime) {
		activeMatchedExchangeId = data.latestMatchedExchange.id;
		pendingMatchedExchange = false;
	}
});

$effect(() => {
	const currentWaitingExchangeId = data.waitingExchange?.id ?? null;
	if (!trackedInitialWaitingExchange) {
		lastWaitingExchangeId = currentWaitingExchangeId;
		trackedInitialWaitingExchange = true;
		return;
	}
	// 待機が消えた理由が取り消しのときは、成立の表示にしない（前回の結果が「マッチング成立」と出ていた）
	if (
		data.latestMatchedExchange &&
		waitingExchangeBecameMatched(lastWaitingExchangeId, currentWaitingExchangeId, data.latestMatchedExchange)
	) {
		activeMatchedExchangeId = data.latestMatchedExchange.id;
	}
	lastWaitingExchangeId = currentWaitingExchangeId;
});

function handleAnimeQueryInput() {
	selectedAnime = null;
	clearActionFeedback();
	exchangeError = "";
	exchangeTagMessage = "";
	clearAnimeSearch();
	const q = animeQuery.trim();
	if (!q) {
		animeSearching = false;
		animeResults = [];
		return;
	}
	searchDebounce = setTimeout(async () => {
		const controller = new AbortController();
		searchController = controller;
		animeSearching = true;
		try {
			const res = await fetch(`/api/anime/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
			const results = res.ok ? await res.json() : [];
			if (searchController === controller && animeQuery.trim() === q) {
				animeResults = results;
			}
		} catch (error) {
			if (!(error instanceof DOMException && error.name === "AbortError") && searchController === controller) {
				animeResults = [];
			}
		} finally {
			if (searchController === controller) {
				animeSearching = false;
				searchController = null;
			}
		}
	}, 250);
}

function selectAnime(anime: AnimeResult) {
	clearAnimeSearch();
	selectedAnime = anime;
	animeQuery = anime.title;
	animeResults = [];
	clearActionFeedback();
	exchangeError = "";
	exchangeTagMessage = "";
}

function clearAnime() {
	clearAnimeSearch();
	selectedAnime = null;
	animeQuery = "";
	animeSearching = false;
	animeResults = [];
}

function isSubjectiveTagSelected(tag: string) {
	return selectedSubjectiveTags.includes(tag);
}

function toggleSubjectiveTag(tag: string) {
	exchangeTagMessage = "";
	if (isSubjectiveTagSelected(tag)) {
		selectedSubjectiveTags = selectedSubjectiveTags.filter((selectedTag) => selectedTag !== tag);
		return;
	}

	if (selectedSubjectiveTagCount >= MAX_EXCHANGE_SUBJECTIVE_TAGS) {
		exchangeTagMessage = "タグは3個まで選択できます";
		return;
	}

	selectedSubjectiveTags = [...selectedSubjectiveTags, tag];
}

function openMyListModal(anime: MyListModalAnime) {
	myListModalAnime = anime;
}

function closeMyListModal() {
	myListModalAnime = null;
}

const handleExchangeSubmit: SubmitFunction = () => {
	enhancedActionHandled = true;
	exchangeSubmitting = true;
	clearActionFeedback();
	exchangeError = "";
	exchangeTagMessage = "";
	cancelError = "";
	pendingMatchedExchange = false;

	return async ({ result, update }) => {
		exchangeSubmitting = false;

		if (result.type === "failure") {
			exchangeError = (result.data as { exchangeMessage?: string })?.exchangeMessage ?? "トレードに失敗しました";
			return;
		}

		if (result.type === "error") {
			exchangeError = "トレードに失敗しました";
			return;
		}
		if (result.type !== "success") return;

		const payload = result.data as {
			exchangeMatched?: boolean;
			receivedAnime?: { id?: string; title?: string; cover_url?: string | null } | null;
		};
		const exchangeMatched = !!payload?.exchangeMatched;

		if (payload?.exchangeMatched) {
			void exchangeMatched;
		} else {
			showTransientActionFeedback("exchange", "おすすめを預かりました");
		}

		clearAnime();
		exchangeComment = "";
		selectedSubjectiveTags = [];
		await update();
		if (exchangeMatched) pendingMatchedExchange = true;
	};
};

function handleStartAnotherTrade() {
	activeMatchedExchangeId = null;
	pendingMatchedExchange = false;
	clearActionFeedback();
}

const handleCancelExchangeSubmit: SubmitFunction = () => {
	enhancedActionHandled = true;
	cancelSubmitting = true;
	clearActionFeedback();
	exchangeError = "";
	exchangeTagMessage = "";
	cancelError = "";

	return async ({ result, update }) => {
		cancelSubmitting = false;

		if (result.type === "failure") {
			cancelError =
				(result.data as { cancelMessage?: string })?.cancelMessage ?? "マッチングのキャンセルに失敗しました";
			await update();
			return;
		}

		if (result.type !== "success") {
			cancelError = "マッチングのキャンセルに失敗しました";
			await update();
			return;
		}

		showTransientActionFeedback("cancel", "マッチングをキャンセルしました");
		clearAnime();
		exchangeComment = "";
		selectedSubjectiveTags = [];
		await update();
	};
};
</script>

<svelte:head> <title>アニメトレード - Anipolis</title> </svelte:head>

<div class="page-container">
	<div class="feed-column exchange-page">
		<div class="exchange-container">
			<header class="exchange-header">
				<div>
					<h1>アニメトレード</h1>
				</div>
				<!-- 見出しの横の操作は、ほかの画面（コレクションなど）と同じ灰色の枠のボタンにする。青は「トレードする」だけ -->
				<a href="/exchange/history" class="btn btn-secondary">トレード履歴</a>
			</header>

			<section class="exchange-panel" class:exchange-panel--status={tradeStatus !== "IDLE"}>
				<div class="exchange-copy">
					<h2 class="with-info-tip">
						1作品を渡して、1作品を受け取る
						<InfoTip label="アニメトレード">
							<p>作品を1つ送ると、ほかの人が送った作品が1つ届きます。</p>
							<p>相手がまだいないときは、誰かが送るまで待ちます（待っている間は取り消せます）。</p>
							<p>相手の名前は出ません。コメントと主観タグは、受け取った人に表示されます。</p>
							<p>受け取った作品は、自動ではマイリストに入りません。</p>
						</InfoTip>
					</h2>
				</div>

				{#if exchangeError || (!enhancedActionHandled && form?.exchangeMessage)}
					<p class="form-error" role="alert">{exchangeError || form?.exchangeMessage}</p>
				{/if}
				{#if exchangeFeedback || (!enhancedActionHandled && form?.exchangeSuccess)}
					<p class="form-success" aria-live="polite">{exchangeFeedback || "おすすめを預かりました"}</p>
				{/if}
				{#if cancelError || (!enhancedActionHandled && form?.cancelMessage)}
					<p class="form-error" role="alert">{cancelError || form?.cancelMessage}</p>
				{/if}
				{#if cancelFeedback || (!enhancedActionHandled && form?.cancelSuccess)}
					<p class="form-success" aria-live="polite">{cancelFeedback || "マッチングをキャンセルしました"}</p>
				{/if}
				{#if data.waitingExchange}
					<div class="waiting-strip">
						<span class="waiting-dot"></span>
						<span>「{data.waitingExchange.offered_anime.title}」は次の交換相手を待機中です</span>
					</div>
				{/if}

				{#if tradeStatus === "IDLE"}
					<form
						method="POST"
						action="?/exchangeAnime"
						use:enhance={handleExchangeSubmit}
						class="exchange-form"
					>
						<div class="anime-picker">
							<!-- 主観タグと同じ見た目の見出しを付ける（プレースホルダーは入力を始めると消え、ラベルの代わりにならない） -->
							<label class="exchange-field-label" for="anime-query">渡す作品</label>
							<input
								id="anime-query"
								class="exchange-input"
								type="search"
								placeholder="タイトルで検索"
								bind:value={animeQuery}
								oninput={handleAnimeQueryInput}
							>
							<!-- スマホでは入力欄の代わりにこのボタンを出し、全画面の作品選びを開く -->
							<button
								type="button"
								class="exchange-input exchange-anime-trigger"
								class:exchange-anime-trigger--empty={!selectedAnime}
								aria-label="渡す作品を選ぶ"
								aria-haspopup="dialog"
								onclick={() => (animeSheetOpen = true)}
							>
								{selectedAnime ? selectedAnime.title : "タイトルで検索"}
							</button>
							{#if animeResults.length > 0}
								<div class="anime-results">
									{#each animeResults as anime (anime.id)}
										<AnimeRow
											coverUrl={anime.cover_url}
											title={anime.title}
											meta={animePickMeta(anime)}
											onclick={() => selectAnime(anime)}
										/>
									{/each}
								</div>
							{:else if animeSearching}
								<p class="search-hint">検索中…</p>
							{/if}
							{#if selectedAnime}
								<div class="selected-anime">
									{#if selectedAnime.cover_url}
										<img
											src={coverThumbSrc(selectedAnime.cover_url)}
											{@attach coverThumbFallback(selectedAnime.cover_url)}
											alt={selectedAnime.title}
										>
									{/if}
									<span>{selectedAnime.title}</span>
									<button type="button" onclick={clearAnime} aria-label="選択を解除">×</button>
								</div>
								<input type="hidden" name="anime_id" value={selectedAnime.id}>
							{/if}
							{#if showRepeatAnimeWarning}
								<p class="exchange-repeat-warning" role="status">
									<span class="i-lucide-megaphone" aria-hidden="true"></span>
									前回のトレードで贈った作品と同じです。別のアニメを贈ってみませんか？
								</p>
							{/if}
						</div>

						<div class="exchange-comment-field">
							<label class="exchange-field-label" for="exchange-comment">一言メッセージ（任意）</label>
							<textarea
								id="exchange-comment"
								name="comment"
								class="exchange-comment-input"
								rows="2"
								maxlength="120"
								bind:value={exchangeComment}
							></textarea>
							<small class:comment-over={commentRemaining < 0}>{commentRemaining}</small>
						</div>

						<div class="exchange-tag-field">
							<div class="exchange-tag-header">
								<span>主観タグ</span>
								<small>{selectedSubjectiveTagCount}/{MAX_EXCHANGE_SUBJECTIVE_TAGS}</small>
							</div>
							<div class="exchange-tag-options">
								{#each EXCHANGE_SUBJECTIVE_TAG_OPTIONS as tag}
									{@const selected = isSubjectiveTagSelected(tag)}
									<button
										type="button"
										class="exchange-tag-chip"
										class:exchange-tag-chip--selected={selected}
										class:exchange-tag-chip--locked={!selected &&
											selectedSubjectiveTagCount >= MAX_EXCHANGE_SUBJECTIVE_TAGS}
										aria-pressed={selected}
										aria-disabled={!selected &&
											selectedSubjectiveTagCount >= MAX_EXCHANGE_SUBJECTIVE_TAGS}
										onclick={() => toggleSubjectiveTag(tag)}
									>
										{tag}
									</button>
								{/each}
							</div>
							{#if exchangeTagMessage}
								<small class="exchange-tag-message">{exchangeTagMessage}</small>
							{/if}
							{#each selectedSubjectiveTags as tag}
								<input type="hidden" name="subjective_tags" value={tag}>
							{/each}
						</div>

						<button type="submit" class="btn btn-primary exchange-submit" disabled={!canExchange}>
							{exchangeSubmitting ? "トレード中…" : "トレードする"}
						</button>
					</form>
				{:else if activeMatchedExchange?.received_anime}
					{@const matchedExchange = activeMatchedExchange}
					{@const matchedReceivedAnime = activeMatchedExchange.received_anime}
					<WaitingStatus
						mode="matched"
						offeredAnime={matchedExchange.offered_anime}
						comment={matchedExchange.comment}
						subjectiveTags={matchedExchange.subjective_tags}
						receivedAnime={matchedReceivedAnime}
						receivedComment={matchedExchange.received_comment}
						receivedSubjectiveTags={matchedExchange.received_subjective_tags}
					>
						{#snippet receivedCardActions()}
							<div class="received-card-action">
								<button
									type="button"
									class="btn-action"
									onclick={() => openMyListModal(matchedReceivedAnime)}
								>
									マイリストに追加
								</button>
							</div>
						{/snippet}
						{#snippet actions()}
							<div class="exchange-matched-actions">
								<button
									type="button"
									class="btn-action btn-action--ghost"
									onclick={handleStartAnotherTrade}
								>
									もう一度トレードする
								</button>
								<a href="/?share_exchange={matchedExchange.id}#compose" class="btn-action">
									結果をシェアする
								</a>
							</div>
						{/snippet}
					</WaitingStatus>
				{:else if data.waitingExchange}
					<WaitingStatus
						offeredAnime={data.waitingExchange.offered_anime}
						comment={data.waitingExchange.comment}
						subjectiveTags={data.waitingExchange.subjective_tags}
					>
						{#snippet actions()}
							<form
								class="exchange-waiting-actions"
								method="POST"
								action="?/cancelExchange"
								use:enhance={handleCancelExchangeSubmit}
							>
								<button
									type="submit"
									class="btn-action btn-action--danger-ghost"
									disabled={cancelSubmitting}
								>
									<span class="i-lucide-x" aria-hidden="true"></span>
									{cancelSubmitting ? "キャンセル中…" : "マッチングをやめる"}
								</button>
							</form>
						{/snippet}
					</WaitingStatus>
				{/if}
			</section>

			{#if data.latestMatchedExchange && !activeMatchedExchange}
				{@const latestMatchedExchange = data.latestMatchedExchange}
				{#if latestMatchedExchange.received_anime}
					{@const receivedAnime = latestMatchedExchange.received_anime}
					<section class="received-section">
						<div class="received-section-header">
							<div>
								<span class="received-label">トレード完了</span>
								<h2>最近のトレード結果</h2>
							</div>
						</div>
						<AnimeExchangeResult
							offeredAnime={latestMatchedExchange.offered_anime}
							{receivedAnime}
							offeredComment={latestMatchedExchange.comment}
							receivedComment={latestMatchedExchange.received_comment}
							offeredSubjectiveTags={latestMatchedExchange.subjective_tags}
							receivedSubjectiveTags={latestMatchedExchange.received_subjective_tags}
						>
							{#snippet receivedCardActions()}
								<div class="received-card-action">
									<button
										type="button"
										class="btn-action"
										onclick={() => openMyListModal(receivedAnime)}
									>
										マイリストに追加
									</button>
								</div>
							{/snippet}
							{#snippet actions()}
								<a
									href="/?share_exchange={latestMatchedExchange.id}#compose"
									class="btn-action btn-action--ghost"
								>
									結果をシェアする
								</a>
							{/snippet}
						</AnimeExchangeResult>
					</section>
				{/if}
			{/if}
		</div>

		{#if myListModalAnime}
			<MyListModal
				open
				animeId={myListModalAnime.id}
				animeTitle={myListModalAnime.title}
				episodeCount={myListModalAnime.episode_count ?? null}
				entry={myListModalAnime.user_entry ?? null}
				action="/anime?/upsertWatchlist"
				variant="status-only"
				onclose={closeMyListModal}
			/>
		{/if}
	</div>

	<aside class="sidebar-column">
		<TrendingPanel trending={data.trending} animeTrending={data.animeTrending} />
	</aside>
</div>

{#if animeSheetOpen}
	<AnimeSearchSheet
		title="渡す作品を選ぶ"
		inputLabel="渡す作品をタイトルで検索"
		hint="作品名を入れて探します"
		onpick={(anime: AnimeResult) => {
			selectAnime(anime);
			animeSheetOpen = false;
		}}
		onclose={() => (animeSheetOpen = false)}
	/>
{/if}

<style>
.exchange-page {
	padding: 0;
}

.exchange-container {
	display: flex;
	flex-direction: column;
	gap: 24px;
}

.exchange-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 16px;
}

.exchange-header h1,
.exchange-copy h2,
.received-section h2 {
	margin: 0;
	color: var(--color-text);
}

.exchange-header h1 {
	font-size: 1.5rem;
	line-height: 1.2;
}

.exchange-panel {
	background: var(--color-surface);
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	padding: 20px;
	display: flex;
	flex-direction: column;
	gap: 20px;
}

.exchange-panel--status {
	padding: 0;
	border: 0;
	background: transparent;
	gap: 12px;
}

.exchange-copy {
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.exchange-copy h2,
.received-section h2 {
	font-size: 1rem;
}

.exchange-form {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	gap: 12px;
	align-items: end;
}

.anime-picker {
	position: relative;
	display: flex;
	flex-direction: column;
	gap: 8px;
	min-width: 0;
}

.exchange-comment-field,
.exchange-tag-field {
	grid-column: 1 / -1;
	min-width: 0;
}

.exchange-tag-field {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.exchange-input,
.exchange-comment-input {
	width: 100%;
	padding: 10px 12px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	background: var(--color-bg);
	color: var(--color-text);
}

.exchange-comment-input {
	display: block;
	min-height: 72px;
	resize: vertical;
	line-height: 1.5;
}

.exchange-comment-field small {
	display: block;
	margin-top: 4px;
	color: var(--color-text-muted);
	font-size: 0.75rem;
	text-align: right;
}

.exchange-comment-field small.comment-over {
	color: var(--color-danger);
}

.exchange-field-label {
	display: block;
	margin-bottom: 8px;
	color: var(--color-text-muted);
	font-size: 0.78rem;
	font-weight: 800;
}

.exchange-tag-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	color: var(--color-text-muted);
	font-size: 0.78rem;
	font-weight: 800;
}

.exchange-tag-header small {
	font-size: 0.74rem;
	font-weight: 700;
}

.exchange-tag-options {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

.exchange-tag-chip {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-height: 32px;
	padding: 0 10px;
	border: 1px solid color-mix(in srgb, var(--color-accent) 24%, var(--color-border));
	border-radius: 999px;
	corner-shape: round;
	background: color-mix(in srgb, var(--color-surface-hover) 80%, transparent);
	color: var(--color-text);
	font-size: 0.82rem;
	font-weight: 700;
	line-height: 1;
	transition:
		background 0.16s ease,
		border-color 0.16s ease,
		color 0.16s ease,
		opacity 0.16s ease;
}

.exchange-tag-chip:hover {
	border-color: var(--color-accent);
	background: color-mix(in srgb, var(--color-accent) 12%, transparent);
}

.exchange-tag-chip--selected {
	border-color: var(--color-accent);
	background: var(--color-accent);
	color: var(--color-on-accent);
}

.exchange-tag-chip--locked:not(.exchange-tag-chip--selected) {
	opacity: 0.45;
	cursor: not-allowed;
}

.exchange-tag-message {
	color: var(--color-danger);
	font-size: 0.75rem;
}

.exchange-input:focus,
.exchange-comment-input:focus {
	outline: none;
	border-color: var(--color-accent);
}

.exchange-input:focus-visible,
.exchange-comment-input:focus-visible {
	outline: 2px solid var(--color-accent);
	outline-offset: 2px;
}

/* 入力欄の形をしたボタン。スマホでだけ出す */
.exchange-anime-trigger {
	display: none;
	text-align: left;
	cursor: pointer;
}
.exchange-anime-trigger--empty {
	color: var(--color-text-muted);
}
@media (max-width: 640px) {
	.exchange-anime-trigger {
		display: block;
	}
	#anime-query,
	.anime-results,
	.search-hint {
		display: none;
	}
}

.anime-results {
	position: absolute;
	z-index: 20;
	top: calc(100% + 6px);
	left: 0;
	right: 0;
	display: flex;
	flex-direction: column;
	gap: 2px;
	max-height: min(420px, 60vh);
	padding: 6px;
	overflow-y: auto;
	background: var(--color-surface);
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
}

.selected-anime img {
	display: block;
	width: 40px;
	border-radius: var(--radius-xs);
	background: var(--color-border);
	flex: 0 0 auto;
	image-rendering: auto;
}

.search-hint {
	color: var(--color-text-muted);
	font-size: 0.8rem;
}
.selected-anime {
	display: inline-flex;
	align-items: center;
	gap: 10px;
	max-width: 100%;
	padding: 8px 10px;
	border: 1px solid var(--color-accent);
	border-radius: var(--radius-sm);
	background: color-mix(in srgb, var(--color-accent) 10%, transparent);
	color: var(--color-text);
}

.selected-anime span {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.selected-anime button {
	color: var(--color-text-muted);
	font-size: 1.1rem;
}

.exchange-repeat-warning {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	margin: 0;
	color: var(--color-text-muted);
	font-size: 0.82rem;
	font-weight: 700;
	line-height: 1.45;
}

.exchange-repeat-warning :global(.i-lucide-megaphone) {
	color: var(--status-plan);
	flex: 0 0 auto;
	font-size: 1rem;
}

.btn-action {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 8px;
	min-height: 42px;
	padding: 0 18px;
	border-radius: var(--radius-sm);
	background: var(--color-accent);
	color: var(--color-on-accent);
	font-weight: 700;
	white-space: nowrap;
}

/* 形・色・押せない間の見た目は共通の .btn-primary に任せ、横幅いっぱいに置く */
.exchange-submit {
	grid-column: 1 / -1;
	justify-content: center;
	width: 100%;
	min-height: 42px;
}

.btn-action:disabled {
	opacity: 0.55;
	cursor: not-allowed;
}

.form-error,
.form-success {
	margin: 0;
	font-size: 0.86rem;
}

.form-error {
	color: var(--color-danger);
}

.form-success {
	color: var(--status-watching);
}

.received-section {
	display: flex;
	flex-direction: column;
	gap: 12px;
}

.received-section-header {
	display: flex;
	align-items: flex-end;
	justify-content: space-between;
	gap: 12px;
}

.received-label {
	color: var(--status-watching);
	font-size: 0.78rem;
	font-weight: 800;
}

.exchange-waiting-actions {
	display: flex;
	justify-content: center;
	margin: 0;
}

.exchange-matched-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	align-items: center;
	justify-content: center;
}

.btn-action {
	min-height: 36px;
	font-size: 0.85rem;
}

.btn-action--ghost {
	background: transparent;
	color: var(--color-accent);
	border: 1px solid var(--color-accent);
}

.btn-action--danger-ghost {
	min-height: 34px;
	padding-inline: 12px;
	background: transparent;
	color: var(--color-danger);
	border: 1px solid color-mix(in srgb, var(--color-danger) 52%, var(--color-border));
}

.btn-action--danger-ghost:hover {
	background: color-mix(in srgb, var(--color-danger) 10%, transparent);
	border-color: var(--color-danger);
}

.btn-action--danger-ghost :global(.i-lucide-x) {
	font-size: 1rem;
}

.received-card-action,
.received-card-action .btn-action {
	width: 100%;
}

@media (max-width: 640px) {
	.exchange-form {
		grid-template-columns: 1fr;
	}

	.exchange-submit {
		width: 100%;
	}
}
</style>
