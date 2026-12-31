<script lang="ts">
import type { Snippet } from "svelte";
import { onDestroy, onMount, tick, untrack } from "svelte";
import { timelineScroll } from "#lib/actions/timelineScroll.ts";
import { canRenderAnimeOg } from "#lib/anime-og.ts";
import AddToCollectionModal from "#lib/components/AddToCollectionModal.svelte";
import LiveRoomPostCard from "#lib/components/LiveRoomPostCard.svelte";
import MyListModal from "#lib/components/MyListModal.svelte";
import RoomComposer from "#lib/components/room/RoomComposer.svelte";
import RoomConnectionStatus from "#lib/components/room/RoomConnectionStatus.svelte";
import { RoomLiveFeed } from "#lib/components/room/room-live-feed.svelte.ts";
import SeoMeta from "#lib/components/SeoMeta.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import {
	type AiringMarker,
	airingAt,
	airingMarkerLabel,
	airingMarkerSlots,
	airingOnAirAt,
	episodeRoomPath,
	formatAiringTime,
} from "#lib/episode-room.ts";
import { ANIME_STATUS_LABELS } from "#lib/mylist/status.ts";
import { installRoomKeyboardTracking } from "#lib/room-keyboard.ts";
import { roomStatus, roomTimerLabel } from "#lib/room-timer.ts";
import { type RoomVisit, startRoomVisit } from "#lib/room-visit-analytics.ts";
import type { LiveRoomActionData, LiveRoomData } from "#lib/types/live-room.ts";
import type { AnimeStatus, Post, RoomAiring, UserAnimeEntry } from "#lib/types.ts";
import { ROOM_LIVE_POLL_INTERVAL_MS } from "#lib/utils/room-connection.ts";
import { invalidateAll } from "$app/navigation";

/**
 * 実況ルームの画面（話数ルーム・作品ルーム・放送ルーム・イベントルーム共通）。
 * 投稿の一覧とライブ更新は RoomLiveFeed、投稿欄は RoomComposer、接続状態は RoomConnectionStatus に任せ、
 * ここは画面の組み立てと、最新への追従・放送枠への移動などのスクロールを受け持つ
 */
let { data, form, headerActions }: { data: LiveRoomData; form: LiveRoomActionData; headerActions?: Snippet } = $props();

// 右の列のカバーの横に置く、作品への操作（マイリスト・コレクション）
let myListModalOpen = $state(false);
let collectionModalOpen = $state(false);
// 保存した内容と、投稿で進んだ話数をここで持つ（ルームでは重いのでページを読み直さない）
let savedMyList = $state.raw<{ animeId: string; entry: UserAnimeEntry | null } | null>(null);
const userEntry = $derived(
	data.anime && savedMyList?.animeId === String(data.anime.id) ? savedMyList.entry : (data.anime?.user_entry ?? null),
);
$effect(() => {
	// ページのデータが読み直されたら、そちらが新しい
	void data.anime?.user_entry;
	savedMyList = null;
});
function handleMyListSaved(entry: UserAnimeEntry | null, savedAnimeId: string) {
	// 保存中に別の作品のルームへ移っていたら、その作品の表示には使わない
	if (!data.anime || savedAnimeId !== String(data.anime.id)) return;
	savedMyList = { animeId: savedAnimeId, entry };
}
// 投稿で話数が進んだ（元に戻した）ら、開いたモーダルが古い話数で上書きしないよう合わせる
function handleRoomProgress(progress: number) {
	if (!data.anime || !userEntry) return;
	savedMyList = { animeId: String(data.anime.id), entry: { ...userEntry, progress } };
}
const myListLabel = $derived(
	userEntry ? `マイリスト: ${ANIME_STATUS_LABELS[userEntry.status as AnimeStatus]}` : "マイリストに追加",
);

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
/** ?post= で開いた投稿。どの投稿か分かるよう、少しの間だけ色を付ける */
let targetPostId = $state<string | null>(null);
let targetPostTimer: ReturnType<typeof setTimeout> | undefined;
const TARGET_POST_HIGHLIGHT_MS = 4000;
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
// 話数ルームは放送時間外も開いたままなので、放送枠の外ではポーリングの間隔を延ばす（Realtime は続ける）
const EPISODE_ROOM_IDLE_POLL_MS = 60_000;
const livePollIntervalMs = $derived(
	isEpisodeRoom && !liveAiring ? EPISODE_ROOM_IDLE_POLL_MS : ROOM_LIVE_POLL_INTERVAL_MS,
);
const status = $derived(roomStatus(now, openMs, closeMs));
/** 放送が始まっている（開場前の待ち時間ではない）。見出しに電波の記号を出す */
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
// 特番ルーム。名前が「第3話」より長い（本番の中央値は17文字、最長45文字）ので、見出しでは作品名の下の行に置く
// 入力欄の案内も、名前そのものではなく「特番の感想を投稿」にする（名前は見出しに出ている）
const isSpecialRoom = $derived(isEpisodeRoom && Boolean(data.anime) && data.room.episode_number == null);
// 共有したときのカード（#271）。作品のルームは作品ページと同じカード（/og/anime/[id]）を使い、
// © の無いカバーの作品・作品の無いイベントは既定の画像にする
const ogDescription = $derived(
	data.anime
		? `${data.anime.title}の${roomNameLabel || "ルーム"}。放送に合わせて、みんなで実況しよう。`
		: `${data.room.title}。Anipolis で、みんなで実況しよう。`,
);
const ogImage = $derived(data.anime && canRenderAnimeOg(data.anime) ? `/og/anime/${data.anime.id}` : null);
/** 放送の線の出方が変わる時点（始まった・終わった）でだけ変わる値。毎秒の now で一覧を作り直さないため */
const airingPhase = $derived(
	airings
		.map((airing) => (now >= Date.parse(airing.scheduled_at) ? 1 : 0) + (now > Date.parse(airing.ends_at) ? 1 : 0))
		.join(","),
);
type RoomRow = { kind: "marker"; key: string; marker: AiringMarker } | { kind: "post"; key: string; post: Post };
/**
 * 一覧の行。投稿の間に、放送の開始・終了の線を時刻で差し込む（話数ルームだけ。新しい順では上下が逆になる）。
 * 同じ人の投稿が続いても 1 つにまとめない（どの行も同じ形にして、いいねの場所をそろえる）
 */
const rows = $derived.by<RoomRow[]>(() => {
	const posts = feed.allPosts;
	void airingPhase;
	const slots = isEpisodeRoom
		? airingMarkerSlots({
				airings,
				postTimes: posts.map((post) => Date.parse(post.created_at)),
				now: untrack(() => now),
				hasOlderPosts: feed.hasOlderPosts,
			})
		: null;
	const list: RoomRow[] = [];
	const pushMarkers = (index: number) => {
		for (const marker of slots?.[index] ?? []) {
			list.push({ kind: "marker", key: `airing:${marker.airing.id}:${marker.edge}`, marker });
		}
	};
	posts.forEach((post, index) => {
		pushMarkers(index);
		list.push({ kind: "post", key: post.id, post });
	});
	pushMarkers(posts.length);
	return postOrder === "oldest" ? list : list.reverse();
});
const postCountLabel = $derived(feed.postCount.toLocaleString("ja-JP"));
const showLatestJumpButton = $derived(status === "open" && (!isFollowingLatest || unreadNewPostCount > 0));
const episodeNeighbors = $derived(isEpisodeRoom && data.anime ? (data.room.episode_neighbors ?? null) : null);
const hasEpisodeNav = $derived(
	episodeNeighbors != null && (episodeNeighbors.prev != null || episodeNeighbors.next != null),
);
/** 見出しに放送の日時を出すか。放送中も出したままにする（状態で見出しの中身を入れ替えない） */
const showDate = $derived(!isGlobalLobby && (!isEpisodeRoom || airings.length > 0));
/** 見出しに出す、放送前の残り時間などの文言があるか（放送中は並び順の左の「放送中」で示す） */
const showTimer = $derived(!isGlobalLobby && status !== "ended" && !onAir && timerLabel !== "");

/** 投稿が成功したとき（投稿欄が「投稿中」のまま待つ） */
async function handleComposerPosted() {
	roomVisit?.posted();
	// 最初の投稿でルームができたときは、ルームの ID から読み直す
	if (!data.room.session_id) await invalidateAll();
	// 自分の投稿は最新の位置で見せる（上の方を読んでいても最新へ戻す）
	isFollowingLatest = true;
	unreadNewPostCount = 0;
	void focusLatestPost();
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

// 放送通知（カレンダーのベルと同じ登録）。ルームの入口が5つあるので、読み込みも切り替えも API で行う。
// 読めるまではボタンを出さない（オフの形で出すと、登録済みの人には一瞬まちがった状態が見える）
let notify = $state<{ animeId: string; subscribed: boolean } | null>(null);
let notifyBusy = $state(false);
const notifyAnimeId = $derived(data.user && data.anime ? String(data.anime.id) : null);
const notifySubscribed = $derived(notify && notify.animeId === notifyAnimeId ? notify.subscribed : null);
// 登録できるのは放送中・放送前の作品だけ（カレンダーと同じ）。登録済みなら、放送が終わっていても外せるように出す
const notifyVisible = $derived.by(() => {
	if (notifySubscribed === null || !data.anime) return false;
	const status = data.anime.computed_broadcast_status ?? data.anime.status;
	return notifySubscribed || status === "airing" || status === "upcoming";
});
const notifyLabel = $derived(notifySubscribed ? "放送前リマインダーをオフにする" : "放送前リマインダーをオンにする");

$effect(() => {
	const animeId = notifyAnimeId;
	if (!animeId) return;
	const controller = new AbortController();
	void (async () => {
		try {
			const response = await fetch(`/api/anime/${animeId}/broadcast-notification`, { signal: controller.signal });
			if (!response?.ok) return;
			const body: { subscribed?: unknown } = await response.json();
			if (typeof body.subscribed === "boolean") notify = { animeId, subscribed: body.subscribed };
		} catch {
			// 読めなければボタンを出さないだけ
		}
	})();
	return () => controller.abort();
});

async function toggleNotify() {
	const animeId = notifyAnimeId;
	if (!animeId || notifySubscribed === null || notifyBusy) return;
	const before = notifySubscribed;
	notifyBusy = true;
	notify = { animeId, subscribed: !before };
	let after = before;
	try {
		const response = await fetch(`/api/anime/${animeId}/broadcast-notification`, { method: "POST" });
		if (response?.ok) {
			const body: { subscribed?: unknown } = await response.json();
			if (typeof body.subscribed === "boolean") after = body.subscribed;
		}
	} catch {
		// 下で元に戻す
	}
	// 別の作品のルームへ移ったあとに返ってきた結果は捨てる
	if (notifyAnimeId === animeId) notify = { animeId, subscribed: after };
	notifyBusy = false;
}

onMount(() => {
	removeKeyboardTracking = installRoomKeyboardTracking();
	mounted = true;
	knownPostIds = new Set(feed.allPosts.map((post) => post.id));
	intervalId = setInterval(() => {
		now = Date.now();
	}, 1000);
	const initialAiring = airings.find((airing) => airing.id === data.room.initial_airing_id) ?? null;
	const initialPostId = data.room.initial_post_id ?? null;
	if (isEpisodeRoom && initialPostId) {
		// タイムラインのルームへのリンクから来たときは、その投稿の位置で開く（放送中でも最新へは寄せない）
		isFollowingLatest = false;
		targetPostId = initialPostId;
		targetPostTimer = setTimeout(() => {
			targetPostId = null;
		}, TARGET_POST_HIGHLIGHT_MS);
		void scrollToPost(initialPostId).then(() => {
			isFollowingLatest = isNearLatestEdge();
			loadOlderWithoutScroll();
		});
	} else if (isEpisodeRoom && (initialAiring || !liveAiring)) {
		// 話数ルームは、放送中でなければ最初から（?airing= があればその放送枠から）読ませる
		isFollowingLatest = false;
		void scrollToAiring(initialAiring).then(() => {
			// 最初から読んでいても、投稿が少なく最新まで見えていれば「最新へ」は出さない
			isFollowingLatest = isNearLatestEdge();
			loadOlderWithoutScroll();
			return composer?.focus({ preventScroll: true });
		});
	} else if (status === "open" && data.posts.length > 0) {
		void focusLatestPost().then(() => {
			loadOlderWithoutScroll();
			return composer?.focus({ preventScroll: true });
		});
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
	clearTimeout(targetPostTimer);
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

/** 古い側の端（古い順は一番上、新しい順は一番下）に近づいたら、前の投稿を読み足す */
const OLDER_EDGE_THRESHOLD = 300;

function isNearOlderEdge(): boolean {
	if (!postListEl) return false;
	if (postOrder === "oldest") return postListEl.scrollTop <= OLDER_EDGE_THRESHOLD;
	return postListEl.scrollHeight - (postListEl.scrollTop + postListEl.clientHeight) <= OLDER_EDGE_THRESHOLD;
}

function loadOlderIfNearEdge() {
	if (feed.hasOlderPosts && !feed.loadingOlder && isNearOlderEdge()) void loadOlderPosts();
}

/**
 * スクロールを待たずに確かめる。開いた位置が古い側の端にあるときや、投稿が少なくスクロールできないときは、
 * スクロールのきっかけが無いので、こちらから読み足す（読み足しても端に近いままなら、続けて読む）
 */
function loadOlderWithoutScroll() {
	// 一覧が描かれていない（高さが無い）間は、端にいるかどうか分からない
	if (!mounted || !postListEl || postListEl.clientHeight === 0) return;
	loadOlderIfNearEdge();
}

function handlePostListScroll() {
	if (!mounted) return;
	loadOlderIfNearEdge();
	if (status !== "open") return;
	const nearLatest = isNearLatestEdge();
	isFollowingLatest = nearLatest;
	if (nearLatest) unreadNewPostCount = 0;
}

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

/** 指定の投稿までスクロールする（読み込んだ分に無ければ何もしない） */
async function scrollToPost(postId: string) {
	await tick();
	const target = postListEl?.querySelector<HTMLElement>(`[data-post-id="${CSS.escape(postId)}"]`);
	if (!postListEl || !target) return;
	// 前の流れが少し見える位置に置く
	postListEl.scrollTo({ top: Math.max(0, target.offsetTop - postListEl.offsetTop - 96), behavior: "instant" });
}

/** 放送枠の開始の線（無ければ最初の投稿）までスクロールする。null やどちらも無い放送枠なら先頭（放送中の枠なら最新）へ */
async function scrollToAiring(airing: RoomAiring | null) {
	await tick();
	if (!postListEl) return;
	const line = airing
		? postListEl.querySelector<HTMLElement>(`[data-airing-id="${airing.id}"]:not([data-airing-edge="end"])`)
		: null;
	const first = airing && !line ? feed.allPosts.find((post) => airingOfPost(post)?.id === airing.id) : null;
	const target = line ?? (first ? postListEl.querySelector<HTMLElement>(`[data-post-id="${first.id}"]`) : null);
	if (target) {
		// 古い順は線を上の端に置く（下にその放送の投稿が続く）。新しい順は並びが逆なので、線を下の端に置く
		// （上にその放送の投稿が見える）
		const offset = target.offsetTop - postListEl.offsetTop;
		const top =
			postOrder === "oldest" ? offset - 48 : offset - (postListEl.clientHeight - target.offsetHeight - 48);
		postListEl.scrollTo({ top: Math.max(0, top), behavior: "instant" });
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
	if (loaded) void tick().then(loadOlderWithoutScroll);
	return loaded;
}

/** 見出しの日時の放送枠（初回放送）。押すと、その開始の線へ飛ぶ */
const headerAiring = $derived(
	isEpisodeRoom ? (airings.find((airing) => airing.scheduled_at === data.room.scheduled_at) ?? null) : null,
);
/** 開始の線があるか（放送が始まっていて、投稿が1件以上ある）。無い間は、日時を押せない文字のままにする */
const canJumpToStart = $derived(
	headerAiring != null && now >= Date.parse(headerAiring.scheduled_at) && feed.allPosts.length > 0,
);

/** 見出しの日時から、放送の開始の線へ。読み込んだ分に無ければ、放送の開始より前まで読み足す */
async function jumpToAiringStart() {
	const airing = headerAiring;
	if (!airing) return;
	// 並び順は変えない（新しい順で読んでいる人を、黙って古い順へ切り替えない）
	isFollowingLatest = false;
	const startMs = Date.parse(airing.scheduled_at);
	for (let page = 0; page < 20 && feed.hasOlderPosts; page += 1) {
		const first = feed.allPosts[0];
		if (first && Date.parse(first.created_at) < startMs) break;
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

<div class="page-container room-page-container">
	<div class="feed-column">
		<!-- 見出し: このルームが何か（作品・話数・前後の話）、いつ・どの局か、いまの状態、件数、並び順を1か所にまとめる -->
		<header class="room-header">
			<div class="room-header-title" class:room-header-title--stacked={isSpecialRoom}>
				<h1 class="room-title">
					{#if data.anime}
						<a href="/anime/{data.anime.id}" class="anime-title-link" title={data.anime.title}
							>{data.anime.title}</a
						><span class="hierarchy-separator" aria-hidden="true">❯</span
						><span class="room-name-label" title={isSpecialRoom ? roomNameLabel : undefined}
							>{roomNameLabel}</span
						>
					{:else}
						<span class="room-name-label room-name-label--solo">{data.room.title}</span>
					{/if}
				</h1>
				<!-- 前後の話は、話数の左右の矢印で移る（見た目の並びは CSS の order で「‹ 第10話 ›」にする） -->
				{#if data.anime && episodeNeighbors && hasEpisodeNav}
					<nav class="room-episode-nav" aria-label="前後の話">
						{#if episodeNeighbors.prev != null}
							<a
								class="room-episode-step room-episode-step--prev"
								href={episodeRoomPath(data.anime.id, episodeNeighbors.prev)}
								title="第{episodeNeighbors.prev}話へ"
							>
								<span class="i-lucide-chevron-left" aria-hidden="true"></span
								><span class="sr-only">第{episodeNeighbors.prev}話へ</span>
							</a>
						{/if}
						{#if episodeNeighbors.next != null}
							<a
								class="room-episode-step room-episode-step--next"
								href={episodeRoomPath(data.anime.id, episodeNeighbors.next)}
								title="第{episodeNeighbors.next}話へ"
							>
								<span class="i-lucide-chevron-right" aria-hidden="true"></span
								><span class="sr-only">第{episodeNeighbors.next}話へ</span>
							</a>
						{/if}
					</nav>
				{/if}
				<!-- 放送中だけ、話数の右に足す（見出しのほかの中身は入れ替えない）。赤は「いま放送中」にだけ使う -->
				{#if onAir}
					<span class="room-on-air"><span class="i-lucide-radio" aria-hidden="true"></span>放送中</span>
				{/if}
				{#if headerActions}
					<div class="room-header-actions">{@render headerActions()}</div>
				{/if}
			</div>
			<!-- 2択なので、開かずに押せるよう並べる -->
			<fieldset class="post-order" aria-label="投稿の表示順">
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
			</fieldset>
			<div class="room-header-meta">
				{#if showTimer}
					<span class="room-mobile-timer"><span class="room-mobile-timer-text">{timerLabel}</span></span>
				{/if}
				{#if !isGlobalLobby && status === "ended"}
					<span class="room-header-ended">終了</span>
				{/if}
				{#if showDate}
					<!-- 話数ルームの日時は初回放送のもの。再放送の枠もあるので、何の日時かを添える。
					     放送が始まったあとは押せるようにし、一覧の開始の線へ飛ぶ（下線で押せると分かるようにする） -->
					{#snippet when()}
						{#if isEpisodeRoom}
							<span>初回放送</span>
						{/if}
						<time class="room-header-date" datetime={data.room.scheduled_at}
							>{formatCompactDate(data.room.scheduled_at)}</time
						>
					{/snippet}
					{#if canJumpToStart}
						<button
							type="button"
							class="room-header-when room-header-when--jump"
							onclick={() => void jumpToAiringStart()}
							title="放送開始の位置へ移動"
						>
							{@render when()}
						</button>
					{:else}
						<span class="room-header-when">{@render when()}</span>
					{/if}
				{/if}
				{#if broadcastMetaLine}
					<span class="room-header-station">{broadcastMetaLine}</span>
				{/if}
				<span class="event-posts-count">{postCountLabel}件の投稿</span>
				<!-- 更新が止まったとき（取得の失敗・一定時間届かない・回線切れ）だけ「更新が止まっています」を出す -->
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
		</header>

		{#if data.user && status === "open"}
			<RoomComposer
				bind:this={composer}
				{form}
				{isEpisodeRoom}
				roomNameLabel={isSpecialRoom ? "特番" : roomNameLabel}
				onposted={handleComposerPosted}
				onprogress={handleRoomProgress}
			/>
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
					{#if feed.allPosts.length === 0}
						<!-- 「いつでも投稿できます」は、期限の無い話数ルームが開いているときだけ。放送前（開場前）や、
						     受付に期限のあるルームでは言わない（投稿できる時刻は下の案内に出ている） -->
						<div class="card anime-room-empty">
							{#if isEpisodeRoom && status === "open"}
								まだ投稿はありません。放送中の実況も、見たあとの感想も、いつでも投稿できます。
							{:else}
								まだ投稿はありません。
							{/if}
						</div>
					{:else}
						{#each rows as row (row.key)}
							{#if row.kind === "marker"}
								{@const live = row.marker.edge === "start" && row.marker.airing.id === liveAiring?.id}
								<div
									class="room-airing-line"
									class:room-airing-line--live={live}
									data-airing-id={row.marker.airing.id}
									data-airing-edge={row.marker.edge}
								>
									<span class="room-airing-line-label">
										{#if live}
											<span class="i-lucide-radio" aria-hidden="true"></span>
										{/if}
										{airingMarkerLabel(row.marker)}
									</span>
								</div>
							{:else}
								{@const post = row.post}
								<div
									class="anime-room-post"
									class:anime-room-post--target={post.id === targetPostId}
									data-post-id={post.id}
								>
									<LiveRoomPostCard
										{post}
										currentUserId={data.user?.id ?? null}
										hiddenPostIds={feed.hiddenPostIds}
										onOpenRepliesChange={feed.handleOpenRepliesChange}
									/>
								</div>
							{/if}
						{/each}
					{/if}
				</div>
			</section>

			<!-- 前の投稿は、古い側の端に近づくと自動で読み足す。読み込み中だけ、その端に小さく出す（一覧の高さは変えない） -->
			{#if feed.loadingOlder}
				<div class="room-older-loading" class:room-older-loading--bottom={postOrder === "newest"} role="status">
					読み込み中...
				</div>
			{/if}

			{#if showLatestJumpButton}
				<!-- 最新の投稿がある側の端に置く（古い順は下、新しい順は上）。文字は付けず矢印だけ。新着があるときだけ件数を添える -->
				<button
					type="button"
					class="new-posts-badge"
					class:new-posts-badge--top={postOrder === "newest"}
					onclick={resumeLatestFollow}
					aria-label={unreadNewPostCount > 0
						? `最新の投稿へ移動（新着 ${unreadNewPostCount}件）`
						: "最新の投稿へ移動"}
					title="最新の投稿へ移動"
				>
					{#if postOrder === "oldest"}
						<span class="i-lucide-arrow-down latest-jump-icon" aria-hidden="true"></span>
					{:else}
						<span class="i-lucide-arrow-up latest-jump-icon" aria-hidden="true"></span>
					{/if}
					{#if unreadNewPostCount > 0}
						<span class="new-posts-count">新着 {unreadNewPostCount}件</span>
					{/if}
				</button>
			{/if}
		</div>
	</div>

	<aside class="sidebar-column scrollbar-thin-muted">
		<!-- ルームの情報は見出しにまとめたので、右の列はカバー（雰囲気づけの絵）とトレンドだけ。
		     カバーの無い作品（© 未確認など）は何も出さず、トレンドを上に詰める -->
		{#if data.anime && (data.anime.cover_url || data.user)}
			<div class="room-side-work">
				{#if data.anime.cover_url}
					<div class="room-side-cover-block">
						<a href="/anime/{data.anime.id}" class="room-side-cover">
							<img src={data.anime.cover_url} alt="{data.anime.title}のカバー" width="160" height="226">
						</a>
						<!-- カバーを出す場所には、権利表記を添える（作品詳細と同じ） -->
						{#if data.anime.copyright}
							<p class="room-side-copyright">{data.anime.copyright}</p>
						{/if}
					</div>
				{/if}
				<!-- カバーの横の空きに、作品への操作を小さな記号のボタンで縦に積む。オフのあいだは灰色の枠（青は「投稿する」に譲る）。
				     引用は横の投稿欄と紛らわしく、推薦は実況中に使わないので置かない -->
				{#if data.user}
					<div class="room-side-actions" class:room-side-actions--row={!data.anime.cover_url}>
						<button
							type="button"
							class="room-side-action"
							class:room-side-action--on={!!userEntry}
							onclick={() => (myListModalOpen = true)}
							aria-haspopup="dialog"
							aria-label={myListLabel}
							title={myListLabel}
						>
							<!-- 未登録は list-plus、登録済みは list-check（アニメ一覧のカードと同じ） -->
							<span
								class={userEntry ? "i-lucide-list-check" : "i-lucide-list-plus"}
								aria-hidden="true"
							></span>
						</button>
						<button
							type="button"
							class="room-side-action"
							onclick={() => (collectionModalOpen = true)}
							aria-haspopup="dialog"
							aria-label="コレクションに追加"
							title="コレクションに追加"
						>
							<span class="i-lucide-folder-plus" aria-hidden="true"></span>
						</button>
						{#if notifyVisible}
							<!-- 記号は目覚まし時計（ベルは「通知」の記号なので使わない）。オンはチェックつきにして、ボタンを青くする（カレンダーと同じ。マイリストの登録済みも同じ示し方）。押すたびに切り替わる -->
							<button
								type="button"
								class="room-side-action"
								class:room-side-action--on={!!notifySubscribed}
								onclick={toggleNotify}
								aria-pressed={!!notifySubscribed}
								aria-label="放送前リマインダー"
								title={notifyLabel}
							>
								<span
									class={notifySubscribed ? "i-lucide-alarm-clock-check" : "i-lucide-alarm-clock"}
									aria-hidden="true"
								></span>
							</button>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
		<TrendingPanel trending={data.trending} animeTrending={data.animeTrending} />
	</aside>
</div>

{#if data.anime && data.user}
	{#key data.anime.id}
		<MyListModal
			open={myListModalOpen}
			animeId={data.anime.id}
			animeTitle={data.anime.title}
			episodeCount={data.anime.episode_count}
			entry={userEntry}
			action="/anime?/upsertWatchlist"
			removeAction="/anime?/removeWatchlist"
			onsaved={handleMyListSaved}
			onclose={() => {
				myListModalOpen = false;
			}}
		/>
		{#if collectionModalOpen}
			<AddToCollectionModal
				animeId={Number(data.anime.id)}
				animeTitle={data.anime.title}
				onclose={() => {
					collectionModalOpen = false;
				}}
			/>
		{/if}
	{/key}
{/if}

<style>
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
/* ?post= で開いた投稿。少しの間だけ地の色を変え、ゆっくり戻す */
.anime-room-post {
	transition: background 0.6s;
}
.anime-room-post--target {
	background: var(--color-surface-hover);
}
/* 放送の開始・終了の線。左右に線を引き、真ん中に日時と局を置く */
.room-airing-line {
	display: flex;
	align-items: center;
	gap: 10px;
	margin: 10px 0;
	padding: 0 12px;
	color: var(--color-text-muted);
	font-size: var(--text-xs);
	font-weight: 700;
}
.room-airing-line::before,
.room-airing-line::after {
	flex: 1;
	height: 1px;
	background: var(--color-border-hover);
	content: "";
}
.room-airing-line-label {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	min-width: 0;
	font-variant-numeric: tabular-nums;
}
/* いま放送中の枠の開始の線だけ赤くする（終わった放送の線まで赤いと、いまの線と見分けがつかない） */
.room-airing-line--live {
	color: var(--color-danger);
}
.room-airing-line--live::before,
.room-airing-line--live::after {
	background: var(--color-danger);
}
/* 見出しの「放送中」。状態の表示なのでピル */
.room-on-air {
	order: 6;
	flex-shrink: 0;
	margin-left: 6px;
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 2px 10px;
	border: 1px solid var(--color-danger);
	border-radius: 999px;
	corner-shape: round;
	color: var(--color-danger);
	font-size: var(--text-xs);
	font-weight: 700;
	white-space: nowrap;
}

/* 前の投稿の読み込み中。一覧の上（新しい順は下）の端に重ねて出し、一覧の高さは変えない */
.room-older-loading {
	position: absolute;
	top: 8px;
	left: 50%;
	z-index: 4;
	padding: 3px 12px;
	border: 1px solid var(--color-border);
	border-radius: 999px;
	corner-shape: round;
	background: var(--color-surface);
	color: var(--color-text-muted);
	font-size: var(--text-xs);
	transform: translateX(-50%);
	pointer-events: none;
}
.room-older-loading--bottom {
	top: auto;
	bottom: 8px;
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
	/* 矢印だけのときに 40px の正円になる幅（記号 16px + 左右 11px + 枠 1px） */
	padding: 8px 11px;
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
/* 新しい順では最新が上の端にあるので、ボタンも上に置く（古い側の「読み込み中...」は下に出る） */
.new-posts-badge--top {
	top: 12px;
	bottom: auto;
	animation-name: new-posts-pop-top;
}

.new-posts-badge:hover {
	background: color-mix(in srgb, var(--color-surface) 84%, var(--color-primary));
}

/* 新着の件数は、ボタンの文字としてそのまま出す（中にもう 1 つ塗った枠を作らない） */
.new-posts-count {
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
@keyframes new-posts-pop-top {
	from {
		opacity: 0;
		transform: translate(-50%, -8px) scale(0.96);
	}
	to {
		opacity: 1;
		transform: translate(-50%, 0) scale(1);
	}
}

/* 並び順: 2択を並べたボタン（ux-guidelines） */
.post-order {
	display: inline-flex;
	grid-area: order;
	/* fieldset がもともと持つ余白と最小幅を消す */
	min-width: 0;
	margin: 0 0 0 12px;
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

/* ── 見出し ── */
/* 1段目: 作品名 ‹ 話数 ›・並び順。2段目: 状態・日時・局・件数 */
.room-header {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	/* 1段目は作品名と話数に使い、並び順は2段目の右に置く（どの幅でも同じ。1段目に並べると作品名が削られる）。
	   「放送中」は1段目の話数の右（.room-header-title の中）。列を分けると、放送中でないときも幅を取る */
	grid-template-areas:
		"title title"
		"meta order";
	align-items: center;
	gap: 4px 10px;
	order: 0;
	/* 縦に並べた列の中で縮ませない（並び順を変えて一覧の中身の高さが変わると、高さが変わっていた） */
	flex: 0 0 auto;
	margin-bottom: 8px;
	padding: 10px 12px;
	border-bottom: 1px solid var(--color-border);
}
/* 右の列のカバーと、その横の作品への操作。下の線でトレンドと区切る */
.room-side-work {
	display: flex;
	align-items: flex-start;
	gap: 8px;
	margin-bottom: 8px;
	padding: 0 0 16px 16px;
	border-bottom: 1px solid var(--color-border);
}
/* カバーは列の幅いっぱいにすると縦に長くなりトレンドを押し下げるので、160px に抑える */
.room-side-cover-block {
	flex: 0 0 160px;
	width: 160px;
	min-width: 0;
}
.room-side-cover {
	display: block;
	overflow: hidden;
	border-radius: var(--radius-xs);
	background: var(--color-surface-hover);
}
.room-side-cover img {
	display: block;
	width: 100%;
	height: auto;
	aspect-ratio: 400 / 566;
	object-fit: cover;
}
/* カバーを主役にするので、操作は記号だけの小さなボタンにして右上に積む */
.room-side-actions {
	display: flex;
	flex-direction: column;
	gap: 8px;
}
/* カバーの無い作品では横に並べる */
.room-side-actions--row {
	flex-direction: row;
}
.room-side-action {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 40px;
	height: 40px;
	padding: 0;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	background: transparent;
	color: var(--color-text-secondary);
	font-size: 18px;
	cursor: pointer;
	transition:
		background 0.12s,
		color 0.12s;
}
.room-side-action:hover {
	background: var(--color-surface-hover);
	color: var(--color-text);
}
/* オン（マイリストに登録済み・リマインダーあり）。記号のチェックに加えて、枠と記号を青くする
   （カレンダーのリマインダー、アニメ一覧のカードの登録済みと同じ示し方） */
.room-side-action--on {
	border-color: var(--color-accent);
	background: color-mix(in srgb, var(--color-accent) 15%, transparent);
	color: var(--color-accent);
}
.room-side-action--on:hover {
	background: color-mix(in srgb, var(--color-accent) 22%, transparent);
	color: var(--color-accent);
}
/* 権利表記（作品詳細のカバーの下と同じ大きさ・色） */
.room-side-copyright {
	margin: 6px 0 0;
	color: var(--color-text-muted);
	font-size: var(--text-2xs);
	line-height: 1.4;
	word-break: break-all;
}
.room-header-title {
	grid-area: title;
	display: flex;
	align-items: center;
	min-width: 0;
	/* ページの題名。右の列のない狭い列なので --text-lg（app.css の文字サイズの段階） */
	font-size: var(--text-lg);
	font-weight: 700;
	color: var(--color-text);
	white-space: nowrap;
}
/* 見出しと前後の話の中身を同じ行に並べ、order で「作品名 ❯ ‹ 第10話 ›」の順にする */
.room-title,
.room-episode-nav {
	display: contents;
	font: inherit;
}
/* 作品名は2行まで折り返す（1行だとスマホで8文字ほどしか入らず、続編の「第2期」など末尾の違いが読めない）。
   3行目からは「…」で省略する。「第10話」と前後の矢印は折り返さず、作品名の右に置く */
.room-header-title .anime-title-link {
	order: 1;
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	line-clamp: 2;
	/* 上下の余白があると、省略した3行目の頭が余白の中に見える */
	margin: 0 -2px;
	padding: 0 2px;
	white-space: normal;
	overflow-wrap: anywhere;
	line-height: 1.3;
}
.room-header-title .hierarchy-separator {
	order: 2;
}
/* 前後の矢印があるときは「❯」を出さない（「❯ ‹」と記号が続いて読みにくい）。矢印が区切りを兼ねる */
.room-header-title:has(.room-episode-step) .hierarchy-separator {
	display: none;
}
.room-header-title:has(.room-episode-step) .anime-title-link {
	margin-right: 6px;
}
.room-episode-step--prev {
	order: 3;
}
.room-header-title .room-name-label {
	order: 4;
}
.room-episode-step--next {
	order: 5;
}
/* 特番ルームは名前が長いので、作品名の右に並べず下の行に置く（並べると、作品名も名前も「…」で切れる）。
   1行目は「作品名 [放送中] …… [操作]」、2行目が特番の名前。名前は2行まで折り返し、3行目から省略する */
.room-header-title--stacked {
	display: grid;
	grid-template-columns: minmax(0, max-content) auto minmax(0, 1fr) auto;
	row-gap: 2px;
}
.room-header-title--stacked .anime-title-link {
	grid-area: 1 / 1;
}
.room-header-title--stacked .hierarchy-separator {
	display: none;
}
.room-header-title--stacked .room-on-air {
	grid-area: 1 / 2;
}
.room-header-title--stacked .room-header-actions {
	grid-area: 1 / 4;
}
.room-header-title--stacked .room-name-label {
	grid-area: 2 / 1 / 3 / -1;
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	line-clamp: 2;
	max-width: none;
	/* 作品名（--text-lg）の副題なので一段小さく。スマホ幅でも2行で44文字ほど入る */
	font-size: var(--text-md);
	line-height: 1.4;
	white-space: normal;
	overflow-wrap: anywhere;
}
.room-header-actions {
	display: inline-flex;
	order: 7;
	flex-shrink: 0;
	margin-left: auto;
	padding-left: 8px;
}
.room-name-label--solo {
	flex-shrink: 1;
	max-width: none;
}
/* 前後の話の矢印。指で押す端末は 40px、マウスでは行を詰める */
.room-episode-step {
	display: inline-flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: center;
	width: 40px;
	height: 40px;
	border-radius: var(--radius-xs);
	color: var(--color-text-secondary);
	font-size: 16px;
	text-decoration: none;
}
.room-episode-step:hover {
	background: var(--hover-bg);
	color: var(--color-text);
}
.room-header-meta {
	grid-area: meta;
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 2px 10px;
	min-width: 0;
	color: var(--color-text-muted);
	font-size: 12px;
	line-height: 1.4;
}
/* 日時とひと続きに読めるよう、間を詰める */
.room-header-when {
	display: inline-flex;
	gap: 4px;
}
/* 押すと放送の開始の線へ飛ぶ。青は主要な操作だけなので色は変えず、下線で押せると分かるようにする */
.room-header-when--jump {
	position: relative;
	/* 下線が「初回放送」と日時の間で切れないよう、ひと続きの文字として並べる */
	display: inline;
	padding: 0;
	border: 0;
	background: none;
	color: inherit;
	font: inherit;
	text-decoration: underline;
	text-decoration-color: var(--color-border-hover);
	text-underline-offset: 3px;
	cursor: pointer;
}
.room-header-when--jump:hover {
	text-decoration-color: currentColor;
}
/* 指で押せるよう、見た目はそのままで押せる範囲だけ縦 40px 以上に広げる（上の矢印に重ならないよう下へ） */
@media (pointer: coarse) {
	.room-header-when--jump::after {
		position: absolute;
		inset: -6px -4px -18px;
		content: "";
	}
}
/* 「更新が止まっています」は情報の並びから離し、右端（並び順のボタンの下）に置く。
   並び順のボタンが2段目の右に来る狭い幅では、情報の並びの続きのままにする */
@media (min-width: 641px) {
	.room-header-meta :global(.room-connection) {
		margin-left: auto;
	}
}
.room-header-date {
	color: var(--color-text-secondary);
	font-variant-numeric: tabular-nums;
}
.room-header-meta .event-posts-count {
	font-size: inherit;
}
.room-header-ended {
	padding: 1px 6px;
	border-radius: var(--radius-xs);
	background: var(--color-surface-hover);
	color: var(--color-text-secondary);
	font-size: 10px;
	font-weight: 700;
}
@media (pointer: fine) {
	.room-episode-step {
		width: 26px;
		height: 26px;
	}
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

	.room-page-container .room-post-list {
		padding-bottom: 14px;
	}

	.room-page-container .new-posts-badge:not(.new-posts-badge--top) {
		bottom: 8px;
	}
	.room-page-container .new-posts-badge--top {
		top: 8px;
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

@media (min-width: 961px) and (max-width: 1160px) {
	.room-page-container > .sidebar-column {
		display: none;
	}
}
</style>
