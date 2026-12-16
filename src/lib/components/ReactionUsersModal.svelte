<script lang="ts">
import Modal from "#lib/components/Modal.svelte";
import UserRow from "#lib/components/UserRow.svelte";
import type { ReactionUser } from "#lib/types.ts";

/**
 * 「いいねした人」の画面。「リポストした人」（PostRepostsModal）と同じ大きさのモーダルで、人の行（UserRow）を並べる
 */
interface Props {
	title: string;
	users: ReactionUser[];
	loading: boolean;
	errorMessage: string;
	onclose: () => void;
}

let { title, users, loading, errorMessage, onclose }: Props = $props();
</script>

<Modal {onclose} labelledby="reaction-users-title">
	<div class="reaction-users-card">
		<header class="reaction-users-header">
			<strong id="reaction-users-title">{title}</strong>
			<button type="button" class="reaction-users-close" aria-label="閉じる" onclick={onclose}>
				<span class="i-lucide-x" aria-hidden="true"></span>
			</button>
		</header>
		<div class="reaction-users-panel">
			{#if loading}
				<p class="reaction-users-status">読み込み中...</p>
			{:else if errorMessage}
				<p class="reaction-users-status reaction-users-error" role="alert">{errorMessage}</p>
			{:else if users.length === 0}
				<p class="reaction-users-status">ユーザーはいません</p>
			{:else}
				{#each users as user (user.user_id)}
					<UserRow
						user={{
							id: user.user_id,
							username: user.username,
							display_name: user.display_name,
							avatar_url: user.avatar_url,
							bio: user.bio,
						}}
						followState={user.follow_state}
					/>
				{/each}
			{/if}
		</div>
	</div>
</Modal>

<style>
.reaction-users-card {
	display: flex;
	flex-direction: column;
	width: 100%;
	max-width: 560px;
	max-height: min(640px, 80vh);
	overflow: hidden;
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: var(--color-bg-card);
	box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
	/* 行（article）の中に置かれるので、行の指の形のカーソルを引き継がない */
	cursor: auto;
}
.reaction-users-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 8px 8px 8px 16px;
	border-bottom: 1px solid var(--color-border);
	color: var(--color-text);
	font-size: 15px;
}
.reaction-users-close {
	display: grid;
	place-items: center;
	width: 40px;
	height: 40px;
	border: 0;
	border-radius: var(--radius-sm);
	background: none;
	color: var(--color-text-muted);
	cursor: pointer;
}
.reaction-users-close:hover {
	background: var(--color-surface-hover);
	color: var(--color-text);
}
.reaction-users-panel {
	min-height: 160px;
	overflow-y: auto;
}
.reaction-users-status {
	margin: 0;
	padding: 40px 16px;
	color: var(--color-text-muted);
	font-size: 13px;
	text-align: center;
}
.reaction-users-error {
	color: var(--color-danger);
}
</style>
