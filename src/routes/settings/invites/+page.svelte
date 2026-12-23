<script lang="ts">
import InfoTip from "#lib/components/InfoTip.svelte";
import SettingsBackLink from "#lib/components/SettingsBackLink.svelte";
import { enhance } from "#lib/enhance.ts";
import { formatRelativeTime } from "#lib/utils/format.ts";
import { page } from "$app/state";
import type { PageProps } from "./$types";

let { data, form }: PageProps = $props();

let creating = $state(false);
// 管理者以外は、DB 側(create_invite)で使用回数10回・有効期限30日・有効なコード3つまでに制限される
const isAdmin = $derived(Boolean(data.profile?.is_admin));

function inviteUrl(code: string): string {
	return `${page.url.origin}/auth?invite=${code}`;
}

function inviteStatus(invite: (typeof data.invites)[number]): { label: string; active: boolean } {
	if (invite.revoked_at) return { label: "失効済み", active: false };
	if (invite.expires_at && new Date(invite.expires_at).getTime() <= Date.now()) {
		return { label: "期限切れ", active: false };
	}
	if (invite.use_count >= invite.max_uses) return { label: "使用済み", active: false };
	return { label: "有効", active: true };
}

// コピーできたコード。押したボタンをしばらく「コピーしました」にする（何も変わらないと、押せたのか分からない）
let copiedCode = $state<string | null>(null);
let copiedTimer: ReturnType<typeof setTimeout> | undefined;

async function copyLink(code: string) {
	clearTimeout(copiedTimer);
	try {
		await navigator.clipboard.writeText(inviteUrl(code));
		copiedCode = code;
		copiedTimer = setTimeout(() => {
			copiedCode = null;
		}, 2000);
	} catch {
		// クリップボードが使えない環境（http や権限なし）では、選んでコピーしてもらう（共有メニューと同じ）
		copiedCode = null;
		window.prompt("このリンクをコピーしてください", inviteUrl(code));
	}
}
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
						<p>招待リンクを作って、友だちを招待できます。</p>
						<p>1つのリンクは、決めた回数まで使えます。</p>
						{#if !isAdmin}
							<p>使えるリンクは、同時に3つまでです。</p>
						{/if}
					</InfoTip>
				</h1>
			</div>

			{#if form && "inviteMessage" in form && !("inviteSuccess" in form)}
				<div class="flash-error" role="alert">{form.inviteMessage}</div>
			{/if}

			{#if form && "inviteSuccess" in form && form.inviteSuccess}
				<div class="flash-success invite-created">
					招待コードを発行しました: <strong>{form.inviteCode}</strong>
					<br>
					<a href={inviteUrl(form.inviteCode)}>{inviteUrl(form.inviteCode)}</a>
				</div>
			{/if}

			<form
				method="POST"
				action="?/create"
				class="auth-form"
				use:enhance={() => {
					creating = true;
					return async ({ update }) => {
						creating = false;
						await update();
					};
				}}
			>
				<div class="field">
					<label for="invite-max-uses" class="field-label">使用回数</label>
					<input
						id="invite-max-uses"
						name="max_uses"
						type="number"
						min="1"
						max="10"
						value="5"
						class="field-input"
					>
					<p class="field-hint">最大10回まで（1つのコードを複数人で共有できます）</p>
				</div>
				<div class="field">
					<label for="invite-expires-at" class="field-label">有効期限（任意）</label>
					<input id="invite-expires-at" name="expires_at" type="date" class="field-input">
					<p class="field-hint">
						{#if isAdmin}
							未指定の場合は無期限になります
						{:else}
							未指定の場合や30日より先の日付を指定した場合は、作成から30日後に失効します
						{/if}
					</p>
				</div>
				<div class="settings-actions">
					<button type="submit" class="btn btn-primary" disabled={creating}>
						{creating ? "発行中…" : "招待コードを発行"}
					</button>
				</div>
			</form>

			<h2 class="invite-list-title">発行した招待</h2>

			{#if data.invites.length === 0}
				<p class="auth-info-text">まだ招待コードを発行していません。</p>
			{:else}
				<ul class="invite-list">
					{#each data.invites as invite (invite.id)}
						{@const inviteState = inviteStatus(invite)}
						<li class="invite-item">
							<div class="invite-main">
								<code class="invite-code">{invite.code}</code>
								<span class="invite-inviteState" class:active={inviteState.active}
									>{inviteState.label}</span
								>
							</div>
							<div class="invite-meta">
								<span>{invite.use_count}/{invite.max_uses}回使用</span>
								<span>
									{invite.expires_at ? `${formatRelativeTime(invite.expires_at)}に失効` : "無期限"}
								</span>
								<span>{formatRelativeTime(invite.created_at)}発行</span>
							</div>
							<div class="invite-actions">
								<button type="button" class="btn btn-outline" onclick={() => copyLink(invite.code)}>
									<!-- 文字数が同じなので、切り替わってもボタンの幅は変わらない -->
									<span aria-live="polite"
										>{copiedCode === invite.code ? "コピーしました" : "リンクをコピー"}</span
									>
								</button>
								{#if inviteState.active}
									<form method="POST" action="?/revoke" use:enhance>
										<input type="hidden" name="invite_id" value={invite.id}>
										<button type="submit" class="btn btn-ghost">失効させる</button>
									</form>
								{/if}
							</div>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</div>
</div>

<style>
.auth-info-text {
	color: var(--fg-muted);
	font-size: 0.88rem;
	margin: 12px 0 18px;
}

.auth-form {
	display: flex;
	flex-direction: column;
	gap: 14px;
}

.auth-wide-button {
	width: 100%;
	justify-content: center;
}

.invite-list-title {
	margin: 28px 0 12px;
	font-size: 1rem;
	font-weight: 700;
}

.invite-list {
	list-style: none;
	margin: 0;
	padding: 0;
	display: flex;
	flex-direction: column;
	gap: 10px;
}

.invite-item {
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	padding: 12px 14px;
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.invite-main {
	display: flex;
	align-items: center;
	gap: 10px;
}

/* コードは 32 桁あるので、狭い画面では途中で折り返す（リンクも同じ） */
.invite-created {
	overflow-wrap: anywhere;
}

.invite-code {
	min-width: 0;
	overflow-wrap: anywhere;
	font-family: monospace;
	font-size: 1rem;
	font-weight: 700;
	letter-spacing: 0.05em;
}

.invite-inviteState {
	font-size: 0.75rem;
	font-weight: 700;
	padding: 2px 8px;
	border-radius: 999px;
	corner-shape: round;
	background: var(--border);
	color: var(--fg-muted);
}

.invite-inviteState.active {
	background: color-mix(in srgb, #34d399 18%, transparent);
	color: #34d399;
}

.invite-meta {
	display: flex;
	flex-wrap: wrap;
	gap: 12px;
	font-size: 0.8rem;
	color: var(--fg-muted);
}

.invite-actions {
	display: flex;
	gap: 8px;
}
</style>
