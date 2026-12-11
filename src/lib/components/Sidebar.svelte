<script lang="ts">
import type { Session } from "@supabase/supabase-js";
import { visibleLiveRoomCards } from "#lib/live-rooms.ts";
import { minuteNow } from "#lib/minute-clock.svelte.ts";
import type { Database } from "#lib/supabase/database.types.ts";
import type { LinkedAccountSummary, LiveRoomCard } from "#lib/types.ts";
import { browser } from "$app/env";
import { goto, invalidateAll } from "$app/navigation";
import { navigating, page } from "$app/state";
import AnimeIcon from "./AnimeIcon.svelte";
import LiveRoomPickerModal from "./LiveRoomPickerModal.svelte";
import UserAvatar from "./UserAvatar.svelte";

type Profile = Database["public"]["Tables"]["profiles"]["Row"] | null;

interface Props {
	supabase: { auth: { signOut: () => Promise<unknown> } };
	session: Session | null;
	profile: Profile;
	unreadNotificationCount?: number;
	unreadReminderCount?: number;
	pendingReportsCount?: number;
	extraAccounts?: LinkedAccountSummary[];
	/** 初期設定の途中など。ロゴ・テーマ切り替え・アカウント（ログアウト）だけを出し、画面へのリンクは出さない */
	minimal?: boolean;
}

let {
	supabase,
	session,
	profile,
	unreadNotificationCount = 0,
	unreadReminderCount = 0,
	pendingReportsCount = 0,
	extraAccounts = [],
	minimal = false,
}: Props = $props();

// サイトのデータを保存させない設定のブラウザでは localStorage に触るだけで例外になる。
// 画面ごと落とさないよう、読めなければ今の見た目に合わせ、保存できなければその場だけ切り替える
function readStoredTheme(): string | null {
	try {
		return localStorage.getItem("theme");
	} catch {
		return null;
	}
}

let theme = $state(
	browser ? readStoredTheme() || document.documentElement.getAttribute("data-theme") || "dark" : "dark",
);

function toggleTheme() {
	theme = theme === "dark" ? "light" : "dark";
	document.documentElement.setAttribute("data-theme", theme);
	try {
		localStorage.setItem("theme", theme);
	} catch {
		// 保存できないブラウザでは、開いている間だけ切り替わる
	}
}

// スマホのヘッダーの「ライブ実況ルーム」。いま放送中のルームがあるときだけ、赤い点つきで出す
// （ホーム以外のページからの入口。ホームではタイムラインの上の帯にも出る）。
// 開く前に有無が要るので、ページを移るたびに読む（続けて移っても LIVE_ROOMS_REFRESH_MS に1回まで）
const LIVE_ROOMS_REFRESH_MS = 3 * 60 * 1000;
/** ヘッダーが出る幅（下の @media と同じ）。それより広い画面では読まない */
const MOBILE_HEADER_QUERY = "(max-width: 960px)";
let liveRoomModalOpen = $state(false);
let liveRoomsLoaded = $state<LiveRoomCard[]>([]);
let liveRoomsLoadedAt = 0;
let liveRoomsLoading = false;
const liveRooms = $derived(visibleLiveRoomCards(liveRoomsLoaded, minuteNow()));

async function loadLiveRooms() {
	if (liveRoomsLoading) return;
	liveRoomsLoading = true;
	liveRoomsLoadedAt = Date.now();
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 8000);
	try {
		const res = await fetch("/api/rooms/live", { signal: controller.signal });
		// 読めなかったときは、前に読めた分のまま（終わった放送は時刻で外れる）
		if (res.ok) liveRoomsLoaded = (await res.json()) as LiveRoomCard[];
	} catch {
		// 同上
	} finally {
		clearTimeout(timeout);
		liveRoomsLoading = false;
	}
}

$effect(() => {
	// ページを移るたびに確かめ直す
	void page.url.pathname;
	if (!browser || !session || minimal) return;
	if (!window.matchMedia(MOBILE_HEADER_QUERY).matches) return;
	if (Date.now() - liveRoomsLoadedAt < LIVE_ROOMS_REFRESH_MS) return;
	void loadLiveRooms();
});

function openLiveRoomPicker() {
	liveRoomModalOpen = true;
	// 一覧は読めている分をすぐ出し、裏で新しくする
	void loadLiveRooms();
}

function closeLiveRoomPicker() {
	liveRoomModalOpen = false;
}

const displayName = $derived(profile?.display_name || profile?.username || session?.user?.email?.split("@")[0] || "");

const notificationCount = $derived(unreadNotificationCount);
const activePath = $derived(navigating?.to?.url.pathname ?? page.url.pathname);

async function handleLogout() {
	menuOpen = false;
	mobileAccountMenuOpen = false;
	drawerOpen = false;
	await supabase.auth.signOut();
	await invalidateAll();
	await goto("/", { invalidateAll: true });
}

let isSwitching = $state(false);
let switchError = $state<string | null>(null);
let menuOpen = $state(false);
let drawerOpen = $state(false);
let mobileAccountMenuOpen = $state(false);

function closeDrawer() {
	drawerOpen = false;
	mobileAccountMenuOpen = false;
}

async function handleSwitch(userId: string) {
	if (isSwitching) return;
	isSwitching = true;
	switchError = null;
	menuOpen = false;
	mobileAccountMenuOpen = false;
	try {
		const res = await fetch("/api/account-switch", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ userId }),
		});
		if (!res.ok) {
			const text = await res.text();
			switchError = text.includes("REFRESH_EXPIRED")
				? "セッションが切れました。再度追加してください。"
				: "切り替えに失敗しました。";
			return;
		}
		await invalidateAll();
	} catch {
		switchError = "ネットワークエラーが発生しました。";
	} finally {
		isSwitching = false;
	}
}

function isActive(path: string): boolean {
	if (path === "/") return activePath === "/";
	return activePath.startsWith(path);
}
</script>

<!-- Mobile header (≤960px only) -->
<header class="mobile-header">
	<!-- svelte-ignore a11y_consider_explicit_label -->
	<button
		type="button"
		class="mobile-hamburger"
		onclick={() => (drawerOpen = true)}
		aria-label={session && unreadReminderCount > 0
			? "メニューを開く（放送前のお知らせがあります）"
			: "メニューを開く"}
	>
		<svg
			width="22"
			height="22"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<line x1="3" y1="6" x2="21" y2="6" />
			<line x1="3" y1="12" x2="21" y2="12" />
			<line x1="3" y1="18" x2="21" y2="18" />
		</svg>
		<!-- カレンダーはメニューの中にあるので、放送前のお知らせはメニューのボタンにも点で出す -->
		{#if session && unreadReminderCount > 0}
			<span class="mobile-hamburger-dot" aria-hidden="true"></span>
		{/if}
	</button>
	<!-- 初期設定の途中（minimal）は、押すと入力が消えて初期設定に戻されるだけなのでリンクにしない -->
	<svelte:element
		this={minimal ? "span" : "a"}
		href={minimal ? undefined : "/"}
		class="mobile-header-logo"
		aria-label={minimal ? undefined : "Anipolis ホーム"}
	>
		<span class="anipolis-logo-icon size-22" aria-hidden="true"></span>
		<span>Anipolis</span>
	</svelte:element>
	<div class="mobile-header-actions">
		{#if session && !minimal && liveRooms.length > 0}
			<button
				type="button"
				class="mobile-live-room-btn"
				onclick={openLiveRoomPicker}
				aria-haspopup="dialog"
				aria-label="ライブ実況ルーム（放送中 {liveRooms.length} 件）"
			>
				<span class="i-lucide-radio" aria-hidden="true"></span>
				<span class="mobile-live-room-dot" aria-hidden="true"></span>
			</button>
		{/if}
		<button
			type="button"
			class="mobile-theme-btn"
			onclick={toggleTheme}
			aria-label={theme === "dark" ? "ライトモードに切替" : "ダークモードに切替"}
		>
			{#if theme === "dark"}
				<svg
					width="20"
					height="20"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<circle cx="12" cy="12" r="5" />
					<line x1="12" y1="1" x2="12" y2="3" />
					<line x1="12" y1="21" x2="12" y2="23" />
					<line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
					<line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
					<line x1="1" y1="12" x2="3" y2="12" />
					<line x1="21" y1="12" x2="23" y2="12" />
					<line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
					<line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
				</svg>
			{:else}
				<svg
					width="20"
					height="20"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
				</svg>
			{/if}
		</button>
	</div>
</header>

<LiveRoomPickerModal open={liveRoomModalOpen} rooms={liveRooms} onclose={closeLiveRoomPicker} />

<!-- Mobile drawer backdrop -->
{#if drawerOpen}
	<button
		type="button"
		class="mobile-drawer-backdrop modal-click-target"
		tabindex="-1"
		aria-label="ナビゲーションを閉じる"
		onclick={closeDrawer}
	></button>
{/if}

<!-- Mobile drawer -->
<div class="mobile-drawer" class:open={drawerOpen} role="dialog" aria-modal="true" aria-label="ナビゲーション">
	<div class="mobile-drawer-header">
		{#if minimal}
			<span class="mobile-drawer-logo">
				<span class="anipolis-logo-icon size-22" aria-hidden="true"></span>
				<span>Anipolis</span>
			</span>
		{:else}
			<a href="/" class="mobile-drawer-logo" onclick={closeDrawer}>
				<span class="anipolis-logo-icon size-22" aria-hidden="true"></span>
				<span>Anipolis</span>
			</a>
		{/if}
		<!-- svelte-ignore a11y_consider_explicit_label -->
		<button type="button" class="mobile-drawer-close" onclick={closeDrawer} aria-label="メニューを閉じる">
			<svg
				width="22"
				height="22"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<line x1="18" y1="6" x2="6" y2="18" />
				<line x1="6" y1="6" x2="18" y2="18" />
			</svg>
		</button>
	</div>

	{#if !minimal}
		<nav class="mobile-drawer-nav">
			{#if session}
				{#if profile}
					<a
						href="/profile/{profile.username}"
						class="mobile-drawer-btn"
						class:active={isActive("/profile")}
						onclick={closeDrawer}
					>
						<svg
							width="20"
							height="20"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
							<circle cx="12" cy="7" r="4" />
						</svg>
						プロフィール
					</a>
				{/if}

				<a
					href="/schedule"
					class="mobile-drawer-btn"
					class:active={isActive("/schedule") || isActive("/events")}
					onclick={closeDrawer}
				>
					<svg
						width="20"
						height="20"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M8 2v4" />
						<path d="M16 2v4" />
						<rect width="18" height="18" x="3" y="4" rx="2" />
						<path d="M3 10h18" />
					</svg>
					カレンダー
					{#if unreadReminderCount > 0}
						<span class="mobile-drawer-dot" role="status" aria-label="放送前のお知らせがあります"></span>
					{/if}
				</a>

				<a
					href="/collections"
					class="mobile-drawer-btn"
					class:active={isActive("/collections")}
					onclick={closeDrawer}
				>
					<svg
						width="20"
						height="20"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path
							d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"
						/>
					</svg>
					コレクション
				</a>

				<a
					href="/exchange"
					class="mobile-drawer-btn"
					class:active={isActive("/exchange")}
					onclick={closeDrawer}
				>
					<svg
						width="20"
						height="20"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="m16 3 4 4-4 4" />
						<path d="M20 7H4" />
						<path d="m8 21-4-4 4-4" />
						<path d="M4 17h16" />
					</svg>
					アニメトレード
				</a>

				<a
					href="/settings"
					class="mobile-drawer-btn"
					class:active={isActive("/settings")}
					onclick={closeDrawer}
				>
					<svg
						width="20"
						height="20"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<circle cx="12" cy="12" r="3" />
						<path
							d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
						/>
					</svg>
					設定
				</a>

				{#if profile?.is_admin}
					<a href="/admin" class="mobile-drawer-btn" class:active={isActive("/admin")} onclick={closeDrawer}>
						<svg
							width="20"
							height="20"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
						</svg>
						Admin
						{#if pendingReportsCount > 0}
							<span class="mobile-drawer-badge"
								>{pendingReportsCount > 99 ? "99+" : pendingReportsCount}</span
							>
						{/if}
					</a>
				{/if}
			{/if}
		</nav>
	{/if}

	{#if session}
		<div class="mobile-drawer-footer">
			<button
				type="button"
				class="mobile-drawer-profile mobile-drawer-current-account mobile-drawer-account-toggle"
				class:active={mobileAccountMenuOpen}
				aria-label="アカウントメニュー"
				aria-haspopup="true"
				aria-expanded={mobileAccountMenuOpen}
				onclick={() => (mobileAccountMenuOpen = !mobileAccountMenuOpen)}
			>
				<UserAvatar src={profile?.avatar_url} username={displayName} size="sm" />
				<div class="mobile-drawer-profile-info">
					<span class="mobile-drawer-display">{displayName}</span>
					{#if profile}
						<span class="mobile-drawer-username">@{profile.username}</span>
					{/if}
				</div>
				<svg
					class="mobile-drawer-account-check"
					width="16"
					height="16"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2.5"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<polyline points="6 15 12 9 18 15" />
				</svg>
			</button>

			{#if mobileAccountMenuOpen}
				{#each extraAccounts as acct (acct.userId)}
					<button
						type="button"
						class="mobile-drawer-btn mobile-drawer-extra-account"
						onclick={() => {
							closeDrawer();
							handleSwitch(acct.userId);
						}}
						disabled={isSwitching}
					>
						<UserAvatar
							src={acct.profile.avatar_url}
							username={acct.profile.display_name || acct.profile.username}
							size="sm"
						/>
						<div class="mobile-drawer-profile-info">
							<span class="mobile-drawer-display"
								>{acct.profile.display_name || acct.profile.username}</span
							>
							<span class="mobile-drawer-username">@{acct.profile.username}</span>
						</div>
					</button>
				{/each}
				{#if extraAccounts.length < 2}
					<a href="/auth?mode=add_account" class="mobile-drawer-btn" onclick={closeDrawer}>
						<svg
							width="20"
							height="20"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
							<circle cx="12" cy="7" r="4" />
							<line x1="12" y1="14" x2="12" y2="20" />
							<line x1="9" y1="17" x2="15" y2="17" />
						</svg>
						アカウントを追加
					</a>
				{/if}
				<button type="button" class="mobile-drawer-btn mobile-drawer-danger" onclick={handleLogout}>
					<svg
						width="20"
						height="20"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
						<polyline points="16 17 21 12 16 7" />
						<line x1="21" y1="12" x2="9" y2="12" />
					</svg>
					ログアウト
				</button>
			{/if}
		</div>
	{:else}
		<div class="mobile-drawer-footer">
			<a href="/auth" class="mobile-drawer-btn mobile-drawer-accent" onclick={closeDrawer}>
				<svg
					width="20"
					height="20"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
					<polyline points="10 17 15 12 10 7" />
					<line x1="15" y1="12" x2="3" y2="12" />
				</svg>
				ログイン
			</a>
		</div>
	{/if}
</div>

<aside class="icon-sidebar">
	<svelte:element
		this={minimal ? "span" : "a"}
		href={minimal ? undefined : "/"}
		class="sidebar-logo"
		aria-label={minimal ? undefined : "Anipolis ホーム"}
		title="Anipolis"
	>
		<span class="anipolis-logo-icon size-28" aria-hidden="true"></span>
		<span class="sidebar-logo-text">Anipolis</span>
	</svelte:element>

	{#if !minimal}
		<nav class="sidebar-nav" aria-label="メインナビゲーション">
			<a href="/" class="sidebar-btn" class:active={isActive("/")} aria-label="ホーム" title="ホーム">
				<svg
					width="22"
					height="22"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
					<polyline points="9 22 9 12 15 12 15 22" />
				</svg>
				<span class="sidebar-btn-label">ホーム</span>
			</a>

			{#if session}
				<a href="/search" class="sidebar-btn" class:active={isActive("/search")} aria-label="検索" title="検索">
					<svg
						width="22"
						height="22"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<circle cx="11" cy="11" r="8" />
						<path d="m21 21-4.35-4.35" />
					</svg>
					<span class="sidebar-btn-label">検索</span>
				</a>
			{/if}

			{#if session}
				<a
					href="/notifications"
					class="sidebar-btn"
					class:active={isActive("/notifications")}
					aria-label={notificationCount > 0 ? `通知（未読${notificationCount}件）` : "通知"}
					title="通知"
				>
					<svg
						width="22"
						height="22"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
						<path d="M13.73 21a2 2 0 0 1-3.46 0" />
					</svg>
					{#if notificationCount > 0}
						<span class="sidebar-badge">{notificationCount > 99 ? "99+" : notificationCount}</span>
					{/if}
					<span class="sidebar-btn-label">通知</span>
				</a>
			{/if}

			<a href="/anime" class="sidebar-btn" class:active={isActive("/anime")} aria-label="アニメ" title="アニメ">
				<AnimeIcon />
				<span class="sidebar-btn-label">アニメ</span>
			</a>

			<a
				href="/schedule"
				class="sidebar-btn"
				class:active={isActive("/schedule") || isActive("/events")}
				aria-label="カレンダー"
				title="カレンダー"
			>
				<svg
					width="22"
					height="22"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M8 2v4" />
					<path d="M16 2v4" />
					<rect width="18" height="18" x="3" y="4" rx="2" />
					<path d="M3 10h18" />
				</svg>
				{#if unreadReminderCount > 0}
					<span class="sidebar-indicator" role="status" aria-label="放送前のお知らせがあります"></span>
				{/if}
				<span class="sidebar-btn-label">カレンダー</span>
			</a>

			{#if session}
				<a
					href="/mylist"
					class="sidebar-btn"
					class:active={isActive("/mylist")}
					aria-label="マイリスト"
					title="マイリスト"
				>
					<svg
						width="22"
						height="22"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M4 6h.01" />
						<path d="M4 12h.01" />
						<path d="M4 18h.01" />
						<path d="M8 6h12" />
						<path d="M8 12h12" />
						<path d="M8 18h12" />
					</svg>
					<span class="sidebar-btn-label">マイリスト</span>
				</a>

				<a
					href="/collections"
					class="sidebar-btn"
					class:active={isActive("/collections")}
					aria-label="コレクション"
					title="コレクション"
				>
					<svg
						width="22"
						height="22"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path
							d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"
						/>
					</svg>
					<span class="sidebar-btn-label">コレクション</span>
				</a>

				<a
					href="/exchange"
					class="sidebar-btn"
					class:active={isActive("/exchange")}
					aria-label="アニメトレード"
					title="アニメトレード"
				>
					<svg
						width="22"
						height="22"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
						class="icon-lines"
					>
						<path d="m16 3 4 4-4 4" />
						<path d="M20 7H4" />
						<path d="m8 21-4-4 4-4" />
						<path d="M4 17h16" />
					</svg>
					<span class="sidebar-btn-label">アニメトレード</span>
				</a>

				<a
					href="/settings"
					class="sidebar-btn"
					class:active={isActive("/settings")}
					aria-label="設定"
					title="設定"
				>
					<svg
						width="22"
						height="22"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<circle cx="12" cy="12" r="3" />
						<path
							d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
						/>
					</svg>
					<span class="sidebar-btn-label">設定</span>
				</a>

				{#if profile?.is_admin}
					<a
						href="/admin"
						class="sidebar-btn"
						class:active={isActive("/admin")}
						aria-label="Admin"
						title="Admin"
					>
						<svg
							width="22"
							height="22"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
						</svg>
						{#if pendingReportsCount > 0}
							<span class="sidebar-badge">{pendingReportsCount > 99 ? "99+" : pendingReportsCount}</span>
						{/if}
						<span class="sidebar-btn-label">Admin</span>
					</a>
				{/if}
			{/if}
		</nav>
	{/if}

	<div class="sidebar-bottom" class:is-pinned={minimal}>
		<button
			type="button"
			class="sidebar-btn"
			onclick={toggleTheme}
			aria-label="テーマ切替"
			title={theme === "dark" ? "ライトモードに切替" : "ダークモードに切替"}
		>
			{#if theme === "dark"}
				<svg
					width="20"
					height="20"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<circle cx="12" cy="12" r="5" />
					<line x1="12" y1="1" x2="12" y2="3" />
					<line x1="12" y1="21" x2="12" y2="23" />
					<line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
					<line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
					<line x1="1" y1="12" x2="3" y2="12" />
					<line x1="21" y1="12" x2="23" y2="12" />
					<line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
					<line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
				</svg>
			{:else}
				<svg
					width="20"
					height="20"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
				</svg>
			{/if}
			<span class="sidebar-btn-label">テーマ切り替え</span>
		</button>

		{#if session}
			{#if switchError}
				<p class="sidebar-switch-error">{switchError}</p>
			{/if}

			<div class="account-menu-wrapper">
				{#if menuOpen}
					<button
						type="button"
						class="account-menu-backdrop modal-click-target"
						tabindex="-1"
						aria-label="アカウントメニューを閉じる"
						onclick={() => (menuOpen = false)}
					></button>
					<div class="account-menu" role="menu">
						<!-- 現在ログイン中のアカウント（ハイライト表示） -->
						{#if profile}
							<div class="account-menu-section">
								<div
									class="account-menu-item account-menu-current"
									role="menuitem"
									aria-current="true"
									tabindex="-1"
								>
									<UserAvatar src={profile.avatar_url} username={displayName} size="sm" />
									<div class="account-menu-identity">
										<span class="account-menu-display">{displayName}</span>
										<span class="account-menu-username">@{profile.username}</span>
									</div>
									<svg
										class="account-menu-check"
										width="16"
										height="16"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-width="2.5"
										stroke-linecap="round"
										stroke-linejoin="round"
										aria-hidden="true"
									>
										<polyline points="20 6 9 17 4 12" />
									</svg>
								</div>
							</div>
						{/if}

						<!-- 連携アカウント -->
						{#if extraAccounts.length > 0}
							<div class="account-menu-divider"></div>
							<div class="account-menu-section">
								{#each extraAccounts as acct (acct.userId)}
									<button
										type="button"
										class="account-menu-item account-menu-account"
										role="menuitem"
										onclick={() => handleSwitch(acct.userId)}
										disabled={isSwitching}
									>
										<UserAvatar
											src={acct.profile.avatar_url}
											username={acct.profile.display_name ?? acct.profile.username}
											size="sm"
										/>
										<span>{acct.profile.display_name ?? acct.profile.username}</span>
									</button>
								{/each}
							</div>
						{/if}

						<!-- アカウント追加 -->
						{#if extraAccounts.length < 2}
							<div class="account-menu-divider"></div>
							<div class="account-menu-section">
								<a
									href="/auth?mode=add_account"
									class="account-menu-item"
									role="menuitem"
									onclick={() => (menuOpen = false)}
								>
									<svg
										width="16"
										height="16"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-width="2"
										stroke-linecap="round"
										stroke-linejoin="round"
										aria-hidden="true"
									>
										<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
										<circle cx="12" cy="7" r="4" />
										<line x1="12" y1="14" x2="12" y2="20" />
										<line x1="9" y1="17" x2="15" y2="17" />
									</svg>
									アカウントを追加
								</a>
							</div>
						{/if}

						<div class="account-menu-divider"></div>

						<!-- プロフィール -->
						<div class="account-menu-section">
							{#if profile}
								<a
									href="/profile/{profile.username}"
									class="account-menu-item"
									role="menuitem"
									onclick={() => (menuOpen = false)}
								>
									プロフィール
								</a>
							{/if}
						</div>

						<div class="account-menu-divider"></div>

						<!-- ログアウト -->
						<div class="account-menu-section">
							<button
								type="button"
								class="account-menu-item account-menu-danger"
								role="menuitem"
								onclick={handleLogout}
							>
								ログアウト
							</button>
						</div>
					</div>
				{/if}

				<button
					type="button"
					class="sidebar-btn sidebar-avatar"
					class:active={menuOpen}
					aria-label="アカウントメニュー"
					aria-haspopup="true"
					aria-expanded={menuOpen}
					onclick={() => (menuOpen = !menuOpen)}
				>
					<UserAvatar src={profile?.avatar_url} username={displayName} size="sm" />
					<span class="sidebar-btn-label">{displayName}</span>
				</button>
			</div>
		{:else}
			<a href="/auth" class="sidebar-btn accent" aria-label="ログイン" title="ログイン / アカウント作成">
				<svg
					width="22"
					height="22"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
					<polyline points="10 17 15 12 10 7" />
					<line x1="15" y1="12" x2="3" y2="12" />
				</svg>
				<span class="sidebar-btn-label">ログイン</span>
			</a>
		{/if}
	</div>
</aside>

<style>
/* --- Mobile header --- */
.mobile-header {
	display: none;
	position: fixed;
	top: 0;
	left: 0;
	right: 0;
	height: 52px;
	padding: 0 12px;
	background: var(--color-bg);
	border-bottom: 1px solid var(--color-border);
	z-index: 160;
	align-items: center;
	justify-content: space-between;
}

.mobile-hamburger,
.mobile-theme-btn,
.mobile-live-room-btn {
	position: relative;
	background: none;
	border: none;
	cursor: pointer;
	color: var(--color-text);
	padding: 8px;
	border-radius: var(--radius-sm);
	display: flex;
	align-items: center;
	justify-content: center;
}

.mobile-header-actions {
	display: flex;
	align-items: center;
	gap: 4px;
}

.mobile-live-room-btn .i-lucide-radio {
	width: 20px;
	height: 20px;
	font-size: 20px;
}

/* いま放送中のルームがあるしるし。ルームの「放送中」と同じ赤 */
.mobile-live-room-dot {
	position: absolute;
	top: 6px;
	right: 5px;
	width: 8px;
	height: 8px;
	border: 2px solid var(--color-bg);
	border-radius: 50%;
	corner-shape: round;
	background: var(--color-danger);
	box-sizing: content-box;
}

.mobile-header-logo {
	display: flex;
	align-items: center;
	gap: 8px;
	color: var(--color-text);
	text-decoration: none;
	font-size: 16px;
	font-weight: 700;
}

.anipolis-logo-icon {
	display: block;
	flex-shrink: 0;
	background: center / contain no-repeat var(--anipolis-logo-image);
}

.anipolis-logo-icon.size-22 {
	width: 22px;
	height: 22px;
}

.anipolis-logo-icon.size-28 {
	width: 28px;
	height: 28px;
}

/* --- Mobile drawer --- */
.mobile-drawer-backdrop {
	position: fixed;
	inset: 0;
	background: rgba(0, 0, 0, 0.5);
	z-index: 170;
}

.mobile-drawer {
	position: fixed;
	top: 0;
	left: 0;
	bottom: 0;
	width: 280px;
	background: var(--color-bg);
	border-right: 1px solid var(--color-border);
	z-index: 180;
	display: flex;
	flex-direction: column;
	transform: translateX(-100%);
	transition: transform 0.25s ease;
	overflow-y: auto;
	/* 端までスクロールしても後ろのページを動かさない（#599） */
	overscroll-behavior: contain;
}

.mobile-drawer.open {
	transform: translateX(0);
}

.mobile-drawer-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 12px 16px;
	border-bottom: 1px solid var(--color-border);
	flex-shrink: 0;
}

.mobile-drawer-logo {
	display: flex;
	align-items: center;
	gap: 8px;
	color: var(--color-text);
	text-decoration: none;
	font-size: 16px;
	font-weight: 700;
}

.mobile-drawer-close {
	background: none;
	border: none;
	cursor: pointer;
	color: var(--color-text-muted);
	padding: 6px;
	border-radius: var(--radius-sm);
	display: flex;
	align-items: center;
}

.mobile-drawer-nav {
	display: flex;
	flex-direction: column;
	padding: 8px 0;
	flex: 1;
}

.mobile-drawer-btn {
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 14px 20px;
	font-size: 15px;
	color: var(--color-text);
	text-decoration: none;
	background: none;
	border: none;
	cursor: pointer;
	font-family: inherit;
	text-align: left;
	width: 100%;
	transition: background 0.12s;
}

.mobile-drawer-btn:hover {
	background: var(--color-surface-hover, rgba(255, 255, 255, 0.04));
}

.mobile-drawer-btn.active {
	color: var(--color-accent);
	background: rgba(99, 102, 241, 0.08);
}

.mobile-hamburger {
	position: relative;
}

.mobile-hamburger-dot {
	position: absolute;
	top: 5px;
	right: 4px;
	width: 10px;
	height: 10px;
	border: 2px solid var(--color-bg);
	border-radius: 9999px;
	corner-shape: round;
	background: var(--color-accent);
	pointer-events: none;
}

.mobile-drawer-dot {
	margin-left: auto;
	width: 8px;
	height: 8px;
	border-radius: 9999px;
	corner-shape: round;
	background: var(--color-accent);
}

.mobile-drawer-badge {
	margin-left: auto;
	background: var(--color-danger, #ef4444);
	color: white;
	font-size: 11px;
	font-weight: 700;
	padding: 1px 6px;
	border-radius: 999px;
	corner-shape: round;
	min-width: 18px;
	text-align: center;
}

.mobile-drawer-footer {
	border-top: 1px solid var(--color-border);
	padding: 8px 0;
	flex-shrink: 0;
}

.mobile-drawer-profile {
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 12px 20px;
	text-decoration: none;
	color: var(--color-text);
}

.mobile-drawer-current-account {
	margin: 4px 8px;
	padding: 12px;
	border: 1px solid transparent;
	border-radius: var(--radius-sm);
	background: transparent;
}

.mobile-drawer-account-toggle {
	width: calc(100% - 16px);
	font-family: inherit;
	cursor: pointer;
	text-align: left;
}

.mobile-drawer-account-toggle.active {
	border-color: color-mix(in srgb, var(--color-accent) 34%, var(--color-border));
	background: color-mix(in srgb, var(--color-accent) 12%, transparent);
}

.mobile-drawer-profile-info {
	display: flex;
	flex-direction: column;
	min-width: 0;
	flex: 1;
}

.mobile-drawer-display {
	font-size: 14px;
	font-weight: 700;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.mobile-drawer-username {
	font-size: 12px;
	color: var(--color-text-muted);
}

.mobile-drawer-account-check {
	flex-shrink: 0;
	color: var(--color-accent);
	transition: transform 0.12s ease;
}

.mobile-drawer-account-toggle.active .mobile-drawer-account-check {
	transform: rotate(180deg);
}

.mobile-drawer-danger {
	color: var(--fg-danger, #e05353);
}

.mobile-drawer-extra-account {
	background: none;
	border: none;
	cursor: pointer;
	text-align: left;
}

.mobile-drawer-accent {
	color: var(--color-accent);
}

@media (max-width: 960px) {
	.mobile-header {
		display: flex;
	}

	.mobile-drawer {
		display: flex;
	}
}

/* --- Existing styles below --- */
.sidebar-switch-error {
	font-size: 0.78rem;
	color: var(--fg-danger, #e05353);
	padding: 4px 8px;
	margin: 0;
}

.account-menu-wrapper {
	position: relative;
}

.account-menu-backdrop {
	position: fixed;
	inset: 0;
	z-index: 99;
}

.account-menu {
	position: absolute;
	bottom: calc(100% + 8px);
	/* サイドバー（幅 208px、はみ出しを隠す）の中に収める。最小幅 220px だと右端が切れていた */
	left: 0;
	right: 0;
	z-index: 100;
	background: var(--surface, #1e293b);
	border: 1px solid var(--border, #334155);
	border-radius: var(--radius);
	box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
	overflow: hidden;
}

.account-menu-divider {
	height: 1px;
	background: var(--border, #334155);
	margin: 2px 0;
}

.account-menu-section {
	padding: 4px 0;
}

.account-menu-item {
	display: flex;
	align-items: center;
	gap: 10px;
	width: 100%;
	padding: 10px 16px;
	font-size: 0.9rem;
	color: var(--color-text);
	background: none;
	border: none;
	cursor: pointer;
	text-decoration: none;
	text-align: left;
	transition: background 0.12s;
	-webkit-tap-highlight-color: transparent;
}

.account-menu-item:hover,
.account-menu-item:focus {
	background: var(--color-surface-hover);
}

.account-menu-item:active {
	background: color-mix(in srgb, var(--color-accent) 14%, var(--color-surface));
}

.account-menu-item:focus {
	outline: none;
}

.account-menu-item:focus-visible {
	outline: 2px solid var(--color-accent);
	outline-offset: -3px;
}

.account-menu-current {
	background: var(--surface-active, rgba(99, 102, 241, 0.12));
	cursor: default;
}

.account-menu-current:hover {
	background: var(--surface-active, rgba(99, 102, 241, 0.12));
}

.account-menu-identity {
	display: flex;
	flex-direction: column;
	min-width: 0;
	flex: 1;
}

.account-menu-display {
	font-size: 0.9rem;
	font-weight: 700;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.account-menu-username {
	font-size: 0.8rem;
	color: var(--fg-muted, #64748b);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.account-menu-check {
	flex-shrink: 0;
	color: var(--accent, #6366f1);
}

.account-menu-account {
	gap: 10px;
}

.account-menu-danger {
	color: var(--fg-danger, #e05353);
}
</style>
