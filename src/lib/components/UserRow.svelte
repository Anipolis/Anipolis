<script lang="ts">
import type { Snippet } from "svelte";
import type { FollowState } from "#lib/types.ts";
import FollowButton from "./FollowButton.svelte";
import UserAvatar from "./UserAvatar.svelte";

/**
 * 人の一覧の1行（フォロワー・フォロー中、検索、いいね・リポストした人、作品を登録している人）。
 * アイコン・名前・@ID・自己紹介（2行まで）と、右に「フォローする」ボタン。
 * 行全体が押せてプロフィールへ行く（名前のリンクの押せる範囲を行いっぱいに広げる。行に onclick は付けない）
 */
interface Props {
	user: {
		id: string;
		username: string;
		display_name: string | null;
		avatar_url: string | null;
		bio?: string | null | undefined;
	};
	/** 見ている人から見た関係。null・未指定ならボタンを出さない（自分自身、ログインしていない、関係を読めなかった） */
	followState?: FollowState | null | undefined;
	/** @ID の横に添える短い情報（作品の一覧の視聴状況・スコアなど） */
	meta?: Snippet;
}

let { user, followState = null, meta }: Props = $props();

const name = $derived(user.display_name || user.username);
// 自己紹介の改行は詰めて、2行に収める
const bio = $derived(user.bio?.replace(/\s+/g, " ").trim() ?? "");
</script>

<div class="user-row">
	<span class="user-row-avatar">
		<UserAvatar src={user.avatar_url} username={user.username} displayName={user.display_name} size="md" />
	</span>
	<div class="user-row-body">
		<div class="user-row-head">
			<div class="user-row-names">
				<a href="/profile/{user.username}" class="user-row-link">{name}</a>
				<span class="user-row-handle">
					<span class="user-row-username">@{user.username}</span>
					{#if meta}
						<span class="user-row-meta">{@render meta()}</span>
					{/if}
				</span>
			</div>
			{#if followState}
				<span class="user-row-follow">
					<FollowButton targetId={user.id} {name} state={followState} />
				</span>
			{/if}
		</div>
		{#if bio}
			<p class="user-row-bio">{bio}</p>
		{/if}
	</div>
</div>

<style>
.user-row {
	position: relative;
	display: flex;
	gap: 12px;
	padding: 12px;
	border-bottom: 1px solid var(--color-border);
	isolation: isolate;
}
.user-row:hover {
	background: var(--color-surface-hover);
}
.user-row-avatar {
	flex-shrink: 0;
}
.user-row-body {
	display: flex;
	flex: 1;
	flex-direction: column;
	gap: 4px;
	min-width: 0;
}
.user-row-head {
	display: flex;
	align-items: center;
	gap: 12px;
}
.user-row-names {
	display: flex;
	flex: 1;
	flex-direction: column;
	min-width: 0;
}
/* 太さ・大きさはタイムラインの行の名前と同じ（15px・700） */
.user-row-link {
	overflow: hidden;
	color: var(--color-text);
	font-size: 15px;
	font-weight: 700;
	line-height: 1.4;
	text-decoration: none;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.user-row-link:hover {
	color: var(--color-text);
	text-decoration: none;
}
/* 押せる範囲を行いっぱいに広げる */
.user-row-link::after {
	position: absolute;
	inset: 0;
	z-index: 0;
	content: "";
}
.user-row-link:focus-visible {
	outline: none;
}
.user-row-link:focus-visible::after {
	outline: 2px solid var(--color-accent);
	outline-offset: -2px;
}
.user-row-handle {
	display: flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
	color: var(--color-text-muted);
	font-size: 13px;
	font-weight: 400;
	line-height: 1.4;
}
.user-row-username {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.user-row-meta {
	display: inline-flex;
	flex-shrink: 0;
	align-items: center;
	gap: 8px;
}
/* ボタンは、行いっぱいに広げたリンクの上に出す */
.user-row-follow {
	position: relative;
	z-index: 1;
	flex: none;
}
/* 本文と同じ 15px・400・行間 1.6 */
.user-row-bio {
	display: -webkit-box;
	margin: 0;
	overflow: hidden;
	color: var(--color-text);
	font-size: 15px;
	font-weight: 400;
	line-height: 1.6;
	overflow-wrap: anywhere;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	line-clamp: 2;
}
</style>
