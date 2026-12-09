<script lang="ts">
import type { Snippet } from "svelte";
import { onDestroy, onMount, tick, untrack } from "svelte";
import { timelineScroll } from "#lib/actions/timelineScroll.ts";
import { canRenderAnimeOg } from "#lib/anime-og.ts";
import LiveRoomPostCard from "#lib/components/LiveRoomPostCard.svelte";
import RoomComposer from "#lib/components/room/RoomComposer.svelte";
import RoomConnectionStatus from "#lib/components/room/RoomConnectionStatus.svelte";
import { RoomLiveFeed } from "#lib/components/room/room-live-feed.svelte.ts";
import SeoMeta from "#lib/components/SeoMeta.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";
import { airingAt, airingHeading, airingOnAirAt, episodeRoomPath, formatAiringTime } from "#lib/episode-room.ts";
import { installRoomKeyboardTracking } from "#lib/room-keyboard.ts";
import { comparePostsAsc } from "#lib/room-live-sync.ts";
import { roomStatus, roomTimerLabel } from "#lib/room-timer.ts";
import { type RoomVisit, startRoomVisit } from "#lib/room-visit-analytics.ts";
import type { LiveRoomActionData, LiveRoomData } from "#lib/types/live-room.ts";
import type { Post, RoomAiring } from "#lib/types.ts";
import { isPostContinuation } from "#lib/utils/post-presentation.ts";
import { ROOM_LIVE_POLL_INTERVAL_MS } from "#lib/utils/room-connection.ts";
import { invalidateAll } from "$app/navigation";

/**
 * 実況ルームの画面（話数ルーム・作品ルーム・放送ルーム・イベントルーム共通）。
 * 投稿の一覧とライブ更新は RoomLiveFeed、投稿欄は RoomComposer、接続状態は RoomConnectionStatus に任せ、
 * ここは画面の組み立てと、最新への追従・放送枠への移動などのスクロールを受け持つ
 */
let { data, form, headerActions }: { data: LiveRoomData; form: LiveRoomActionData; headerActions?: Snippet } = $props();

type PostOrder = "oldest" | "newest";

let now = $state(Date.now());
let intervalId: ReturnType<typeof setInterval>;
let composer: ReturnType<typeof RoomComposer> | undefined = $state();
let postListEl: HTMLElement | null = $state(null);
let mounted = $state(false);
let postOrder = $state<PostOrder>("oldest");
let knownPostIds = new Set<string>();
let isFollowingLatest = $state(true);
let unreadNewPostCount = $state(0);
/** 放送中の枠の最初の投稿が一覧の外にあるか（「ライブ開始地点へ」を出すか） */
let liveStartOffscreen = $state(false);
// 滞在の計測（入った・投稿した・出た）。送り方は room-visit-analytics.ts に任せる
let roomVisit: RoomVisit | undefined;
let removeKeyboardTracking: (() => void) | undefined;

const feed = new RoomLiveFeed(() => data);

const latestEdgeThreshold = 80;
const scheduledMs = $derived(new Date(data.room.scheduled_at).getTime());
const openMs = $derived(new Date(data.room.posting_opens_at).getTime());
const closeMs = $derived(new Date(data.room.posting_closes_at).getTime());
const openLeadMinutes = $derived(Math.round((scheduledMs - openMs) / (60 * 1000)));
const isGlobalLobby = $derived(data.room.kind === "global");
// 話数ルーム（153）: 投稿の期限が無く、放送枠はルームの中の区切り
const isEpisodeRoom = $derived(data.room.kind === "episode_room");
const airings = $derived<RoomAiring[]>(data.room.airings ?? []);
/** いま放送中（開場から放送の終わりまで）の放送枠（話数ルームだけ）。放送後の感想受付の時間は含めない */
const liveAiring = $derived(isEpisodeRoom ? airingOnAirAt(airings, now) : null);
/** 放送枠の見出しは、枠が2つ以上あるときだけ区切りとして出す（1つなら上のバーと右のカードで足りる） */
const showAiringHeadings = $derived(isEpisodeRoom && airings.length > 1);
// 話数ルームは放送時間外も開いたままなので、放送枠の外ではポーリングの間隔を延ばす（Realtime は続ける）
const EPISODE_ROOM_IDLE_POLL_MS = 60_000;
const livePollIntervalMs = $derived(
	isEpisodeRoom && !liveAiring ? EPISODE_ROOM_IDLE_POLL_MS : ROOM_LIVE_POLL_INTERVAL_MS,
);
const status = $derived(roomStatus(now, openMs, closeMs));
/** 放送が始まっている（開場前の待ち時間ではない）。上のバーに電波の記号を出す */
const onAir = $derived(status === "open" && liveAiring != null && now >= Date.parse(liveAiring.scheduled_at));
const timerLabel = $derived(
	roomTimerLabel({
		kind: data.room.kind,
		now,
		openMs,
		scheduledMs,
		closeMs,
		opensAtKnown: data.room.opens_at_known ?? false,
		liveAiring,
	}),
);
const roomNameLabel = $derived(
	data.anime && data.room.title.startsWith(data.anime.title)
		? data.room.title.slice(data.anime.title.length).trim()
		: data.room.title,
);
// 共有したときのカード（#271）。作品のルームは作品ページと同じカード（/og/anime/[id]）を使い、
// © の無いカバーの作品・作品の無いイベントは既定の画像にする
const ogDescription = $derived(
	data.anime
		? `${data.anime.title}の${roomNameLabel || "ルーム"}。放送に合わせて、みんなで実況しよう。`
		: `${data.room.title}。Anipolis で、みんなで実況しよう。`,
);
const ogImage = $derived(data.anime && canRenderAnimeOg(data.anime) ? `/og/anime/${data.anime.id}` : null);
const displayedPosts = $derived(
	postOrder === "oldest" ? feed.allPosts : [...feed.allPosts].sort((a, b) => comparePostsAsc(b, a)),
);
const postCountLabel = $derived(feed.postCount.toLocaleString("ja-JP"));
const showLatestJumpButton = $derived(status === "open" && (!isFollowingLatest || unreadNewPostCount > 0));
const episodeNeighbors = $derived(isEpisodeRoom && data.anime ? (data.room.episode_neighbors ?? null) : null);
const hasEpisodeNav = $derived(
	episodeNeighbors != null && (episodeNeighbors.prev != null || episodeNeighbors.next != null),
);
/** 右のカードに放送の日時を出すか。出すときは、上のバーと重なるルーム名（「第10話」など）は出さない */
const showSummaryDate = $derived(!isGlobalLobby && (!isEpisodeRoom || airings.length > 0));
/** 上のバーに出す状態の文言があるか（放送していない話数ルームは空） */
const showTimer = $derived(!isGlobalLobby && status !== "ended" && timerLabel !== "");

/** 投稿が成功したとき（投稿欄が「投稿中」のまま待つ） */
async function handleComposerPosted() {
	roomVisit?.posted();
	// 最初の投稿でルームができたときは、ルームの ID から読み直す
	if (!data.room.session_id) await invalidateAll();
	// 自分の投稿は最新の位置で見せる（上の方を読んでいても最新へ戻す）
	isFollowingLatest = true;
	unreadNewPostCount = 0;
	// 自分の投稿は、ライブ更新と同じ差分APIで反映する（invalidateAll は load 全体の再実行で重い）
	void feed.fetchNewPosts();
}

function handleOnline() {
	feed.dispatch({ type: "online" });
	// 回線復帰時は Realtime の再参加を待たずに差分を取りに行く
	if (status === "open") feed.catchUp();
}

function handleOffline() {
	feed.dispatch({ type: "offline" });
}

function handleVisibilityChange() {
	// バックグラウンドから戻ったとき、止まっていたポーリングを待たずに追いつく
	if (document.visibilityState === "visible" && status === "open") feed.catchUp();
}

onMount(() => {
	removeKeyboardTracking = installRoomKeyboardTracking();
	mounted = true;
	knownPostIds = new Set(feed.allPosts.map((post) => post.id));
	intervalId = setInterval(() => {
		now = Date.now();
	}, 1000);
	const initialAiring = airings.find((airing) => airing.id === data.room.initial_airing_id) ?? null;
	if (isEpisodeRoom && (initialAiring || !liveAiring)) {
		// 話数ルームは、放送中でなければ最初から（?airing= があればその放送枠から）読ませる
		isFollowingLatest = false;
		void scrollToAiring(initialAiring).then(() => {
			// 最初から読んでいても、投稿が少なく最新まで見えていれば「最新へ」は出さない
			isFollowingLatest = isNearLatestEdge();
			return composer?.focus({ preventScroll: true });
		});
	} else if (status === "open" && data.posts.length > 0) {
		void focusLatestPost().then(() => composer?.focus({ preventScroll: true }));
	} else {
		void composer?.focus();
	}
	window.addEventListener("online", handleOnline);
	window.addEventListener("offline", handleOffline);
	document.addEventListener("visibilitychange", handleVisibilityChange);
	if (!navigator.onLine) feed.dispatch({ type: "offline" });
	roomVisit = startRoomVisit({
		room_kind: data.room.kind,
		room_id: data.room.session_id || null,
		anime_id: data.anime?.id ?? null,
		episode_number: data.room.episode_number ?? null,
		on_air: liveAiring != null,
	});
});

onDestroy(() => {
	removeKeyboardTracking?.();
	clearInterval(intervalId);
	roomVisit?.end();
	if (typeof window !== "undefined") {
		window.removeEventListener("online", handleOnline);
		window.removeEventListener("offline", handleOffline);
		document.removeEventListener("visibilitychange", handleVisibilityChange);
	}
});

// load をやり直したら（自分で投稿を削除した直後など）、表示中の投稿を確かめ直す（#347）。
// ライブ受信分は load の結果に含まれないので、削除してもそのままでは画面に残るため。
// 最新ページが置き換わっても、前のページの古い側は残して「前の投稿を読み込む」の境界と連続させる（#390）
$effect(() => {
	const base = data.posts;
	untrack(() => feed.syncBasePosts(base));
	if (!mounted) return;
	untrack(() => void feed.resyncPostStates());
});

// load をやり直すと（room は毎回新しいオブジェクト）、数え直した件数に新着も含まれるので数え直しに合わせる
$effect(() => {
	void data.room;
	untrack(() => feed.resetCount());
});

$effect(() => {
	if (!mounted || status !== "open") return;
	const freshCount = feed.allPosts.filter((post) => !knownPostIds.has(post.id)).length;
	knownPostIds = new Set(feed.allPosts.map((post) => post.id));
	if (freshCount === 0) return;
	if (isFollowingLatest) {
		unreadNewPostCount = 0;
		void focusLatestPost();
	} else {
		unreadNewPostCount += freshCount;
	}
});

// ルームがまだ無い話を開いている間に、ほかの人の最初の投稿でルームができたら読み直して、ライブ更新に移る。
// 投稿の Realtime はルームの ID で絞るので、できるまでは低頻度で確かめる
$effect(() => {
	const animeId = data.anime?.id;
	const episodeNumber = data.room.episode_number;
	if (!mounted || status !== "open" || data.room.session_id || !isEpisodeRoom) return;
	if (animeId == null || episodeNumber == null) return;
	const pollId = setInterval(async () => {
		const { data: found } = await data.supabase
			.from("episode_rooms")
			.select("id")
			.eq("anime_id", Number(animeId))
			.eq("kind", "episode")
			.eq("episode_number", episodeNumber)
			.maybeSingle();
		if (found) await invalidateAll();
	}, EPISODE_ROOM_IDLE_POLL_MS);
	return () => clearInterval(pollId);
});

// 受付中はライブ更新: Realtime の INSERT を購読し、受信をトリガーに差分APIを叩く。
// realtimeGeneration の更新（手動再接続）で張り直す
$effect(() => {
	if (!mounted || status !== "open" || !data.room.session_id) return;
	void feed.realtimeGeneration;
	return feed.subscribeRealtime();
});

// Realtime が無効な環境向けの定期取得。間隔は放送中かどうかで変わるので、購読とは別の effect にする
// （同じ effect だと、放送の始まりと終わりに見ている全員がチャンネルを張り直す）
$effect(() => {
	if (!mounted || status !== "open" || !data.room.session_id) return;
	return feed.startPolling(livePollIntervalMs);
});

function isNearLatestEdge(order: PostOrder = postOrder) {
	if (!postListEl) return true;
	if (order === "newest") return postListEl.scrollTop <= latestEdgeThreshold;
	const distanceToBottom = postListEl.scrollHeight - (postListEl.scrollTop + postListEl.clientHeight);
	return distanceToBottom <= latestEdgeThreshold;
}

/** 新しい順で一番下（古い側の端）に近づいたら、前の投稿を読み足す */
const OLDER_EDGE_THRESHOLD = 300;

function handlePostListScroll() {
	if (!mounted) return;
	updateLiveStartOffscreen();
	if (postOrder === "newest" && postListEl && feed.hasOlderPosts && !feed.loadingOlder) {
		const distanceToBottom = postListEl.scrollHeight - (postListEl.scrollTop + postListEl.clientHeight);
		if (distanceToBottom <= OLDER_EDGE_THRESHOLD) void loadOlderPosts();
	}
	if (status !== "open") return;
	const nearLatest = isNearLatestEdge();
	isFollowingLatest = nearLatest;
	if (nearLatest) unreadNewPostCount = 0;
}

/**
 * 放送中の枠の最初の投稿が見えていないか。読み込んだ分より前から始まっているときも「見えていない」。
 * 枠にまだ投稿が無ければ飛び先が無いので出さない
 */
function updateLiveStartOffscreen() {
	const airing = liveAiring;
	if (!postListEl || !airing) {
		liveStartOffscreen = false;
		return;
	}
	const first = feed.allPosts.find((post) => airingOfPost(post)?.id === airing.id);
	if (!first) {
		liveStartOffscreen = false;
		return;
	}
	if (first === feed.allPosts[0] && feed.hasOlderPosts) {
		liveStartOffscreen = true;
		return;
	}
	const target = postListEl.querySelector<HTMLElement>(`[data-post-id="${first.id}"]`);
	if (!target) {
		liveStartOffscreen = false;
		return;
	}
	const list = postListEl.getBoundingClientRect();
	const rect = target.getBoundingClientRect();
	liveStartOffscreen = rect.bottom <= list.top || rect.top >= list.bottom;
}

// 投稿が増えた・並び順を変えた・放送枠が変わったときにも、開始地点が見えているか確かめ直す
$effect(() => {
	void feed.allPosts;
	void postOrder;
	void liveAiring?.id;
	if (!mounted) return;
	void tick().then(() => updateLiveStartOffscreen());
});

async function focusLatestPost(order: PostOrder = postOrder) {
	await tick();
	if (!postListEl || !isFollowingLatest) return;
	postListEl.scrollTo({ top: order === "oldest" ? postListEl.scrollHeight : 0, behavior: "instant" });
}

function setPostOrder(order: PostOrder) {
	postOrder = order;
	isFollowingLatest = true;
	unreadNewPostCount = 0;
	if (status === "open" && feed.allPosts.length > 0) void focusLatestPost(order);
}

function resumeLatestFollow() {
	isFollowingLatest = true;
	unreadNewPostCount = 0;
	if (feed.allPosts.length > 0) void focusLatestPost(postOrder);
}

/**
 * 投稿が入る放送枠（話数ルームだけ）。放送時間外の投稿は null。
 * 投稿が放送枠を持っていればそれを使い（重なる枠で後の枠に取られないように）、無ければ時刻で決める
 */
function airingOfPost(post: Post): RoomAiring | null {
	if (!isEpisodeRoom) return null;
	const own = post.broadcast_room_session_id
		? airings.find((airing) => airing.id === post.broadcast_room_session_id)
		: undefined;
	return own ?? airingAt(airings, post.created_at);
}

/** 時系列順の一覧で、その放送枠の最初の投稿の前に見出しを出す */
function airingHeadingBefore(post: Post, previous: Post | undefined): RoomAiring | null {
	if (!showAiringHeadings || postOrder !== "oldest") return null;
	const airing = airingOfPost(post);
	if (!airing) return null;
	return previous && airingOfPost(previous)?.id === airing.id ? null : airing;
}

/**
 * 時系列順で見ているときは、どのルーム（話数ルーム・ロビー・イベント）でも同じ人の連投（isPostContinuation）を
 * Discord のように 1 つにまとめる。新しい順ではまとめない。放送枠の見出しをまたぐ投稿もまとめない
 */
function joinsPrevious(post: Post | undefined, previous: Post | undefined): boolean {
	if (postOrder !== "oldest" || !post || !previous) return false;
	return !airingHeadingBefore(post, previous) && isPostContinuation(post, previous);
}

/** 放送枠の最初の投稿までスクロールする。null や投稿の無い放送枠なら先頭（放送中の枠なら最新）へ */
async function scrollToAiring(airing: RoomAiring | null) {
	await tick();
	if (!postListEl) return;
	const first = airing ? feed.allPosts.find((post) => airingOfPost(post)?.id === airing.id) : null;
	const target = first ? postListEl.querySelector<HTMLElement>(`[data-post-id="${first.id}"]`) : null;
	if (target) {
		postListEl.scrollTo({ top: Math.max(0, target.offsetTop - postListEl.offsetTop - 48), behavior: "instant" });
		return;
	}
	if (airing && airing.id === liveAiring?.id) {
		resumeLatestFollow();
		return;
	}
	postListEl.scrollTo({ top: 0, behavior: "instant" });
}

/** 古い側を1ページ読み足す。時系列順で見ているときは表示位置がずれないよう高さの差だけ戻す */
async function loadOlderPosts(): Promise<boolean> {
	let heightBefore = 0;
	const loaded = await feed.loadOlderPosts((older) => {
		// 読み足した古い投稿は新着に数えない
		for (const post of older) knownPostIds.add(post.id);
		heightBefore = postListEl?.scrollHeight ?? 0;
	});
	if (loaded && postOrder === "oldest" && postListEl) {
		await tick();
		postListEl.scrollTop += postListEl.scrollHeight - heightBefore;
	}
	return loaded;
}

/** 「ライブ開始地点へ」: 放送中の枠の最初の投稿へ。読み込んだ分に無ければ、枠の開場より前まで読み足す */
async function jumpToLiveStart() {
	const airing = liveAiring;
	if (!airing) return;
	if (postOrder !== "oldest") setPostOrder("oldest");
	isFollowingLatest = false;
	const opensMs = Date.parse(airing.posting_opens_at);
	for (let page = 0; page < 20 && feed.hasOlderPosts; page += 1) {
		const first = feed.allPosts[0];
		if (first && Date.parse(first.created_at) < opensMs) break;
		if (!(await loadOlderPosts())) break;
	}
	await scrollToAiring(airing);
}

// 「◯分枠」表示は廃止: イレギュラー放送で枠が変動すると実態とズレるため放送局のみ
const broadcastMetaLine = $derived.by(() => {
	if (isGlobalLobby) return "";
	return data.anime?.broadcast_station?.filter(Boolean).join(" / ") ?? "";
});

function formatCompactDate(iso: string) {
	const date = new Date(iso);
	const weekdays = ["日", "月", "火", "水", "木", "金", "土"];
	const month = date.getMonth() + 1;
	const day = date.getDate();
	const hour = String(date.getHours()).padStart(2, "0");
	const minute = String(date.getMinutes()).padStart(2, "0");
	return `${month}/${day}(${weekdays[date.getDay()]}) ${hour}:${minute}`;
}
</script>

<SeoMeta
	title="{data.room.title} - Anipolis"
	description={ogDescription}
	image={ogImage}
	imageAlt={data.anime ? `${data.anime.title}のカバー` : null}
	card={ogImage ? "summary_large_image" : null}
/>

<!-- 前後の話。PC は右のカードの下、右のカードが隠れる幅では上のバーの2段目に出す（CSS で片方だけ見せる） -->
{#snippet episodeNav(place: "card" | "bar")}
	{#if data.anime && episodeNeighbors && hasEpisodeNav}
		<nav class="room-episode-nav room-episode-nav--{place}" aria-label="前後の話">
			{#if episodeNeighbors.prev != null}
				<a
					class="room-episode-nav-link"
					class:btn={place === "card"}
					class:btn-secondary={place === "card"}
					href={episodeRoomPath(data.anime.id, episodeNeighbors.prev)}
				>
					<span class="i-lucide-chevron-left" aria-hidden="true"></span>
					<span>第{episodeNeighbors.prev}話</span>
				</a>
			{/if}
			{#if episodeNeighbors.next != null}
				<a
					class="room-episode-nav-link room-episode-nav-link--next"
					class:btn={place === "card"}
					class:btn-secondary={place === "card"}
					href={episodeRoomPath(data.anime.id, episodeNeighbors.next)}
				>
					<span>第{episodeNeighbors.next}話</span>
					<span class="i-lucide-chevron-right" aria-hidden="true"></span>
				</a>
			{/if}
		</nav>
	{/if}
{/snippet}

<div class="page-container room-page-container">
	<div class="feed-column">
		<div class="room-mobile-bar">
			<div class="header-top-row">
				<h1 class="room-mobile-title">
					{#if data.anime}
						<a href="/anime/{data.anime.id}" class="anime-title-link">{data.anime.title}</a
						><span class="hierarchy-separator" aria-hidden="true"> ❯ </span
						><span class="room-name-label">{roomNameLabel}</span>
					{:else}
						{data.room.title}
					{/if}
				</h1>
				{@render headerActions?.()}
			</div>
			{#if showTimer || hasEpisodeNav}
				<div class="header-bottom-row">
					{#if showTimer}
						<!-- 記号と文言の間に空白を入れない（文言だけを読み上げ・テストで扱う） -->
						<span class="room-mobile-timer" class:room-mobile-timer--on-air={onAir}
							>{#if onAir}
								<span class="i-lucide-radio room-on-air-icon" aria-hidden="true"></span>
							{/if}<span class="room-mobile-timer-text">{timerLabel}</span></span
						>
					{/if}
					<!-- 右のカードが隠れる幅（1160px 以下）だけ、前後の話をここに出す -->
					{@render episodeNav("bar")}
				</div>
			{/if}
		</div>

		{#if data.user && status === "open"}
			<RoomComposer bind:this={composer} {form} {isEpisodeRoom} {roomNameLabel} onposted={handleComposerPosted} />
		{:else if !data.user && status === "open"}
			<div class="card anime-room-login">
				<a href="/auth" class="btn btn-primary">ログインして参加</a>
			</div>
		{:else if status === "not_open" && isEpisodeRoom}
			<div class="card anime-room-login">
				{#if data.room.opens_at_known}
					この話はまだ放送されていません。{formatAiringTime(data.room.posting_opens_at)}から投稿できます。
				{:else}
					この話はまだ放送されていません。放送が始まると投稿できるようになります。
				{/if}
			</div>
		{:else if status === "not_open"}
			<div class="card anime-room-login">投稿受付は放送開始{openLeadMinutes}分前から始まります。</div>
		{:else}
			<div class="card anime-room-login">
				このルームの投稿受付は終了しました。
				{#if data.anime}
					<a href="/?quote_anime={data.anime.id}">引用投稿で感想を残す</a>
				{/if}
			</div>
		{/if}

		<div class="event-posts-header">
			<span class="event-posts-count">{postCountLabel}件の投稿</span>
			<!-- 2択なので、開かずに押せるよう並べる -->
			<div class="post-order" role="group" aria-label="投稿の表示順">
				<button
					type="button"
					class="post-order-option"
					aria-pressed={postOrder === "oldest"}
					onclick={() => setPostOrder("oldest")}
				>
					古い順
				</button>
				<button
					type="button"
					class="post-order-option"
					aria-pressed={postOrder === "newest"}
					onclick={() => setPostOrder("newest")}
				>
					新しい順
				</button>
			</div>
			<!-- 接続状態は、問題があるとき（15秒ごとの更新に落ちた・止まった・失敗・オフライン・再接続中）だけ出す -->
			{#if status === "open"}
				<RoomConnectionStatus
					connection={feed.connection}
					{now}
					staleAfterMs={livePollIntervalMs * 3}
					reconnecting={feed.reconnecting}
					onreconnect={() => void feed.reconnect()}
				/>
			{/if}
		</div>

		<div class="room-post-list-shell">
			<!-- svelte-ignore a11y_no_noninteractive_tabindex (The scroll region supports keyboard scrolling.) -->
			<section
				class="room-post-list scrollbar-thin-muted"
				aria-label="実況タイムライン"
				tabindex="0"
				bind:this={postListEl}
				onscroll={handlePostListScroll}
				use:timelineScroll={{ following: isFollowingLatest, newestFirst: postOrder === "newest" }}
			>
				<div class="room-post-list-content">
					{#if feed.hasOlderPosts && postOrder === "oldest"}
						<button
							type="button"
							class="room-load-older"
							onclick={() => void loadOlderPosts()}
							disabled={feed.loadingOlder}
						>
							{feed.loadingOlder ? "読み込み中..." : "前の投稿を読み込む"}
						</button>
					{/if}
					{#if feed.allPosts.length === 0}
						<div class="card anime-room-empty">
							まだ投稿はありません。放送中の実況も、見たあとの感想も、いつでも投稿できます。
						</div>
					{:else}
						{#each displayedPosts as post, index (post.id)}
							{@const heading = airingHeadingBefore(post, displayedPosts[index - 1])}
							{@const postAiring = isEpisodeRoom ? airingOfPost(post) : null}
							{#if heading}
								<div class="room-airing-heading" data-airing-id={heading.id}>
									<span class="room-airing-heading-label">{airingHeading(heading)}</span>
									{#if heading.id === liveAiring?.id}
										<span class="room-airing-heading-live"
											><span class="i-lucide-radio" aria-hidden="true"></span>放送中</span
										>
									{/if}
								</div>
							{/if}
							<div class="anime-room-post" data-post-id={post.id}>
								<LiveRoomPostCard
									{post}
									joinPrevious={joinsPrevious(post, displayedPosts[index - 1])}
									joinNext={joinsPrevious(displayedPosts[index + 1], post)}
									currentUserId={data.user?.id ?? null}
									broadcastStartAt={postAiring?.scheduled_at ?? data.room.scheduled_at}
									timelineTimeMode={isGlobalLobby || (isEpisodeRoom && !postAiring)}
									hiddenPostIds={feed.hiddenPostIds}
									onOpenRepliesChange={feed.handleOpenRepliesChange}
								/>
							</div>
						{/each}
					{/if}
				</div>
			</section>

			<!-- 開始地点が見えている（投稿が少ないときなど）と押しても動かないので、一覧の外にあるときだけ出す（#432） -->
			{#if liveAiring && liveStartOffscreen}
				<button
					type="button"
					class="btn btn-secondary room-live-start-button"
					onclick={() => void jumpToLiveStart()}
				>
					<span class="i-lucide-radio" aria-hidden="true"></span>
					<span>ライブ開始地点へ</span>
				</button>
			{/if}
			{#if showLatestJumpButton}
				<button
					type="button"
					class="new-posts-badge"
					onclick={resumeLatestFollow}
					aria-label="最新の投稿へ移動"
				>
					{#if postOrder === "oldest"}
						<span class="i-lucide-arrow-down latest-jump-icon" aria-hidden="true"></span>
					{:else}
						<span class="i-lucide-arrow-up latest-jump-icon" aria-hidden="true"></span>
					{/if}
					{#if unreadNewPostCount > 0}
						<span class="new-posts-count">新着 {unreadNewPostCount}件</span>
					{:else}
						<span>最新へ</span>
					{/if}
				</button>
			{/if}
		</div>
	</div>

	<aside class="sidebar-column scrollbar-thin-muted">
		<!-- 作品名と話数は上のバーにあるので、カードは放送の日時・局と前後の話を受け持つ -->
		<div class="room-summary-card mb-4 p-4">
			<div class="flex items-start">
				{#if data.anime}
					<a href="/anime/{data.anime.id}" class="shrink-0" aria-label="アニメ詳細を開く">
						{#if data.anime.cover_url}
							<img
								src={coverThumbSrc(data.anime.cover_url)}
								{@attach coverThumbFallback(data.anime.cover_url)}
								alt={data.anime.title}
								class="block w-16 rounded-lg shadow-md"
							>
						{:else}
							<div class="room-summary-placeholder h-20 w-16 rounded-lg border shadow-md"></div>
						{/if}
					</a>
				{:else}
					<div class="room-summary-placeholder h-20 w-16 rounded-lg border shadow-md shrink-0"></div>
				{/if}
				<div class="flex min-h-20 min-w-0 flex-1 flex-col justify-between pl-3">
					<div class="min-w-0">
						{#if !showSummaryDate || !data.anime}
							<div class="room-summary-title mb-1 text-sm font-bold">
								{roomNameLabel || data.room.title}
							</div>
						{/if}
						{#if !isGlobalLobby}
							<div class="flex min-w-0 items-center gap-2">
								{#if status === "ended"}
									<span class="room-summary-status rounded px-1.5 py-0.5 text-[10px] font-bold"
										>終了</span
									>
								{/if}
								{#if showSummaryDate}
									<time
										class="truncate"
										class:room-summary-date-lead={data.anime != null}
										class:room-summary-secondary={data.anime == null}
										class:text-xs={data.anime == null}
										>{formatCompactDate(data.room.scheduled_at)}</time
									>
								{/if}
							</div>
						{/if}
						{#if broadcastMetaLine}
							<div class="room-summary-muted mt-1 truncate text-xs">{broadcastMetaLine}</div>
						{/if}
					</div>
					{#if headerActions}
						<div class="mt-2 flex items-center justify-end gap-2">
							{@render headerActions()}
						</div>
					{/if}
				</div>
			</div>
			{@render episodeNav("card")}
		</div>

		<TrendingPanel trending={data.trending} animeTrending={data.animeTrending} />
	</aside>
</div>

<style>
.room-summary-card {
	background: var(--color-surface);
	border: 1px solid var(--color-border);
}

.room-summary-placeholder {
	background: var(--color-surface-hover);
	border-color: var(--color-border);
}

.room-summary-title {
	/* 右パネルは幅が狭いので、イベント名などの長い名前は2行まで折り返す（#432） */
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	line-clamp: 2;
	min-width: 0;
	overflow: hidden;
	overflow-wrap: anywhere;
	color: var(--color-text);
}
.room-name-label {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	min-width: 0;
	/* 作品名が長いときは作品名のほうを省略し、「第10話」は切らない。
	   特番などの長いルーム名は、作品名の分を残して省略する */
	flex-shrink: 0;
	max-width: 65%;
}

.anime-title-link {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	min-width: 0;
	text-decoration: none;
	color: inherit;
	padding: 4px 2px;
	margin: -4px -2px;
	transition: opacity 0.2s;
}

.anime-title-link:hover,
.anime-title-link:active {
	opacity: 0.7;
}

.hierarchy-separator {
	flex-shrink: 0;
	font-size: 0.85em;
	color: var(--color-text-muted);
	margin: 0 4px;
}

.room-summary-status {
	background: var(--color-surface-hover);
	color: var(--color-text-secondary);
}

.room-summary-date-lead {
	color: var(--color-text);
	font-size: 14px;
	font-weight: 700;
}

.room-summary-secondary {
	color: var(--color-text-secondary);
}

.room-summary-muted {
	color: var(--color-text-muted);
}

/* 前後の話。片方しか無いときも、前は左・次は右に置く */
.room-episode-nav {
	display: flex;
	gap: 8px;
}
.room-episode-nav-link {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	min-width: 0;
	font-size: 12px;
}
.room-episode-nav-link--next {
	margin-left: auto;
}
/* 右のカードの下: 補助のボタンを2つ並べる */
.room-episode-nav--card {
	margin-top: 12px;
}
.room-episode-nav--card .room-episode-nav-link {
	flex: 0 1 50%;
	justify-content: center;
	padding: 6px 8px;
}
/* 上のバーの2段目の右端: 右のカードが隠れる幅（1160px 以下）だけ、小さな文字のリンクで出す */
.room-episode-nav--bar {
	display: none;
	flex-shrink: 0;
	margin-left: auto;
	gap: 12px;
}
/* 見た目の行の高さは変えずに、押せる高さだけ上下に広げて44pxにする（docs/ux-guidelines.md「スマホの余白と大きさ」） */
.room-episode-nav--bar .room-episode-nav-link {
	padding: 13px 0;
	margin-block: -9px;
	color: var(--color-text-secondary);
	font-weight: 600;
	text-decoration: none;
}
.room-episode-nav--bar .room-episode-nav-link:hover {
	color: var(--color-text);
}
@media (max-width: 1160px) {
	.room-episode-nav--bar {
		display: flex;
	}
}
/* 前後の話が右のカードに出る幅では、状態の文言が無いと2段目は空になる。行ごと消して隙間を残さない */
@media (min-width: 1161px) {
	.header-bottom-row:not(:has(.room-mobile-timer)) {
		display: none;
	}
}

.room-page-container {
	max-width: none;
	height: 100vh;
	margin: 0;
	align-items: stretch;
	overflow: hidden;
	padding-right: max(24px, env(safe-area-inset-right));
	padding-bottom: 24px;
	padding-left: 20px;
}

.room-page-container > .feed-column {
	display: flex;
	flex: 1 1 var(--feed-width);
	height: 100%;
	min-height: 0;
	overflow: hidden;
	flex-direction: column;
}

.room-page-container > .sidebar-column {
	flex: 0 0 var(--sidebar-width);
	max-height: 100%;
	overflow-x: hidden;
	overflow-y: auto;
	padding-bottom: 24px;
}

.room-mobile-bar {
	order: 0;
	/* 縦に並べた列の中で縮ませない（並び順を変えて一覧の中身の高さが変わると、バーの高さも変わっていた） */
	flex: 0 0 auto;
}

.event-posts-header {
	order: 1;
	flex: 0 0 auto;
}

.room-post-list-shell {
	position: relative;
	order: 2;
	flex: 1 1 auto;
	min-height: 0;
}

.room-post-list {
	height: 100%;
	min-height: 0;
	overflow-x: hidden;
	overflow-y: auto;
	overscroll-behavior: contain;
	overflow-anchor: none;
}

/* 話数ルームの放送枠の見出し（その放送枠の最初の投稿の前） */
.room-airing-heading {
	display: flex;
	align-items: center;
	gap: 8px;
	margin: 12px 0 4px;
	padding: 4px 0;
	border-bottom: 1px solid var(--color-border);
	color: var(--color-text-secondary);
	font-size: 12px;
	font-weight: 700;
}

/* 状態の表示なのでピル。青は操作の色なので使わず、電波の記号で放送中を示す（ux-guidelines） */
.room-airing-heading-live {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 1px 8px;
	border: 1px solid var(--color-border-hover);
	border-radius: 999px;
	corner-shape: round;
	color: var(--color-text);
	font-size: 11px;
}

.room-load-older {
	display: block;
	width: 100%;
	margin: 8px 0;
	padding: 8px;
	border: 1px solid var(--color-border);
	border-radius: 8px;
	background: transparent;
	color: var(--color-text-secondary);
	font-size: 12px;
	cursor: pointer;
}

.room-load-older:disabled {
	cursor: default;
	opacity: 0.6;
}

/* 放送中の枠の最初の投稿へ戻るボタン（一覧の右上）。補助の操作なので灰色の枠、投稿に重なるので背景は塗る */
.room-live-start-button {
	position: absolute;
	top: 8px;
	right: 12px;
	z-index: 4;
	display: inline-flex;
	align-items: center;
	gap: 6px;
	padding: 5px 10px;
	background: var(--color-surface);
	box-shadow: 0 6px 16px rgba(15, 23, 42, 0.16);
	font-size: 12px;
}

.new-posts-badge {
	position: absolute;
	left: 50%;
	bottom: 12px;
	z-index: 4;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 8px;
	min-width: 40px;
	min-height: 40px;
	max-width: calc(100% - 32px);
	padding: 8px 12px;
	border: 1px solid color-mix(in srgb, var(--color-primary) 28%, transparent);
	border-radius: 999px;
	corner-shape: round;
	background: color-mix(in srgb, var(--color-surface) 92%, var(--color-primary));
	box-shadow: 0 12px 28px rgba(15, 23, 42, 0.18);
	color: var(--color-primary);
	font-size: 13px;
	font-weight: 700;
	line-height: 1.2;
	transform: translateX(-50%);
	animation: new-posts-pop 160ms ease-out;
}

.new-posts-badge:hover {
	background: color-mix(in srgb, var(--color-surface) 84%, var(--color-primary));
}

.new-posts-count {
	display: grid;
	min-width: 20px;
	height: 20px;
	place-items: center;
	padding: 0 6px;
	border-radius: 999px;
	corner-shape: round;
	background: var(--color-primary);
	color: white;
	font-size: 12px;
	font-variant-numeric: tabular-nums;
}

.latest-jump-icon {
	width: 16px;
	height: 16px;
	flex-shrink: 0;
}

@keyframes new-posts-pop {
	from {
		opacity: 0;
		transform: translate(-50%, 8px) scale(0.96);
	}
	to {
		opacity: 1;
		transform: translate(-50%, 0) scale(1);
	}
}

/* ── ライブ更新の接続状態 ── */
/* 件数・接続状態・並び順を1行に。並び順は表示の設定なので標準のプルダウン（ux-guidelines） */
/* 左右は上のバー（.room-mobile-bar）と投稿の行に合わせて12px内側から始める */
.event-posts-header {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px 12px;
	margin-bottom: 8px;
	padding-inline: 12px;
}

.post-order {
	display: inline-flex;
	order: 1;
	margin-left: auto;
	padding: 2px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-xs);
}
.post-order-option {
	/* 指で押すボタンは 40px 以上（ux-guidelines） */
	height: 40px;
	padding: 0 12px;
	border: 0;
	border-radius: calc(var(--radius-xs) - 2px);
	background: transparent;
	color: var(--color-text-secondary);
	font: inherit;
	font-size: 13px;
	font-weight: 600;
	cursor: pointer;
}
.post-order-option:hover {
	color: var(--color-text);
}
.post-order-option[aria-pressed="true"] {
	background: var(--hover-bg);
	color: var(--color-text);
}

/* マウスで操作する画面では行を詰める。指で操作する端末は押しやすさを優先する */
@media (pointer: fine) {
	.post-order-option {
		height: 26px;
	}
}

/* Shared room context remains above the reaction log at every viewport. */
.room-mobile-bar {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding: 10px 12px;
	margin-bottom: 12px;
	background: transparent;
	border: 0;
	border-bottom: 1px solid var(--color-border);
	border-radius: 0;
	overflow: hidden;
}
.header-top-row,
.header-bottom-row {
	display: flex;
	width: 100%;
	min-width: 0;
}
.header-top-row {
	align-items: center;
	justify-content: space-between;
	gap: 10px;
}
.header-bottom-row {
	align-items: center;
}
.room-mobile-title {
	display: inline-flex;
	align-items: center;
	margin: 0;
	font-size: 14px;
	font-weight: 600;
	color: var(--color-text);
	overflow: hidden;
	white-space: nowrap;
	flex: 1;
	min-width: 0;
}
.room-mobile-timer {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	font-size: 12px;
	font-variant-numeric: tabular-nums;
	color: var(--color-text-muted);
	white-space: nowrap;
	line-height: 1.2;
}
/* 幅が足りないときは「…」で省略する（親は flex なので、文字を包んだ要素の側で省略する） */
.room-mobile-timer-text {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
}
/* 放送中は電波の記号と本文の色で示す。青は操作の色なので使わない（ux-guidelines） */
.room-mobile-timer--on-air {
	color: var(--color-text);
	font-weight: 600;
}
.room-on-air-icon {
	width: 14px;
	height: 14px;
	flex-shrink: 0;
}

/* ── ログイン/空状態 ── */
.anime-room-login,
.anime-room-empty {
	text-align: center;
	color: var(--color-text-muted);
	padding: 24px;
}

/* ── スケジュールへ戻るボタン ── */
.feed-column > .anime-room-login {
	order: 3;
	position: relative;
	z-index: 2;
	flex: 0 0 auto;
	margin-top: 12px;
}

.feed-column > .anime-room-login {
	margin-bottom: 24px;
}

@media (max-width: 960px) {
	.room-page-container {
		height: calc(100vh - 52px);
		padding-right: 12px;
		padding-bottom: calc(80px + env(safe-area-inset-bottom));
		padding-left: 12px;
	}

	.room-page-container > .feed-column {
		flex: 1 1 auto;
	}

	.room-mobile-bar {
		display: flex;
	}

	.room-page-container .room-post-list {
		padding-bottom: 14px;
	}

	.room-page-container .new-posts-badge {
		bottom: 8px;
	}

	:global(html.room-scroll-lock .mobile-bottom-nav) {
		transform: translateY(max(env(keyboard-inset-height, 0px), var(--room-keyboard-offset, 0px)));
		transition: transform 160ms ease;
		will-change: transform;
	}
}

@supports (height: 100svh) {
	.room-page-container {
		height: 100svh;
	}

	@media (max-width: 960px) {
		.room-page-container {
			height: calc(100svh - 52px);
		}
	}
}

@media (max-width: 480px) {
	.room-page-container {
		padding-right: 8px;
		padding-left: 8px;
	}
}

@media (max-width: 375px) {
	.room-page-container {
		padding-right: 6px;
		padding-left: 6px;
	}
}

.room-mobile-bar {
	display: flex;
	padding: 12px;
	border-bottom: 1px solid var(--color-border);
}
.room-summary-card {
	box-shadow: none;
	border: 0;
	border-radius: 0;
}
@media (min-width: 961px) and (max-width: 1160px) {
	.room-page-container > .sidebar-column {
		display: none;
	}
}
</style>
