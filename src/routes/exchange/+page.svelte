<script lang="ts">
import { onDestroy, onMount } from "svelte";
import { animePickMeta } from "#lib/anime-picker.ts";
import AnimeRow from "#lib/components/AnimeRow.svelte";
import AnimeSearchSheet from "#lib/components/AnimeSearchSheet.svelte";
import BottleReportModal from "#lib/components/BottleReportModal.svelte";
import BottleResult from "#lib/components/BottleResult.svelte";
import InfoTip from "#lib/components/InfoTip.svelte";
import MyListQuickEdit from "#lib/components/MyListQuickEdit.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import { enhance } from "#lib/enhance.ts";
import {
	GUEST_BOTTLE_DAILY_LIMIT,
	GUEST_BOTTLE_STORAGE_KEY,
	type GuestBottleState,
	guestBottleRemaining,
	parseGuestBottleState,
	recordGuestBottle,
} from "#lib/exchange-guest.ts";
import { EXCHANGE_DAILY_LIMIT } from "#lib/exchange-limit.ts";
import { withReportedMessage } from "#lib/exchange-report.ts";
import { EXCHANGE_SUBJECTIVE_TAG_OPTIONS, MAX_EXCHANGE_SUBJECTIVE_TAGS } from "#lib/exchange-tags.ts";
import type { AnimeExchangeAnime, AnimeExchangeItem } from "#lib/types.ts";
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

const COMMENT_MAX_LENGTH = 120;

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
let exchangeError = $state("");
let exchangeTagMessage = $state("");
let enhancedActionHandled = $state(false);
// いま届いたばかりの1回ぶん。あるあいだは、フォームの代わりに届いた作品を出す
let justTradedId = $state<string | null>(null);
let quickEdit = $state<MyListQuickEdit>();

// 通報したメッセージは、その場で隠す
let reportOpen = $state(false);
let reportedId = $state<string | null>(null);

const justTraded = $derived.by(() => {
	const entry = justTradedId ? (data.exchanges.find((item) => item.id === justTradedId) ?? null) : null;
	return entry && entry.id === reportedId ? withReportedMessage(entry) : entry;
});
const latestExchange = $derived(data.exchanges[0] ?? null);

// 未ログインの人は、主観タグだけを添えて流せる（メッセージは書けない）。届くのは運営の在庫で、履歴は残らない。
// 回数と、前に届いた作品は、この端末に覚えておく（回数は目安。接続元ごとの制限はサーバー側でかける）
const isGuest = $derived(!data.user);
let guestState = $state<GuestBottleState | null>(null);
let guestResult = $state<AnimeExchangeItem | null>(null);
const guestRemaining = $derived(guestState ? guestBottleRemaining(guestState) : GUEST_BOTTLE_DAILY_LIMIT);

onMount(() => {
	if (!isGuest) return;
	try {
		guestState = parseGuestBottleState(localStorage.getItem(GUEST_BOTTLE_STORAGE_KEY));
	} catch {
		// 保存先を使えない設定のブラウザでも、流すことはできる
		guestState = parseGuestBottleState(null);
	}
});

// 数えられなかったとき（null）は押せるままにして、DB の判定に任せる
const limitReached = $derived(isGuest ? guestRemaining === 0 : data.remainingToday === 0);
const canExchange = $derived(Boolean(selectedAnime) && !exchangeSubmitting && !limitReached);
const selectedSubjectiveTagCount = $derived(selectedSubjectiveTags.length);
const showRepeatAnimeWarning = $derived(
	Boolean(selectedAnime && latestExchange?.offered_anime.id === selectedAnime.id),
);

function clearAnimeSearch() {
	if (searchDebounce) {
		clearTimeout(searchDebounce);
		searchDebounce = null;
	}
	searchController?.abort();
	searchController = null;
}

onDestroy(clearAnimeSearch);

function handleAnimeQueryInput() {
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
	// 選んだ作品は下の枠に出す。入力欄にも題名を残すと、同じ題名が2つ並ぶ
	animeQuery = "";
	animeSearching = false;
	animeResults = [];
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
		exchangeTagMessage = `選べるのは${MAX_EXCHANGE_SUBJECTIVE_TAGS}個までです`;
		return;
	}

	selectedSubjectiveTags = [...selectedSubjectiveTags, tag];
}

/** カードのマイリストのボタン。保存すると、この画面のデータを読み直す */
function openListEdit(e: MouseEvent, anime: AnimeExchangeAnime) {
	quickEdit?.open(e, { id: anime.id, title: anime.title, episode_count: anime.episode_count ?? null });
}

function userEntryOf(animeId: string) {
	for (const entry of data.exchanges) {
		if (entry.received_anime?.id === animeId) return entry.received_anime.user_entry;
		if (entry.offered_anime.id === animeId) return entry.offered_anime.user_entry;
	}
	return null;
}

const handleExchangeSubmit: SubmitFunction = () => {
	enhancedActionHandled = true;
	exchangeSubmitting = true;
	exchangeError = "";
	exchangeTagMessage = "";

	return async ({ result, update }) => {
		if (result.type === "failure") {
			exchangeSubmitting = false;
			exchangeError =
				(result.data as { exchangeMessage?: string })?.exchangeMessage ?? "ボトルを流せませんでした";
			// 回数の上限に達したときなど、残りの回数を読み直す
			await update({ reset: false });
			return;
		}

		if (result.type !== "success") {
			exchangeSubmitting = false;
			exchangeError = "ボトルを流せませんでした";
			return;
		}

		const exchangeId = (result.data as { exchangeId?: string } | undefined)?.exchangeId ?? null;
		clearAnime();
		exchangeComment = "";
		selectedSubjectiveTags = [];
		// 読み直した一覧に届いた作品が入ってから、届いた作品の表示に切り替える
		await update();
		exchangeSubmitting = false;
		justTradedId = exchangeId;
	};
};

function startAnotherTrade() {
	justTradedId = null;
	guestResult = null;
	exchangeError = "";
}

/** 未ログインの人が流す。フォームの値をそのまま送り、届いた作品を画面に出す */
async function submitGuestBottle(event: SubmitEvent) {
	event.preventDefault();
	if (!canExchange) return;
	const body = new FormData(event.currentTarget as HTMLFormElement);
	for (const animeId of guestState?.seen ?? []) body.append("seen", animeId);
	exchangeSubmitting = true;
	exchangeError = "";
	exchangeTagMessage = "";
	try {
		const res = await fetch("/api/exchange/guest", { method: "POST", body });
		const result = (await res.json().catch(() => null)) as {
			exchange?: AnimeExchangeItem;
			message?: string;
		} | null;
		if (!res.ok || !result?.exchange?.received_anime) {
			exchangeError =
				res.status === 429
					? "少し時間をおいてから、もう一度試してください"
					: (result?.message ?? "ボトルを流せませんでした");
			return;
		}
		const next = recordGuestBottle(guestState ?? parseGuestBottleState(null), result.exchange.received_anime.id);
		guestState = next;
		try {
			localStorage.setItem(GUEST_BOTTLE_STORAGE_KEY, JSON.stringify(next));
		} catch {
			// 保存できなくても、届いた作品は出す
		}
		clearAnime();
		selectedSubjectiveTags = [];
		guestResult = result.exchange;
	} catch {
		exchangeError = "ボトルを流せませんでした";
	} finally {
		exchangeSubmitting = false;
	}
}
</script>

<svelte:head> <title>アニメボトル - Anipolis</title> </svelte:head>

{#snippet formFields()}
	<div class="anime-picker">
		<!-- 主観タグと同じ見た目の見出しを付ける（プレースホルダーは入力を始めると消え、ラベルの代わりにならない） -->
		<label class="exchange-field-label" for="anime-query">流す作品</label>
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
			aria-label={selectedAnime ? "流す作品を選び直す" : "流す作品を選ぶ"}
			aria-haspopup="dialog"
			onclick={() => (animeSheetOpen = true)}
		>
			{selectedAnime ? "作品を選び直す" : "タイトルで検索"}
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
						alt=""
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
				前回流した作品と同じです。別の作品を流してみませんか？
			</p>
		{/if}
	</div>

	{#if isGuest}
		<p class="exchange-guest-note">メッセージは、ログインすると書けます。</p>
	{:else}
		<div class="exchange-comment-field">
			<label class="exchange-field-label" for="exchange-comment">メッセージ（任意）</label>
			<textarea
				id="exchange-comment"
				name="comment"
				class="exchange-comment-input"
				rows="2"
				maxlength={COMMENT_MAX_LENGTH}
				bind:value={exchangeComment}
			></textarea>
			<small> <span class="sr-only">入力した文字数</span>{exchangeComment.length}/{COMMENT_MAX_LENGTH} </small>
		</div>
	{/if}

	<div class="exchange-tag-field">
		<div class="exchange-tag-header">
			<span>主観タグ（任意）</span>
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
					aria-disabled={!selected && selectedSubjectiveTagCount >= MAX_EXCHANGE_SUBJECTIVE_TAGS}
					onclick={() => toggleSubjectiveTag(tag)}
				>
					{tag}
				</button>
			{/each}
		</div>
		{#if exchangeTagMessage}
			<small class="exchange-tag-message" role="status">{exchangeTagMessage}</small>
		{/if}
		{#each selectedSubjectiveTags as tag}
			<input type="hidden" name="subjective_tags" value={tag}>
		{/each}
	</div>

	<button type="submit" class="btn btn-primary exchange-submit" disabled={!canExchange}>
		{exchangeSubmitting ? "流しています…" : "ボトルを流す"}
	</button>
{/snippet}

<div class="page-container">
	<div class="feed-column exchange-page">
		<div class="exchange-container">
			<header class="exchange-header">
				<div>
					<h1>アニメボトル</h1>
				</div>
				<!-- 見出しの横の操作は、ほかの画面（コレクションなど）と同じ灰色の枠のボタンにする。青は「ボトルを流す」だけ -->
				{#if !isGuest}
					<a href="/exchange/history" class="btn btn-secondary">ボトルの履歴</a>
				{/if}
			</header>

			{#if justTraded}
				<section class="received-section" aria-live="polite">
					<h2>作品が届きました</h2>
					<BottleResult
						exchange={justTraded}
						onlistedit={openListEdit}
						listEditOpenFor={(animeId) => quickEdit?.isOpenFor(animeId) ?? false}
						onreport={() => (reportOpen = true)}
					>
						{#snippet actions()}
							<a href="/?share_exchange={justTraded.id}#compose" class="btn btn-secondary">
								結果をシェアする
							</a>
						{/snippet}
					</BottleResult>
					{#if reportOpen}
						<BottleReportModal
							exchangeId={justTraded.id}
							onclose={() => (reportOpen = false)}
							onreported={(id) => {
								reportedId = id;
								reportOpen = false;
							}}
						/>
					{/if}
					<!-- 次の操作は枠の外に置く。枠の中のボタンは、どの結果でも「結果をシェアする」だけ -->
					{#if limitReached}
						<p class="exchange-limit-note">今日は{EXCHANGE_DAILY_LIMIT}本流しました。明日また流せます。</p>
					{:else}
						<button type="button" class="btn btn-primary bottle-again-btn" onclick={startAnotherTrade}>
							もう1本流す
						</button>
					{/if}
				</section>
			{:else if guestResult}
				<section class="received-section" aria-live="polite">
					<h2>作品が届きました</h2>
					<BottleResult exchange={guestResult} />
					<!-- 次の操作は枠の外に置く。未ログインの人には、ログインすると何が増えるかを1行で伝える -->
					<p class="exchange-limit-note">
						ログインすると、メッセージを添えて流せて、ほかの人が流したボトルも届きます。
					</p>
					<div class="guest-next-actions">
						<a href="/auth?next=%2Fexchange" class="btn btn-primary">ログインして続ける</a>
						{#if !limitReached}
							<button type="button" class="btn btn-secondary" onclick={startAnotherTrade}>
								もう1本流す
							</button>
						{/if}
					</div>
				</section>
			{:else}
				<section class="exchange-panel">
					<div class="exchange-copy">
						<h2 class="with-info-tip">
							作品を1本流すと、1本届く
							<InfoTip label="アニメボトル">
								{#if isGuest}
									<p>作品に主観タグを添えて1本流すと、おすすめの作品が1本、その場で届きます。</p>
									<p>流した作品は、あとから来た誰かに届きます。名前は出ません。</p>
									<p>ログインしていないときに流せるのは、1日{GUEST_BOTTLE_DAILY_LIMIT}本までです。</p>
									<p>
										ログインすると、メッセージを添えて1日{EXCHANGE_DAILY_LIMIT}本まで流せて、ほかの人が流したボトルも届きます。
									</p>
								{:else}
									<p>
										作品にメッセージを添えて1本流すと、ほかの人が流した作品が1本、その場で届きます。
									</p>
									<p>流した作品は、あとから来た誰かに届きます。</p>
									<p>相手の名前は出ません。メッセージと主観タグは、届いた人に表示されます。</p>
									<p>
										届いた人が結果をシェアすると、メッセージと主観タグはほかの人にも表示されます。
									</p>
									<p>
										届いたメッセージに問題があるときは、メッセージの下の「通報」から知らせてください。
									</p>
									<p>届いた作品は、自動ではマイリストに入りません。</p>
									<p>流せるのは1日{EXCHANGE_DAILY_LIMIT}本までです。</p>
								{/if}
							</InfoTip>
						</h2>
					</div>

					{#if exchangeError || (!enhancedActionHandled && form?.exchangeMessage)}
						<p class="form-error" role="alert">{exchangeError || form?.exchangeMessage}</p>
					{/if}

					{#if limitReached && isGuest}
						<p class="exchange-limit-note">
							今日は{GUEST_BOTTLE_DAILY_LIMIT}本流しました。ログインすると、1日{EXCHANGE_DAILY_LIMIT}本まで流せます。
						</p>
						<a href="/auth?next=%2Fexchange" class="btn btn-primary bottle-again-btn">ログインして続ける</a>
					{:else if limitReached}
						<p class="exchange-limit-note">今日は{EXCHANGE_DAILY_LIMIT}本流しました。明日また流せます。</p>
					{:else if isGuest}
						<form class="exchange-form" onsubmit={submitGuestBottle}>{@render formFields()}</form>
					{:else}
						<form
							method="POST"
							action="?/exchangeAnime"
							use:enhance={handleExchangeSubmit}
							class="exchange-form"
						>
							{@render formFields()}
						</form>
					{/if}
				</section>

				{#if latestExchange}
					<section class="received-section">
						<h2>最近届いた作品</h2>
						<BottleResult
							exchange={latestExchange}
							onlistedit={openListEdit}
							listEditOpenFor={(animeId) => quickEdit?.isOpenFor(animeId) ?? false}
						>
							{#snippet actions()}
								<a href="/?share_exchange={latestExchange.id}#compose" class="btn btn-secondary">
									結果をシェアする
								</a>
							{/snippet}
						</BottleResult>
					</section>
				{/if}
			{/if}
		</div>

		{#if !isGuest}
			<MyListQuickEdit
				bind:this={quickEdit}
				entryOf={(anime) => userEntryOf(anime.id)}
				action="/anime?/upsertWatchlist"
			/>
		{/if}
	</div>

	<aside class="sidebar-column">
		<TrendingPanel trending={data.trending} animeTrending={data.animeTrending} />
	</aside>
</div>

{#if animeSheetOpen}
	<AnimeSearchSheet
		title="流す作品を選ぶ"
		inputLabel="流す作品をタイトルで検索"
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

.exchange-copy {
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.exchange-copy h2,
.received-section h2 {
	font-size: 1rem;
}

.bottle-again-btn {
	align-self: flex-start;
}

.guest-next-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

/* メッセージ欄の代わりに出す1行。フォームの2列をまたぐ */
.exchange-guest-note {
	grid-column: 1 / -1;
	margin: 0;
	color: var(--color-text-muted);
	font-size: 0.8rem;
	line-height: 1.6;
}

.exchange-form {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	gap: 12px;
	align-items: end;
}

.anime-picker {
	/* 右の列まで広げる（左の列だけだと、メッセージの欄より 12px 短くなる） */
	grid-column: 1 / -1;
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
	border-radius: var(--radius-control);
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

/* 4つ目を押したときの案内。入力の誤りではないので、赤にしない */
.exchange-tag-message {
	color: var(--color-text-muted);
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

/* 形・色・押せない間の見た目は共通の .btn-primary に任せ、横幅いっぱいに置く */
.exchange-submit {
	grid-column: 1 / -1;
	justify-content: center;
	width: 100%;
	min-height: 42px;
}

.form-error {
	margin: 0;
	color: var(--color-danger);
	font-size: 0.86rem;
}

.exchange-limit-note {
	margin: 0;
	color: var(--color-text-muted);
	font-size: 0.88rem;
	line-height: 1.6;
}

.received-section {
	display: flex;
	flex-direction: column;
	gap: 12px;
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
