import { untrack } from "svelte";
import {
	applyPostStates,
	carryOverOlderPosts,
	cursorOfLast,
	fetchRoomPostPages,
	mergeRoomPosts,
	type RoomPostCursor,
	type RoomPostPage,
	selectStateCheckIds,
} from "#lib/room-live-sync.ts";
import type { LiveRoomData } from "#lib/types/live-room.ts";
import type { Post } from "#lib/types.ts";
import {
	createRoomConnectionState,
	ROOM_LIVE_FETCH_TIMEOUT_MS,
	ROOM_LIVE_MAX_PAGES,
	ROOM_STATE_MAX_IDS,
	ROOM_STATE_MAX_REPLY_IDS,
	type RoomConnectionEvent,
	reduceRoomConnection,
} from "#lib/utils/room-connection.ts";

/** Realtime の通知をまとめる時間。投稿が続く間、見ている全員が1件ごとに差分APIを叩かないよう少し待つ */
const REALTIME_FETCH_DELAY_MS = 1000;

/** 裏に回したタブでは取りに行かない（戻ったときにまとめて追いつく） */
export function isPageHidden(): boolean {
	return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/**
 * 実況ルームの投稿の一覧とライブ更新。
 *
 * - load で読んだ投稿（data.posts）に、ライブ更新・前の投稿の読み足しで取った投稿を ID でまとめる
 * - Realtime の INSERT を合図に差分APIで新着を取り、定期取得を予備に使う
 * - 表示中の投稿が今も見えるかと返信数を、定期的に確かめ直す（削除・非表示は Realtime で届かない）
 * - ルーム全体の件数を、読み込んだ時点の件数から足し引きする
 *
 * いつ購読・定期取得するか（受付中か、画面に出ているか）は画面が決め、subscribeRealtime() と
 * startPolling() を $effect から呼ぶ
 */
export class RoomLiveFeed {
	readonly #data: () => LiveRoomData;

	/** ライブ更新・読み足しで取った投稿（load 由来の data.posts とは別に持ち、ID でまとめる） */
	extraPosts = $state<Post[]>([]);
	/** 再確認で見えなくなった投稿・返信（削除・管理者非表示・ブロック・ミュート）（#324 #559） */
	hiddenPostIds = $state<Set<string>>(new Set());
	/** 再確認で更新された返信数 */
	replyCountOverrides = $state<Map<string, number>>(new Map());
	/** ライブ更新の接続状態（Realtime の購読状態と差分APIの成否を畳み込んだもの） */
	connection = $state(createRoomConnectionState());
	/** 手動再接続でチャンネルを張り直すための番号。購読する $effect の依存にする */
	realtimeGeneration = $state(0);
	reconnecting = $state(false);
	/** 読み込んだ分より前にも投稿があるか */
	hasOlderPosts = $state(false);
	loadingOlder = $state(false);

	// ルーム全体の件数は、読み込んだ時点にサーバーで数えた数に、そのあと届いた新着と見えなくなった投稿を足し引きする
	#liveAddedCount = $state(0);
	// 数えたあとに見えなくなった投稿（削除・非表示など）。返信は件数に入らないので数えない
	#removedSinceCount = $state(0);

	/** 新着取得の境界。表示中の投稿ではなく、取得した行の境界で進める（#320） */
	#liveCursor: RoomPostCursor | null = null;
	/** 前へ読み足す境界。ミュート・ブロックで全部除外されたページでも先へ進めるよう、取得した行で進める */
	#olderCursor: RoomPostCursor | null;
	/** load のやり直しで引き継いだ古い投稿の ID。次の再確認で、件数の上限に関係なく確かめる（#390） */
	readonly #pendingStateCheckIds = new Set<string>();
	/** 返信欄を開いている投稿 → 表示中の返信の ID（新しい順）。再確認で返信も確かめる（#559） */
	readonly #openReplyIds = new Map<string, string[]>();
	#previousBasePosts: Post[];
	#fetching = false;
	// 取得中にまた取りに行く理由（新着の通知・自分の投稿）ができた。終わったらもう一度取る。
	// 捨てると、取得中に届いた投稿が次の通知か定期取得（最大15〜60秒）まで出ない
	#refetchRequested = false;
	#realtimeFetchTimer: ReturnType<typeof setTimeout> | undefined;
	/** 待っている間に Realtime が知らせてきた投稿の ID。全部もう表示済みなら取りに行かない */
	readonly #realtimePendingIds = new Set<string>();
	/** ID の分からない通知が来た（行が届かなかった）。そのときは必ず取る */
	#realtimePendingUnknown = false;
	#resyncing = false;

	/** 表示する投稿（古い順）。見えなくなった投稿を除き、返信数の更新を反映する */
	readonly allPosts: Post[];
	/** ルーム全体の件数。数えられなかったときは読み込んだ件数 */
	readonly postCount: number;

	constructor(data: () => LiveRoomData) {
		this.#data = data;
		this.allPosts = $derived(
			mergeRoomPosts(this.#data().posts, this.extraPosts, this.hiddenPostIds, this.replyCountOverrides),
		);
		this.postCount = $derived.by(() => {
			const counted = this.#data().room.post_count;
			if (counted == null) return this.allPosts.length;
			return Math.max(this.allPosts.length, counted + this.#liveAddedCount - this.#removedSinceCount);
		});
		// ルームごとに作り直されるので、最初の値だけを使う
		const initial = untrack(data);
		this.hasOlderPosts = initial.room.has_older_posts ?? false;
		this.#olderCursor = initial.room.older_cursor ?? null;
		this.#previousBasePosts = initial.posts;
	}

	/** load をやり直したら（room は毎回新しいオブジェクト）、数え直した件数に合わせて足し引きを戻す */
	resetCount(): void {
		this.#liveAddedCount = 0;
		this.#removedSinceCount = 0;
	}

	/**
	 * load をやり直して data.posts が置き換わったとき（自分で投稿を削除した直後など）、前の最新ページの古い側を
	 * 残して「前の投稿を読み込む」の境界と連続させる（#390）。引き継いだ投稿は次の再確認で必ず確かめる
	 */
	syncBasePosts(base: Post[]): void {
		const carried = carryOverOlderPosts(this.#previousBasePosts, base, this.extraPosts);
		if (carried !== this.extraPosts) {
			const known = new Set(this.extraPosts.map((post) => post.id));
			for (const post of carried) if (!known.has(post.id)) this.#pendingStateCheckIds.add(post.id);
			this.extraPosts = carried;
		}
		this.#previousBasePosts = base;
	}

	/** 返信欄で表示中の返信（新しい順）。閉じたら空。再確認に含める（#559） */
	handleOpenRepliesChange = (postId: string, replyIds: string[]): void => {
		if (replyIds.length > 0) this.#openReplyIds.set(postId, replyIds);
		else this.#openReplyIds.delete(postId);
	};

	dispatch(event: RoomConnectionEvent): void {
		// effect 内（購読コールバックや初回取得）から呼ばれても connection を依存に登録しない
		this.connection = untrack(() => reduceRoomConnection(this.connection, event));
	}

	/** 差分APIのクエリでルームを指す名前 */
	#roomParam(): string {
		const kind = this.#data().room.kind;
		if (kind === "event") return "event_id";
		if (kind === "episode_room") return "episode_room_id";
		return "session_id";
	}

	/** 差分 API を1ページ分叩く。非成功応答・例外・タイムアウトは null */
	#fetchPage = async (cursor: RoomPostCursor | null): Promise<RoomPostPage | null> => {
		const roomId = this.#data().room.session_id;
		// ルームがまだ無い話は、読み足すものが無い
		if (!roomId) return null;
		const params = new URLSearchParams({ [this.#roomParam()]: roomId });
		if (cursor) {
			params.set("after_created_at", cursor.createdAt);
			params.set("after_id", cursor.id);
		}
		try {
			// ハングした fetch が取得中のまま残り、ポーリングを塞がないようタイムアウトを付ける
			const res = await fetch(`/api/rooms/posts?${params}`, {
				signal: AbortSignal.timeout(ROOM_LIVE_FETCH_TIMEOUT_MS),
			});
			if (!res.ok) return null;
			return (await res.json()) as RoomPostPage;
		} catch {
			return null;
		}
	};

	/**
	 * 件数を数えたあとに作られた投稿の数。最初の100件より後ろの既存の投稿もライブ更新で取り込むので、
	 * 画面に無かった投稿をすべて足すと、件数に含まれている投稿を二重に数える
	 */
	#countPostsAfterCount(posts: readonly Post[]): number {
		const countedAtIso = this.#data().room.post_count_at;
		const countedAt = countedAtIso ? Date.parse(countedAtIso) : Number.NEGATIVE_INFINITY;
		return posts.filter((post) => Date.parse(post.created_at) > countedAt).length;
	}

	/**
	 * 取得済みの境界より後ろの新着を古い順に取り、extraPosts に追加する（#320）。
	 * 続きがある間はページを追うので、バックグラウンドから戻って未受信が100件を超えていても取りこぼさない。
	 * 成否は接続状態に反映し、失敗したらそこまでの境界を残して次回その続きから取る。
	 */
	fetchNewPosts = async (): Promise<void> => {
		if (this.#fetching) {
			this.#refetchRequested = true;
			return;
		}
		this.#fetching = true;
		this.#refetchRequested = false;
		this.dispatch({ type: "fetch_start" });
		try {
			const result = await fetchRoomPostPages(
				this.#fetchPage,
				this.#liveCursor ?? cursorOfLast(this.allPosts),
				ROOM_LIVE_MAX_PAGES,
			);
			this.#liveCursor = result.cursor;
			const seen = new Set(this.allPosts.map((post) => post.id));
			const fresh = result.posts.filter((post) => !seen.has(post.id) && !this.hiddenPostIds.has(post.id));
			if (fresh.length > 0) {
				this.extraPosts = [...this.extraPosts, ...fresh];
				this.#liveAddedCount += this.#countPostsAfterCount(fresh);
			}
			this.dispatch(
				result.ok ? { type: "fetch_success", at: Date.now() } : { type: "fetch_failure", at: Date.now() },
			);
		} finally {
			this.#fetching = false;
		}
		if (this.#refetchRequested) void this.fetchNewPosts();
	};

	/** もう表示しているか、見えなくなったと分かっている投稿 */
	#isKnownPost(id: string): boolean {
		return this.hiddenPostIds.has(id) || this.allPosts.some((post) => post.id === id);
	}

	/**
	 * Realtime の新着の通知。少し待ってからまとめて1回取る。
	 * 自分の投稿は投稿した直後に取り込み済みなので、通知の投稿が全部表示済みなら取りに行かない
	 */
	#scheduleRealtimeFetch = (payload?: { new?: { id?: unknown } }): void => {
		if (isPageHidden()) return;
		const id = payload?.new?.id;
		if (typeof id === "string") {
			if (this.#isKnownPost(id)) return;
			this.#realtimePendingIds.add(id);
		} else {
			this.#realtimePendingUnknown = true;
		}
		if (this.#realtimeFetchTimer) return;
		this.#realtimeFetchTimer = setTimeout(() => {
			this.#realtimeFetchTimer = undefined;
			const needed =
				this.#realtimePendingUnknown ||
				[...this.#realtimePendingIds].some((pendingId) => !this.#isKnownPost(pendingId));
			this.#realtimePendingIds.clear();
			this.#realtimePendingUnknown = false;
			if (needed) void this.fetchNewPosts();
		}, REALTIME_FETCH_DELAY_MS);
	};

	/**
	 * 表示中の投稿が今も見えるかと返信数を確かめ直す（#324 #347）。
	 * Realtime は INSERT しか購読しておらず、削除・管理者非表示・返信の追加は届かないため、
	 * ポーリングと同じ間隔、および load のやり直し（自分で削除した直後など）のたびに確かめる。
	 */
	resyncPostStates = async (): Promise<void> => {
		const posts = this.allPosts;
		if (this.#resyncing || posts.length === 0) return;
		this.#resyncing = true;
		try {
			// 新しい側から上限件数まで（古い投稿の変化は見落としても影響が小さい）。
			// ただし load のやり直しで引き継いだ古い投稿は、削除済みかもしれないので必ず確かめる（#390 / #396 Codex）。
			// 開いている返信欄の返信も確かめ、見えなくなった返信を返信欄から外す（#559）
			const visibleIds = new Set(posts.map((post) => post.id));
			const pending = [...this.#pendingStateCheckIds].filter((id) => visibleIds.has(id));
			const ids = selectStateCheckIds({
				pending,
				replyLists: [...this.#openReplyIds.values()],
				posts: posts.map((post) => post.id),
				max: ROOM_STATE_MAX_IDS,
				maxReplies: ROOM_STATE_MAX_REPLY_IDS,
			});
			const res = await fetch("/api/rooms/posts/state", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ ids }),
				signal: AbortSignal.timeout(ROOM_LIVE_FETCH_TIMEOUT_MS),
			});
			if (!res.ok) return;
			const { visible } = (await res.json()) as { visible: Record<string, number> };
			for (const id of ids) this.#pendingStateCheckIds.delete(id);
			for (const id of this.#pendingStateCheckIds) if (!visibleIds.has(id)) this.#pendingStateCheckIds.delete(id);
			const next = applyPostStates(ids, visible, this.hiddenPostIds, this.replyCountOverrides);
			if (!next.changed) return;
			this.#removedSinceCount += ids.filter(
				(id) => visibleIds.has(id) && !this.hiddenPostIds.has(id) && next.hidden.has(id),
			).length;
			this.hiddenPostIds = next.hidden;
			this.replyCountOverrides = next.replyCounts;
		} catch {
			// 次回のポーリングで確かめ直す
		} finally {
			this.#resyncing = false;
		}
	};

	/** 新着と投稿の状態の両方を、すぐに取りに行く（回線の復帰・タブに戻ったとき） */
	catchUp(): void {
		void this.fetchNewPosts();
		void this.resyncPostStates();
	}

	/** 手動再接続: Realtime チャンネルを張り直し、差分APIを即時に叩いて追いつく */
	reconnect = async (): Promise<void> => {
		if (this.reconnecting) return;
		this.reconnecting = true;
		try {
			this.dispatch({ type: "reconnect" });
			this.realtimeGeneration += 1;
			await this.fetchNewPosts();
			void this.resyncPostStates();
		} finally {
			this.reconnecting = false;
		}
	};

	/**
	 * Realtime の INSERT を購読し、通知を合図に差分APIを叩く。入室直後にも一度取る（購読完了までの取りこぼしも拾う）。
	 * 購読状態は接続状態に反映する。戻り値は購読をやめる関数
	 */
	subscribeRealtime(): () => void {
		const { room, supabase } = untrack(this.#data);
		const filter =
			room.kind === "event"
				? `event_id=eq.${room.session_id}`
				: room.kind === "episode_room"
					? `episode_room_id=eq.${room.session_id}`
					: `broadcast_room_session_id=eq.${room.session_id}`;
		// 購読をやめたあとに届く旧チャンネルの CLOSED を、新しい状態に混ぜない
		let active = true;
		const channel = supabase
			.channel(`room-${room.session_id}`)
			.on(
				"postgres_changes",
				{ event: "INSERT", schema: "public", table: "posts", filter },
				this.#scheduleRealtimeFetch,
			);
		// Realtime は、タブに戻ったときなどに覚えたトークンを使い続ける。二段階認証のコードを入れた直後は
		// コード待ちのときのトークンのままで、posts がコード待ちに見えない（migration 212）ため新着が届かない。
		// 購読の前に今のトークンを取り直す。取り直せなくても、覚えているトークンで購読する
		void supabase.realtime
			.setAuth()
			.catch(() => {})
			.then(() => {
				if (!active) return;
				channel.subscribe((subscribeStatus) => {
					if (!active) return;
					this.dispatch({ type: "realtime", status: subscribeStatus });
				});
			});
		// 「最終更新」を確定させる。allPosts 等を呼び出し元の effect の依存にしないよう untrack で呼ぶ
		untrack(() => void this.fetchNewPosts());
		return () => {
			active = false;
			clearTimeout(this.#realtimeFetchTimer);
			this.#realtimeFetchTimer = undefined;
			this.#realtimePendingIds.clear();
			this.#realtimePendingUnknown = false;
			void supabase.removeChannel(channel);
		};
	}

	/** Realtime が無効な環境向けの定期取得。裏に回したタブでは取らない。戻り値はやめる関数 */
	startPolling(intervalMs: number): () => void {
		const pollId = setInterval(() => {
			if (isPageHidden()) return;
			this.catchUp();
		}, intervalMs);
		return () => clearInterval(pollId);
	}

	/**
	 * 古い側を1ページ読み足す。onInsert は取った投稿を一覧へ入れる直前に呼ぶ
	 * （画面が、読み足した投稿を新着に数えないようにし、表示位置を保つための高さを測る）
	 */
	async loadOlderPosts(onInsert?: (older: Post[]) => void): Promise<boolean> {
		const first = this.allPosts[0];
		const cursor = this.#olderCursor ?? (first ? { createdAt: first.created_at, id: first.id } : null);
		const roomId = this.#data().room.session_id;
		if (this.loadingOlder || !this.hasOlderPosts || !cursor || !roomId) return false;
		this.loadingOlder = true;
		try {
			const params = new URLSearchParams({
				[this.#roomParam()]: roomId,
				before_created_at: cursor.createdAt,
				before_id: cursor.id,
			});
			const res = await fetch(`/api/rooms/posts?${params}`, {
				signal: AbortSignal.timeout(ROOM_LIVE_FETCH_TIMEOUT_MS),
			});
			if (!res.ok) return false;
			const page = (await res.json()) as RoomPostPage;
			const seen = new Set(this.allPosts.map((post) => post.id));
			const older = page.posts.filter((post) => !seen.has(post.id) && !this.hiddenPostIds.has(post.id));
			onInsert?.(older);
			this.extraPosts = [...older, ...this.extraPosts];
			this.hasOlderPosts = page.hasMore;
			this.#olderCursor = page.nextCursor ?? this.#olderCursor;
			return true;
		} catch {
			return false;
		} finally {
			this.loadingOlder = false;
		}
	}
}
