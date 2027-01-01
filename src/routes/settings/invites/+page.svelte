<script lang="ts">
import InfoTip from "#lib/components/InfoTip.svelte";
import Modal from "#lib/components/Modal.svelte";
import SettingsBackLink from "#lib/components/SettingsBackLink.svelte";
import UserRow from "#lib/components/UserRow.svelte";
import { enhance } from "#lib/enhance.ts";
import { page } from "$app/state";
import type { PageProps } from "./$types";

let { data, form }: PageProps = $props();

// 招待リンクは1人1本で、期限は無い。回数や期限は利用者に決めさせない（docs/invites.md）
const invite = $derived(data.invite);
const inviteUrl = $derived(invite.ok ? `${page.url.origin}/auth?invite=${invite.code}` : "");
const invitees = $derived(data.invitees);

let linkInput = $state<HTMLInputElement | null>(null);

// 押したボタンをしばらく「コピーしました」にする（何も変わらないと、押せたのか分からない）
let copied = $state(false);
let copiedTimer: ReturnType<typeof setTimeout> | undefined;
// 読み上げ用の知らせ。ボタンの中の文字の変化は読まれないことがあるので、ボタンの外に置く
let statusMessage = $state("");
let lastStatus = "";

function announce(message: string) {
	// 同じ文が続くと読み上げられないことがあるので、読まれない空白を足して別の文にする
	const next = message === lastStatus ? `${message}\u00A0` : message;
	lastStatus = next;
	statusMessage = next;
}

async function copyLink() {
	clearTimeout(copiedTimer);
	try {
		await navigator.clipboard.writeText(inviteUrl);
		copied = true;
		announce("リンクをコピーしました");
		copiedTimer = setTimeout(() => {
			copied = false;
			statusMessage = "";
		}, 2000);
	} catch {
		// クリップボードが使えない環境（http や権限なし）では、欄のリンクを選んだ状態にして、自分でコピーしてもらう
		copied = false;
		linkInput?.focus();
		linkInput?.select();
		announce("コピーできませんでした。選んだリンクをコピーしてください");
	}
}

// 指で操作する端末だけ、端末の共有の画面を出す（共有メニューと同じ。PC の共有の画面は使いにくい）
let canShare = $state(false);
$effect(() => {
	canShare = typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches;
});

async function shareLink() {
	try {
		await navigator.share({ title: "Anipolis への招待", url: inviteUrl });
	} catch {
		// 共有の画面を閉じただけなら何もしない
	}
}

let confirmingReset = $state(false);
let resetting = $state(false);
</script>

<svelte:head><title>招待 - Anipolis</title></svelte:head>

<div class="page-container" style="justify-content: center;">
	<div style="flex: 0 1 640px; min-width: 0;">
		<div class="settings-card">
			<SettingsBackLink />
			<div class="settings-header-row">
				<h1 class="settings-title with-info-tip">
					招待
					<InfoTip label="招待">
						<p>リンクは1人に1本で、期限はありません。</p>
						<p>リンクが意図しない場所に広まったときは、作り直すと前のリンクは使えなくなります。</p>
					</InfoTip>
				</h1>
			</div>

			{#if form && "inviteMessage" in form}
				<div class="flash-error" role="alert">{form.inviteMessage}</div>
			{/if}

			{#if invite.ok}
				<p class="settings-section-desc">このリンクを送ると、受け取った人が Anipolis に登録できます。</p>

				<label for="invite-link" class="sr-only">招待リンク</label>
				<input
					id="invite-link"
					class="field-input invite-link"
					type="text"
					readonly
					value={inviteUrl}
					bind:this={linkInput}
					onfocus={(event) => event.currentTarget.select()}
				>

				{#if invite.full}
					<p class="invite-note" role="status">
						このリンクは、使える人数の上限に達しました。作り直すと、また招待できます。
					</p>
				{/if}

				<div class="invite-actions">
					<!-- 文字数が同じなので、切り替わってもボタンの幅は変わらない -->
					<button type="button" class="btn btn-primary" onclick={copyLink}>
						{copied ? "コピーしました" : "リンクをコピー"}
					</button>
					{#if canShare}
						<button type="button" class="btn btn-secondary" onclick={shareLink}>
							<span class="i-lucide-share-2" aria-hidden="true"></span>
							共有
						</button>
					{/if}
					<button type="button" class="btn btn-ghost invite-reset" onclick={() => (confirmingReset = true)}>
						リンクを作り直す
					</button>
				</div>
				<p class="sr-only" role="status">{statusMessage}</p>
			{:else}
				<div class="flash-error" role="alert">{invite.message}</div>
			{/if}

			<h2 class="invite-list-title">
				招待した人
				{#if invitees.total > 0}
					<span class="invite-list-count">{invitees.total}人</span>
				{/if}
			</h2>

			{#if invitees.failed}
				<div class="empty-state compact" role="alert">
					<p>一覧を読み込めませんでした。時間をおいて開き直してください</p>
				</div>
			{:else if invitees.users.length === 0}
				<div class="empty-state compact">
					<p>招待した人は、まだいません</p>
				</div>
			{:else}
				<div class="invite-user-list">
					{#each invitees.users as user (user.id)}
						<UserRow {user} followState={user.follow_state} />
					{/each}
				</div>
				{#if invitees.total > invitees.users.length}
					<p class="invite-note">新しい順に{invitees.users.length}人を表示しています。</p>
				{/if}
			{/if}
		</div>
	</div>
</div>

{#if confirmingReset}
	<Modal
		onclose={() => (confirmingReset = false)}
		dismissible={!resetting}
		role="alertdialog"
		labelledby="invite-reset-title"
		describedby="invite-reset-description"
	>
		<form
			method="POST"
			action="?/reset"
			class="invite-reset-confirm"
			use:enhance={() => {
				resetting = true;
				return async ({ result, update }) => {
					// 新しいリンクを読み直す。失敗したときは理由を上に出す
					await update({ reset: false });
					resetting = false;
					confirmingReset = false;
					if (result.type === "success") announce("新しいリンクに変えました");
				};
			}}
		>
			<h3 id="invite-reset-title">リンクを作り直しますか？</h3>
			<p id="invite-reset-description">
				今のリンクは使えなくなります。すでに送ったリンクからは、登録できなくなります。
			</p>
			<div class="invite-reset-confirm-actions">
				<button
					type="button"
					class="btn btn-secondary"
					disabled={resetting}
					onclick={() => (confirmingReset = false)}
				>
					やめる
				</button>
				<button type="submit" class="btn btn-primary" disabled={resetting}>
					{resetting ? "作り直しています..." : "作り直す"}
				</button>
			</div>
		</form>
	</Modal>
{/if}

<style>
.invite-link {
	margin-top: 4px;
}

.invite-actions {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	margin-top: 12px;
}

/* めったに使わない操作なので、コピーと共有から離して右へ寄せる */
.invite-reset {
	margin-left: auto;
}

.invite-note {
	margin: 10px 0 0;
	color: var(--color-text-muted);
	font-size: 0.85rem;
	line-height: 1.6;
}

.invite-list-title {
	display: flex;
	align-items: baseline;
	gap: 8px;
	margin: 32px 0 4px;
	font-size: 1rem;
	font-weight: 700;
}

.invite-list-count {
	color: var(--color-text-muted);
	font-size: 0.85rem;
	font-weight: 400;
}

.invite-user-list {
	display: flex;
	flex-direction: column;
}

.invite-reset-confirm {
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

.invite-reset-confirm h3 {
	margin: 0;
	font-size: 16px;
	font-weight: 700;
}

.invite-reset-confirm p {
	margin: 0;
	color: var(--color-text-muted);
	font-size: 14px;
	line-height: 1.7;
}

.invite-reset-confirm-actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: 8px;
	margin-top: 4px;
}
</style>
