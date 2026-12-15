<script lang="ts">
import { untrack } from "svelte";
import InfoTip from "#lib/components/InfoTip.svelte";
import SettingsBackLink from "#lib/components/SettingsBackLink.svelte";
import ToggleSwitch from "#lib/components/ToggleSwitch.svelte";
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import type { AnimeMute, EventMute } from "#lib/types.ts";
import type { SubmitFunction } from "$app/forms";
import { enhance } from "$app/forms";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import type { PageProps } from "./$types";

let { data, form }: PageProps = $props();

// ルーム tab: まだ見ていない話数の実況を隠す（222）。切り替えたらすぐ保存し、読み直した値にそろえる
let hideUnwatched = $state(untrack(() => data.hideUnwatchedEpisodes));
let hideUnwatchedSaving = $state(false);
$effect(() => {
	hideUnwatched = data.hideUnwatchedEpisodes;
});
const hideUnwatchedSubmit: SubmitFunction = () => {
	hideUnwatchedSaving = true;
	return async ({ update }) => {
		await update({ reset: false });
		hideUnwatchedSaving = false;
		// 失敗したらサーバーの値へ巻き戻す（エラーは上の枠に出る）
		hideUnwatched = data.hideUnwatchedEpisodes;
	};
};

// ワード tab
let word = $state("");
let adding = $state(false);

const muteSubmit: SubmitFunction = () => {
	adding = true;
	return async ({ update }) => {
		adding = false;
		await update();
		if (form?.muteSuccess) word = "";
	};
};

// ルーム tab。今のミュートは「常に」だけ。以前に日数を選んでミュートした分は、その期間を添えて出す
function legacyPeriodLabel(mute: AnimeMute): string | null {
	if (mute.mute_type === "always") return null;
	const days = mute.period_days ?? 3;
	return mute.is_repeat ? `放送後${days}日間（毎週）だけミュート` : `放送後${days}日間だけミュート`;
}

const removeSubmit: SubmitFunction = () => {
	return async ({ result, update }) => {
		await update({ reset: false });
		if (result.type !== "failure") {
			await goto("/settings/mutes?tab=anime", { invalidateAll: true, replaceState: true });
		}
	};
};

// イベントミュート tab
function eventMuteDateLabel(mute: EventMute): string {
	if (!mute.event_scheduled_at) return "";
	// イベント日時はJST基準のため、閲覧ブラウザのTZに依存させない
	return new Date(mute.event_scheduled_at).toLocaleString("ja-JP", {
		timeZone: "Asia/Tokyo",
		dateStyle: "medium",
		timeStyle: "short",
	});
}

const activeTab = $derived.by((): "word" | "anime" | "account" => {
	const tab = page.url.searchParams.get("tab");
	if (tab === "anime") return "anime";
	if (tab === "account") return "account";
	if (tab === "word") return "word";
	return "word";
});
</script>

<svelte:head><title>ミュート設定 - Anipolis</title></svelte:head>

<div class="page-container" style="justify-content: center;">
	<div style="flex: 0 1 640px; min-width: 0;">
		<div class="settings-card">
			<SettingsBackLink />
			<div class="settings-header-row">
				<h1 class="settings-title">ミュート設定</h1>
			</div>

			<nav class="mute-tabs" aria-label="ミュート種別">
				<a
					href="/settings/mutes"
					class="mute-tab"
					class:active={activeTab === "word"}
					aria-current={activeTab === "word" ? "page" : undefined}
					>ワード</a
				>
				<a
					href="/settings/mutes?tab=anime"
					class="mute-tab"
					class:active={activeTab === "anime"}
					aria-current={activeTab === "anime" ? "page" : undefined}
					>ルーム</a
				>
				<a
					href="/settings/mutes?tab=account"
					class="mute-tab"
					class:active={activeTab === "account"}
					aria-current={activeTab === "account" ? "page" : undefined}
					>アカウント</a
				>
			</nav>

			{#if activeTab === "word"}
				{#if form && "message" in form && !("field" in form)}
					<div class="flash-error" role="alert">{form.message}</div>
				{/if}

				<form method="POST" action="?/addMute" use:enhance={muteSubmit} class="mute-add-form">
					<div class="field" style="margin-bottom: 0;">
						<div class="with-info-tip">
							<label for="word" class="field-label">ミュートするワード</label>
							<InfoTip label="ワードミュート">
								<p>この言葉を含む投稿を表示しません。</p>
								<p>
									引用した投稿・作品名・ハッシュタグも対象なので、作品名を登録するとその作品の実況ルームの投稿も隠れます。
								</p>
								<p>大文字と小文字は区別しません。</p>
							</InfoTip>
						</div>
						<input
							id="word"
							name="word"
							type="text"
							class="field-input"
							class:field-error={form && "field" in form && form["field"] === "word"}
							maxlength="80"
							bind:value={word}
						>
						{#if form && "field" in form && form["field"] === "word"}
							<p class="field-error-msg">{form.message}</p>
						{/if}
					</div>
					<button type="submit" class="btn btn-primary" disabled={adding}>
						{adding ? "追加中..." : "追加"}
					</button>
				</form>

				<div class="mute-list">
					{#if data.mutedWords.length === 0}
						<div class="empty-state compact">
							<p>ミュート中のワードはありません。</p>
						</div>
					{:else}
						{#each data.mutedWords as mutedWord (mutedWord.id)}
							<div class="mute-list-item">
								<div>
									<div class="mute-word">{mutedWord.word}</div>
									<time class="mute-date" datetime={mutedWord.created_at}>
										{new Date(mutedWord.created_at).toLocaleDateString("ja-JP")}
									</time>
								</div>
								<form method="POST" action="?/removeMute" use:enhance>
									<input type="hidden" name="id" value={mutedWord.id}>
									<button type="submit" class="btn btn-ghost danger">解除</button>
								</form>
							</div>
						{/each}
					{/if}
				</div>
			{:else if activeTab === "account"}
				{#if form && "message" in form}
					<div class="flash-error" role="alert">{form.message}</div>
				{/if}

				<p class="settings-section-desc">
					ミュートした人の投稿・リポスト・通知・アクティビティを、タイムラインや実況ルームに出しません。相手には伝わらず、フォローもそのままです。相手のプロフィールを開けば投稿は見られます。
				</p>

				<div class="mute-list">
					{#if data.mutedUsers.length === 0}
						<div class="empty-state compact">
							<p>ミュート中のアカウントはありません。相手のプロフィールの「…」からミュートできます。</p>
						</div>
					{:else}
						{#each data.mutedUsers as mutedUser (mutedUser.id)}
							<div class="mute-list-item">
								<a class="mute-user" href={`/profile/${mutedUser.username}`}>
									{#if mutedUser.avatar_url}
										<img src={mutedUser.avatar_url} alt="" class="mute-avatar">
									{:else}
										<div class="mute-avatar mute-avatar--placeholder"></div>
									{/if}
									<span class="mute-user-names">
										<span class="mute-user-name"
											>{mutedUser.display_name ?? mutedUser.username}</span
										>
										<span class="mute-date">@{mutedUser.username}</span>
									</span>
								</a>
								<form method="POST" action="?/unmuteUser" use:enhance>
									<input type="hidden" name="target_id" value={mutedUser.id}>
									<button type="submit" class="btn btn-ghost danger">解除</button>
								</form>
							</div>
						{/each}
					{/if}
				</div>
			{:else}
				{#if form && "message" in form}
					<div class="flash-error" role="alert">{form.message}</div>
				{/if}

				<section class="settings-section">
					<form
						method="POST"
						action="?/setHideUnwatchedEpisodes"
						use:enhance={hideUnwatchedSubmit}
						class="unwatched-toggle"
					>
						<span class="unwatched-toggle-text">
							<span class="with-info-tip">
								<strong>まだ見ていない話数の実況を隠す</strong>
								<InfoTip label="まだ見ていない話数の実況を隠す">
									<p>
										マイリストの話数の記録より先の話数ルームの投稿を、タイムラインに表示しません。見た話数を記録すると表示されます。
									</p>
									<p>対象は、マイリストで「視聴中」「視聴予定」「中断」にしている作品です。</p>
									<p>ルームの中では、これまでどおり投稿が見えます。自分の投稿は隠れません。</p>
								</InfoTip>
							</span>
							<small>ネタバレを避けたいときに。作品ごとの設定は要りません。</small>
						</span>
						<ToggleSwitch
							name="hide_unwatched_episodes"
							bind:checked={hideUnwatched}
							disabled={hideUnwatchedSaving}
							label="まだ見ていない話数の実況を隠す"
							onchange={(event) => (event.currentTarget as HTMLInputElement).form?.requestSubmit()}
						/>
					</form>
				</section>

				<section class="settings-section">
					<div class="settings-section-desc">
						ミュートしたルームの投稿を、タイムラインに表示しません。
						<InfoTip label="ルームミュート">
							<p>
								タイムラインに流れてきたルームの投稿の「…」か、作品のページの「…」からミュートできます。
							</p>
							<p>解除するまで、そのルームの投稿は表示されません。</p>
							<p>ネタバレを避けたいだけなら、上の「まだ見ていない話数の実況を隠す」が向いています。</p>
							<p>ルームの中ではミュート中も投稿が見え、通知も届きます。</p>
						</InfoTip>
					</div>

					{#if data.mutes.length === 0 && data.eventMutes.length === 0}
						<p class="mute-empty">
							ミュート中のルームはありません。タイムラインに流れてきたルームの投稿の「…」か、作品のページの「…」からミュートできます。
						</p>
					{:else if data.mutes.length > 0}
						<div class="mute-items-list">
							{#each data.mutes as mute (mute.anime_id)}
								{@const periodLabel = legacyPeriodLabel(mute)}
								<div class="mute-item">
									<div class="mute-row">
										{#if mute.anime_cover_url}
											<img
												src={coverThumbSrc(mute.anime_cover_url)}
												{@attach coverThumbFallback(mute.anime_cover_url)}
												alt={mute.anime_title}
												class="mute-cover"
											>
										{:else}
											<div class="mute-cover mute-cover--placeholder"></div>
										{/if}
										<div class="mute-meta">
											<span class="mute-title">{mute.anime_title}</span>
											{#if periodLabel}
												<span class="mute-status">{periodLabel}</span>
											{/if}
										</div>
										<div class="mute-item-actions">
											<form
												method="POST"
												action="?/removeAnimeMute"
												use:enhance={removeSubmit}
												style="display: contents;"
											>
												<input type="hidden" name="anime_id" value={mute.anime_id}>
												<button type="submit" class="btn btn-ghost danger btn-sm">解除</button>
											</form>
										</div>
									</div>
								</div>
							{/each}
						</div>
					{/if}
					{#if data.eventMutes.length > 0}
						<div class="mute-items-list">
							{#each data.eventMutes as eventMute (eventMute.id)}
								<div class="mute-item">
									<div class="mute-row">
										<div class="mute-meta">
											<span class="mute-title">{eventMute.event_title}</span>
											<span class="mute-status">{eventMuteDateLabel(eventMute)}</span>
										</div>
										<div class="mute-item-actions">
											<form
												method="POST"
												action="?/removeEventMute"
												use:enhance={removeSubmit}
												style="display: contents;"
											>
												<input type="hidden" name="event_id" value={eventMute.event_id}>
												<button type="submit" class="btn btn-ghost danger btn-sm">解除</button>
											</form>
										</div>
									</div>
								</div>
							{/each}
						</div>
					{/if}
				</section>
			{/if}
		</div>
	</div>
</div>

<style>
/* 鍵アカウントのスイッチ（PrivacyToggles）と同じ並び */
.unwatched-toggle {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
}
.unwatched-toggle-text strong,
.unwatched-toggle-text small {
	display: block;
}
.unwatched-toggle-text small {
	margin-top: 2px;
	color: var(--color-text-muted);
	font-size: 0.82rem;
}

.mute-user {
	display: flex;
	align-items: center;
	gap: 10px;
	min-width: 0;
	color: inherit;
	text-decoration: none;
}
.mute-avatar {
	width: 36px;
	height: 36px;
	border-radius: 50%;
	corner-shape: round;
	flex-shrink: 0;
	object-fit: cover;
}
.mute-avatar--placeholder {
	background: var(--color-border);
}
.mute-user-names {
	display: flex;
	flex-direction: column;
	min-width: 0;
}
.mute-user-name {
	font-weight: 600;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
/* 同じページの中で一覧を切り替えるタブ。マイリストのステータスと同じく、選択中は本文の色と青い下線で示す（ux-guidelines） */
.mute-tabs {
	display: flex;
	margin: 4px 0 20px;
	border-bottom: 1px solid var(--color-border);
}
.mute-tab {
	position: relative;
	padding: 10px 18px;
	font-size: 0.9rem;
	font-weight: 600;
	color: var(--color-text-muted);
	text-decoration: none;
	transition: color 0.15s;
}
.mute-tab:hover,
.mute-tab.active {
	color: var(--color-text);
	text-decoration: none;
}
.mute-tab.active::after {
	position: absolute;
	right: 12px;
	bottom: -1px;
	left: 12px;
	height: 2px;
	border-radius: 2px 2px 0 0; /* radius-allow: 太さ2pxの下線の端を丸めるだけ */
	background: var(--color-accent);
	content: "";
}
.settings-section {
	padding-top: 18px;
	margin-top: 0;
}
.settings-section-desc,
.mute-empty {
	color: color-mix(in srgb, var(--color-text) 72%, transparent);
	font-size: 0.82rem;
	line-height: 1.6;
	margin: 0 0 16px;
}
.mute-empty {
	margin: 0;
}
.mute-items-list {
	display: flex;
	flex-direction: column;
	gap: 8px;
}
.mute-item {
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	background: var(--color-surface);
	overflow: hidden;
}
.mute-row {
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 12px 14px;
}
.mute-cover {
	width: 36px;
	border-radius: var(--radius-xs);
	flex-shrink: 0;
}
.mute-cover:is(img) {
	display: block;
	image-rendering: auto;
}
.mute-cover--placeholder {
	aspect-ratio: 9 / 13;
	background: var(--color-border);
}
.mute-meta {
	flex: 1;
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: 3px;
}
.mute-title {
	font-size: 0.88rem;
	font-weight: 600;
	color: var(--color-text);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.mute-status {
	font-size: 0.74rem;
	color: var(--color-accent);
}
.mute-item-actions {
	display: flex;
	align-items: center;
	gap: 6px;
	flex-shrink: 0;
}
@media (max-width: 500px) {
	.mute-item-actions {
		flex-direction: column;
		align-items: flex-end;
	}
}
</style>
