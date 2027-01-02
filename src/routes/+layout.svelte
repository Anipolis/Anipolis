<script lang="ts">
import { onMount, untrack } from "svelte";
import { analyticsRegion, identifyUser, initAnalytics } from "#lib/analytics.ts";
import {
	clearAnimeListCache,
	clearAnimeListCacheOnReturn,
	clearAnimeListCacheOnSubmit,
	isAnimeListCacheArea,
} from "#lib/anime-list-cache.ts";
import { recordNavigation } from "#lib/back-navigation.ts";
import AccountBoundary from "#lib/components/AccountBoundary.svelte";
import DevEnvBadge from "#lib/components/DevEnvBadge.svelte";
import MobileBottomNav from "#lib/components/MobileBottomNav.svelte";
import MobileSwipeNavigation from "#lib/components/MobileSwipeNavigation.svelte";
import RoomReminderToasts from "#lib/components/RoomReminderToasts.svelte";
import RouteNavigationSkeleton from "#lib/components/RouteNavigationSkeleton.svelte";
import Sidebar from "#lib/components/Sidebar.svelte";
import { MFA_REQUIRED_CODE } from "#lib/mfa-required.ts";
import { isSamePageRefresh, navigationSkeletonPath } from "#lib/navigation-skeleton.ts";
import { type RoomReminder, unreadRoomReminderCount } from "#lib/room-reminders.ts";
import { isNoindexPath } from "#lib/seo.ts";
import { composeOpen } from "#lib/stores/compose.ts";
import { notificationCountsRefresh, roomReminders } from "#lib/stores/notifications.ts";
import { installVisualViewportHeight } from "#lib/visual-viewport.ts";
import { PUBLIC_POSTHOG_KEY, PUBLIC_POSTHOG_REGION } from "$app/env/public";
import { afterNavigate, invalidate, invalidateAll } from "$app/navigation";
import { navigating, page } from "$app/state";
import type { LayoutProps } from "./$types";
import "virtual:uno.css";
import "@fontsource/zen-maru-gothic/400.css";
import "@fontsource/zen-maru-gothic/500.css";
import "@fontsource/zen-maru-gothic/700.css";
import "@fontsource/zen-maru-gothic/900.css";
import "../app.css";

let { data, children }: LayoutProps = $props();

// 戻るボタン（BackLink）が直前のページへ戻ってよいかの判断に使う
afterNavigate((navigation) => recordNavigation(navigation.type));
// 作品一覧のキャッシュにはマイリストの状態（話数も）が入る。/anime の外では実況で話数が進む・ブロックするなど
// マイリストやランキングが変わりうるので捨てる
afterNavigate(({ to }) => {
	if (to && !isAnimeListCacheArea(to.url.pathname)) clearAnimeListCache();
});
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

// 同じページのままクエリだけが変わる遷移（タブ・週送り・ページ送りなど）はページを残すので、
// 代わりに画面の上に細い読み込みバーを出し、押したのに無反応に見えないようにする（#297）。
// すぐ終わる遷移ではチラつかないよう、少し待ってから出す
const samePageRefreshing = $derived(isSamePageRefresh(navigating, page.url.pathname));
const SAME_PAGE_PROGRESS_DELAY_MS = 150;
let samePageProgressDelayElapsed = $state(false);
const showSamePageProgress = $derived(samePageRefreshing && samePageProgressDelayElapsed);

$effect(() => {
	if (!samePageRefreshing) {
		samePageProgressDelayElapsed = false;
		return;
	}
	const timer = setTimeout(() => {
		samePageProgressDelayElapsed = true;
	}, SAME_PAGE_PROGRESS_DELAY_MS);
	return () => clearTimeout(timer);
});

async function refreshNotificationCounts() {
	// 二段階認証のコード待ちの間は、API が断るので取りに行かない
	if (!data.session || data.mfaPending) {
		unreadNotificationCount = 0;
		receiveRoomReminders([]);
		return;
	}

	// 読んでいる間にアカウントを切り替えたら、前のアカウントの結果は捨てる
	// （AccountBoundary が作り直すのはページだけで、layout とお知らせのストアは残る）
	const userId = data.user?.id;
	let counts: { unreadNotificationCount?: number; roomReminders?: RoomReminder[] };
	try {
		const response = await fetch("/api/notifications/unread-counts");
		if (!response.ok) {
			// 同じブラウザの別のタブでログインし直すと、このタブもコード待ちのログインになる。
			// 読み込み直すと hooks がコード入力の画面へ回す（規約などの画面では mfaPending が立ち、次から取りに行かない）
			const body: { code?: unknown } | null =
				response.status === 403 ? await response.json().catch(() => null) : null;
			if (body?.code === MFA_REQUIRED_CODE) await invalidateAll();
			return;
		}
		counts = await response.json();
	} catch {
		// 通信できないとき（オフラインなど）は今の表示のままにして、次の回で取り直す
		return;
	}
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

// 利用状況の計測（PostHog）。鍵が無い環境では何もしない。人はユーザー ID だけで結び付ける
$effect(() => {
	identifyUser(data.user?.id ?? null);
});

// キーボードを除いた見えている高さを CSS に渡す（スマホの全画面の作品選びが、キーボードの上に収まるように）
onMount(() => installVisualViewportHeight());

onMount(() => {
	initAnalytics({ key: PUBLIC_POSTHOG_KEY, region: analyticsRegion(PUBLIC_POSTHOG_REGION) });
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
	// 裏に回したタブでは取らず、戻ってきたときに取り直す
	const notificationInterval = setInterval(() => {
		if (document.visibilityState === "hidden") return;
		void refreshNotificationCounts();
	}, 30_000);
	const refreshWhenVisible = () => {
		if (document.visibilityState === "visible") void refreshNotificationCounts();
	};
	document.addEventListener("visibilitychange", refreshWhenVisible);
	return () => {
		subscription.unsubscribe();
		clearInterval(notificationInterval);
		document.removeEventListener("visibilitychange", refreshWhenVisible);
	};
});

// FAB: open compose modal on the timeline.
function handleFabClick() {
	composeOpen.set(true);
}
</script>

<svelte:document onsubmitcapture={clearAnimeListCacheOnSubmit} onvisibilitychange={clearAnimeListCacheOnReturn} />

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
	{#if showSamePageProgress}
		<div class="navigation-progress" role="progressbar" aria-label="読み込み中"></div>
	{/if}
	<main class="app-main" id="main-content" tabindex="-1" aria-busy={showSamePageProgress || undefined}>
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
.navigation-progress {
	position: fixed;
	top: 0;
	left: 0;
	right: 0;
	z-index: 10001;
	height: 3px;
	overflow: hidden;
	pointer-events: none;
}
.navigation-progress::before {
	content: "";
	position: absolute;
	inset: 0;
	width: 40%;
	background: var(--color-accent);
	animation: navigation-progress-slide 1s ease-in-out infinite;
}
@keyframes navigation-progress-slide {
	from {
		transform: translateX(-100%);
	}
	to {
		transform: translateX(250%);
	}
}
@media (prefers-reduced-motion: reduce) {
	/* 動かさず、全幅の薄いバーで読み込み中を示す */
	.navigation-progress::before {
		width: 100%;
		opacity: 0.6;
		animation: none;
	}
}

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
	color: var(--color-on-accent);
	border: none;
	cursor: pointer;
	align-items: center;
	justify-content: center;
	/* 画面の上に浮くので、色のない影だけを付ける。ホバーは色を一段変えるだけで、動かさない（ux-guidelines、#604） */
	box-shadow: 0 2px 8px rgb(0 0 0 / 0.24);
	z-index: 140;
	transition: background 0.15s;
}

.mobile-fab:hover {
	background: var(--color-accent-hover);
}

@media (max-width: 960px) {
	.mobile-fab {
		display: flex;
	}
}
</style>
