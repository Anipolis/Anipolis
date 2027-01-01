<script lang="ts">
import { enhance } from "#lib/enhance.ts";
import { formatRelativeTime } from "#lib/utils/format.ts";
import { page } from "$app/state";
import type { PageProps } from "./$types";

let { data, form }: PageProps = $props();

let creating = $state(false);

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
</script>

<svelte:head><title>招待管理 - Admin</title></svelte:head>

<div class="list-page">
	<header class="page-header">
		<a href="/admin" class="back-link">← ダッシュボード</a>
		<div class="page-title">
			<p class="kicker">Admin</p>
			<h1>招待管理 <span class="count-badge">{data.invites.length}</span></h1>
		</div>
	</header>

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

	<!-- 回数と期限を決めた招待コード（イベント用など）。利用者の招待は1人1本のリンクで、ここでは作らない -->
	<form
		method="POST"
		action="?/create"
		class="invite-create"
		use:enhance={() => {
			creating = true;
			return async ({ update }) => {
				creating = false;
				await update();
			};
		}}
	>
		<h2 class="invite-create-title">招待コードを発行</h2>
		<div class="invite-create-fields">
			<div class="field">
				<label for="invite-max-uses" class="field-label">使用回数</label>
				<input id="invite-max-uses" name="max_uses" type="number" min="1" value="10" class="field-input">
			</div>
			<div class="field">
				<label for="invite-expires-at" class="field-label">有効期限（任意）</label>
				<input id="invite-expires-at" name="expires_at" type="date" class="field-input">
				<p class="field-hint">未指定の場合は無期限になります</p>
			</div>
		</div>
		<button type="submit" class="btn btn-primary" disabled={creating}>
			{creating ? "発行中…" : "招待コードを発行"}
		</button>
	</form>

	{#if data.invites.length === 0}
		<p class="empty">発行された招待コードはありません。</p>
	{:else}
		<div class="invite-table-wrap">
			<table class="invite-table">
				<thead>
					<tr>
						<th>コード</th>
						<th>種類</th>
						<th>発行者</th>
						<th>状態</th>
						<th>使用回数</th>
						<th>有効期限</th>
						<th>発行日</th>
						<th></th>
					</tr>
				</thead>
				<tbody>
					{#each data.invites as invite (invite.id)}
						{@const inviteState = inviteStatus(invite)}
						<tr>
							<td><code>{invite.code}</code></td>
							<td>{invite.is_personal ? "個人のリンク" : "コード"}</td>
							<td>
								{#if invite.created_by_username}
									<a href="/{invite.created_by_username}">@{invite.created_by_username}</a>
								{:else if invite.created_by === null}
									<span class="muted">退会済み</span>
								{:else}
									<span class="muted">不明</span>
								{/if}
							</td>
							<td>
								<span class="inviteState-pill" class:active={inviteState.active}
									>{inviteState.label}</span
								>
							</td>
							<td>{invite.use_count}/{invite.max_uses}</td>
							<td>{invite.expires_at ? formatRelativeTime(invite.expires_at) : "無期限"}</td>
							<td>{formatRelativeTime(invite.created_at)}</td>
							<td>
								{#if inviteState.active}
									<form method="POST" action="?/revoke" use:enhance>
										<input type="hidden" name="invite_id" value={invite.id}>
										<button type="submit" class="btn btn-ghost btn-small">失効</button>
									</form>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>

<style>
.invite-create {
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	gap: 12px;
	margin-bottom: 28px;
	padding: 16px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
}

.invite-create-title {
	margin: 0;
	font-size: 1rem;
	font-weight: 700;
}

.invite-create-fields {
	display: flex;
	flex-wrap: wrap;
	gap: 12px 16px;
}

/* コードは 32 桁あるので、狭い画面では途中で折り返す（リンクも同じ） */
.invite-created {
	overflow-wrap: anywhere;
}

.list-page {
	width: min(1040px, calc(100% - 32px));
	margin: 0 auto;
	padding: calc(var(--nav-height) + 24px) 0 48px;
}

.page-header {
	margin-bottom: 20px;
}

.back-link {
	display: inline-block;
	margin-bottom: 10px;
	color: var(--color-text-muted);
	font-size: 13px;
	text-decoration: none;
}

.back-link:hover {
	color: var(--color-text);
}

.kicker {
	margin: 0 0 2px;
	color: var(--color-accent);
	font-size: 12px;
	font-weight: 800;
	text-transform: uppercase;
}

.page-title h1 {
	margin: 0;
	font-size: 24px;
	line-height: 1.2;
	display: flex;
	align-items: center;
	gap: 10px;
}

.count-badge {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-width: 26px;
	height: 26px;
	padding: 0 8px;
	border-radius: 999px;
	corner-shape: round;
	background: color-mix(in srgb, var(--color-accent) 16%, transparent);
	color: var(--color-accent);
	font-size: 14px;
	font-weight: 800;
}

.empty {
	padding: 24px 0;
	color: var(--color-text-muted);
}

.invite-table-wrap {
	overflow-x: auto;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	background: var(--color-surface);
}

.invite-table {
	width: 100%;
	border-collapse: collapse;
	font-size: 13px;
}

.invite-table th,
.invite-table td {
	padding: 10px 14px;
	text-align: left;
	white-space: nowrap;
	border-bottom: 1px solid var(--color-border);
}

.invite-table tr:last-child td {
	border-bottom: none;
}

.invite-table a {
	color: var(--color-accent);
	text-decoration: none;
}

.muted {
	color: var(--color-text-muted);
}

.inviteState-pill {
	display: inline-flex;
	align-items: center;
	padding: 2px 8px;
	border-radius: 999px;
	corner-shape: round;
	font-size: 11px;
	font-weight: 800;
	background: var(--color-border);
	color: var(--color-text-muted);
}

.inviteState-pill.active {
	background: color-mix(in srgb, #34d399 16%, transparent);
	color: #34d399;
}

.btn-small {
	padding: 4px 10px;
	/* 低いボタンは 12px のまま（16px だと高さの半分に届いてピルになる） */
	border-radius: var(--radius-sm);
	font-size: 12px;
}
</style>
