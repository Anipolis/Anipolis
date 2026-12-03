<script lang="ts">
import posthog from "posthog-js";
import { onMount, untrack } from "svelte";
import { recordNavigation } from "#lib/back-navigation.ts";
import AccountBoundary from "#lib/components/AccountBoundary.svelte";
import DevEnvBadge from "#lib/components/DevEnvBadge.svelte";
import MobileBottomNav from "#lib/components/MobileBottomNav.svelte";
import MobileSwipeNavigation from "#lib/components/MobileSwipeNavigation.svelte";
import RoomReminderToasts from "#lib/components/RoomReminderToasts.svelte";
import RouteNavigationSkeleton from "#lib/components/RouteNavigationSkeleton.svelte";
import Sidebar from "#lib/components/Sidebar.svelte";
import { navigationSkeletonPath } from "#lib/navigation-skeleton.ts";
import { type RoomReminder, unreadRoomReminderCount } from "#lib/room-reminders.ts";
import { isNoindexPath } from "#lib/seo.ts";
import { composeOpen } from "#lib/stores/compose.ts";
import { notificationCountsRefresh, roomReminders } from "#lib/stores/notifications.ts";
import { afterNavigate, invalidate } from "$app/navigation";
import { navigating, page } from "$app/state";
import type { LayoutProps } from "./$types";
import "virtual:uno.css";
import "@fontsource/zen-maru-gothic/400.css";
import "@fontsource/zen-maru-gothic/500.css";
import "@fontsource/zen-maru-gothic/700.css";
import "@fontsource/zen-maru-gothic/900.css";
import "../app.css";

let { data, children }: LayoutProps = $props();
let identifiedUserId: string | null = null;

// 認証済みの Supabase UUID を一度だけ識別子として使う。ログアウトとアカウント切替では
// PostHog の匿名状態に戻してから、次のユーザーのイベントを分離する。
$effect(() => {
	const user = data.user;
	if (!user) {
		if (identifiedUserId) {
			posthog.reset();
			identifiedUserId = null;
		}
		return;
	}

	if (identifiedUserId === user.id) return;
	if (identifiedUserId) posthog.reset();

	const personProperties: Record<string, string> = {};
	if (user.email) personProperties["email"] = user.email;
	if (data.profile?.username) personProperties["username"] = data.profile.username;
	if (data.profile?.display_name) personProperties["name"] = data.profile.display_name;
	posthog.identify(user.id, personProperties);
	identifiedUserId = user.id;
});

// 戻るボタン（BackLink）が直前のページへ戻ってよいかの判断に使う
afterNavigate((navigation) => recordNavigation(navigation.type));
let unreadNotificationCount = $state(0);
let reminderToasts = $state<ReturnType<typeof RoomReminderToasts>>();
// カレンダーの点は、まだ終わっていない放送前のお知らせのうち、カレンダーを開いて見ていないものがあるとき
const unreadReminderCount = $derived(unreadRoomReminderCount($roomReminders));
const onSchedulePage = $derived(page.url.pathname.startsWith("/schedule"));
let markingRemindersRead = false;
let pendingReportsCount = $state(0);
const roomScrollLocked = $derived(page.url.pathname.startsWith("/rooms/anime/"));
// 初期設定の途中は、押しても初期設定に戻されるだけの画面リンク（サイドバー・下のナビ）を出さない（#423）
const minimalChrome = $derived(page.url.pathname.startsWith("/onboarding"));
// 別ページへ移る遷移だけ遷移先のスケルトンに差し替える。クエリだけが変わる遷移
// （検索語・フィルター・タブ・ページ番号）でページをアンマウントすると入力欄やドロワーの
// 状態が失われ、1 文字ずつしか入力できなくなる（#292）
const navigationTargetPath = $derived(navigationSkeletonPath(navigating));
// すぐ終わる遷移でスケルトンが一瞬だけ挟まるとチラつくので、少し待ってから差し替える。
// 待つ間は元のページを残す（サイドバーの選択状態は遷移先へ先に切り替わる）
const NAVIGATION_SKELETON_DELAY_MS = 200;
let navigationSkeletonDelayElapsed = $state(false);
const showNavigationSkeleton = $derived(navigationTargetPath !== null && navigationSkeletonDelayElapsed);

$effect(() => {
	if (!navigationTargetPath) {
		navigationSkeletonDelayElapsed = false;
		return;
	}
	const timer = setTimeout(() => {
		navigationSkeletonDelayElapsed = true;
	}, NAVIGATION_SKELETON_DELAY_MS);
	return () => clearTimeout(timer);
});

// 下までスクロールした状態でスケルトンに差し替えると、短いスケルトンの末尾だけが見えてしまう
$effect(() => {
	if (showNavigationSkeleton) window.scrollTo({ top: 0 });
});

async function refreshNotificationCounts() {
	if (!data.session) {
		unreadNotificationCount = 0;
		receiveRoomReminders([]);
		return;
	}

	// 読んでいる間にアカウントを切り替えたら、前のアカウントの結果は捨てる
	// （AccountBoundary が作り直すのはページだけで、layout とお知らせのストアは残る）
	const userId = data.user?.id;
	const response = await fetch("/api/notifications/unread-counts");
	if (!response.ok) return;
	const counts = (await response.json()) as {
		unreadNotificationCount?: number;
		roomReminders?: RoomReminder[];
	};
	if (data.user?.id !== userId) return;
	unreadNotificationCount = counts.unreadNotificationCount ?? 0;
	receiveRoomReminders(counts.roomReminders ?? []);
}

// 鳴ったばかりのお知らせを小さく出してから一覧に入れる（カレンダーを開いていると、そのあとすぐ既読になる）
function receiveRoomReminders(next: RoomReminder[]) {
	reminderToasts?.notify(next);
	roomReminders.set(next);
}

// カレンダーを開いている間に未読のお知らせがあれば既読にする（点を消す）
$effect(() => {
	if (!onSchedulePage || unreadReminderCount === 0 || markingRemindersRead) return;
	markingRemindersRead = true;
	const userId = untrack(() => data.user?.id);
	void fetch("/api/notifications/read", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ category: "room" }),
	})
		.then((response) => {
			if (!response.ok || data.user?.id !== userId) return;
			roomReminders.update((list) => list.map((reminder) => ({ ...reminder, read: true })));
		})
		.catch(() => {
			// 失敗したら点を残す（次に読み直したときにもう一度試す）
		})
		.finally(() => {
			markingRemindersRead = false;
		});
});

$effect(() => {
	let active = true;
	void Promise.resolve(data.unreadNotificationCount ?? 0).then((count) => {
		if (active) unreadNotificationCount = count;
	});
	void Promise.resolve(data.roomReminders ?? []).then((list) => {
		if (active) receiveRoomReminders(list);
	});
	void Promise.resolve(data.pendingReportsCount ?? 0).then((count) => {
		if (active) pendingReportsCount = count;
	});
	return () => {
		active = false;
	};
});

// 通知ページが既読化した直後にバッジを更新する（30秒ポーリングを待たない）
$effect(() => {
	if ($notificationCountsRefresh === 0) return;
	void untrack(() => refreshNotificationCounts());
});

$effect.pre(() => {
	const root = document.documentElement;
	root.classList.toggle("room-scroll-lock", roomScrollLocked);
	return () => {
		root.classList.remove("room-scroll-lock");
	};
});

onMount(() => {
	const {
		data: { subscription },
	} = data.supabase.auth.onAuthStateChange((_event, newSession) => {
		// サーバー側が把握しているセッションと食い違ったときだけ再取得する。
		// ガードがないと毎ページロードの INITIAL_SESSION でも layout server load が
		// 走り、プロフィール等を無駄に再取得してしまう。
		if (newSession?.access_token !== data.session?.access_token) {
			invalidate("supabase:auth");
		}
	});
	const notificationInterval = setInterval(() => {
		void refreshNotificationCounts();
	}, 30_000);
	return () => {
		subscription.unsubscribe();
		clearInterval(notificationInterval);
	};
});

// FAB: open compose modal on the timeline.
function handleFabClick() {
	composeOpen.set(true);
}
</script>

<svelte:head>
	<!-- ページごとの説明・カードは SeoMeta（共有用のメタ、#271）で出す -->
	<meta property="og:site_name" content="Anipolis">
	<meta property="og:locale" content="ja_JP">
	{#if isNoindexPath(page.url.pathname)}
		<meta name="robots" content="noindex">
	{/if}
</svelte:head>

<div class="app-layout">
	<Sidebar
		supabase={data.supabase}
		session={data.session}
		profile={data.profile}
		{unreadNotificationCount}
		{unreadReminderCount}
		{pendingReportsCount}
		extraAccounts={data.extraAccounts}
		minimal={minimalChrome}
	/>
	<main class="app-main" id="main-content" tabindex="-1">
		{#if showNavigationSkeleton && navigationTargetPath}
			<RouteNavigationSkeleton pathname={navigationTargetPath} />
		{:else}
			<!-- アカウント切替（ユーザーが変わる再読み込み）ではページを作り直し、前のアカウントの状態を持ち越さない（#298） -->
			<AccountBoundary userId={data.user?.id}> {@render children()} </AccountBoundary>
		{/if}
	</main>
</div>

{#if !minimalChrome}
	<MobileBottomNav session={data.session} {unreadNotificationCount} {unreadReminderCount} />
{/if}
<DevEnvBadge />
<!-- アカウントを切り替えたら作り直し、前のアカウントのお知らせ（表示中・待機中）を持ち越さない -->
{#key data.user?.id}
	<RoomReminderToasts bind:this={reminderToasts} />
{/key}
<MobileSwipeNavigation session={data.session} />

<!-- FAB: compose post (mobile only) -->
{#if data.session && page.url.pathname === "/"}
	<button type="button" class="mobile-fab" onclick={handleFabClick} aria-label="投稿する">
		<svg
			width="24"
			height="24"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
			<path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
		</svg>
	</button>
{/if}

<style>
.mobile-fab {
	display: none;
	position: fixed;
	bottom: 72px;
	right: 16px;
	width: 56px;
	height: 56px;
	border-radius: 50%;
	corner-shape: round;
	background: var(--color-accent);
	color: white;
	border: none;
	cursor: pointer;
	align-items: center;
	justify-content: center;
	box-shadow: 0 4px 16px rgba(99, 102, 241, 0.45);
	z-index: 140;
	transition:
		transform 0.15s,
		box-shadow 0.15s;
}

.mobile-fab:hover {
	transform: scale(1.05);
	box-shadow: 0 6px 20px rgba(99, 102, 241, 0.55);
}

@media (max-width: 960px) {
	.mobile-fab {
		display: flex;
	}
}
</style>
