<script lang="ts">
import type { MylistActivity } from "#lib/activity.ts";
import { createAppendedList, fetchListPage } from "#lib/appended-list.svelte.ts";
import ActivityFeed from "#lib/components/ActivityFeed.svelte";
import AnimeIcon from "#lib/components/AnimeIcon.svelte";
import AnimePosterTile from "#lib/components/AnimePosterTile.svelte";
import CloseButton from "#lib/components/CloseButton.svelte";
import FollowSuggestions from "#lib/components/FollowSuggestions.svelte";
import LiveRoomsPanel from "#lib/components/LiveRoomsPanel.svelte";
import LiveRoomsStrip from "#lib/components/LiveRoomsStrip.svelte";
import LoadMoreButton from "#lib/components/LoadMoreButton.svelte";
import Modal from "#lib/components/Modal.svelte";
import PostCardSkeleton from "#lib/components/PostCardSkeleton.svelte";
import PostComposer, { type ComposerStatus } from "#lib/components/PostComposer.svelte";
import PostRow from "#lib/components/PostRow.svelte";
import { listenPostDeleted } from "#lib/components/post/post-deleted.ts";
import SeoMeta from "#lib/components/SeoMeta.svelte";
import TimelineLiveRun from "#lib/components/TimelineLiveRun.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import WelcomeCard from "#lib/components/WelcomeCard.svelte";
import { createLatestResolved } from "#lib/latest-resolved.svelte.ts";
import { composeOpen } from "#lib/stores/compose.ts";
import type { TimelineCursor } from "#lib/timeline-cursor.ts";
import type { Post } from "#lib/types.ts";
import { groupLiveRuns } from "#lib/utils/live-runs.ts";
import { replaceState } from "$app/navigation";
import type { PageProps } from "./$types";

/** スケルトンの枚数（タイムラインの典型的な表示密度に合わせた仮枠） */
const SKELETON_COUNT = 12;
const NO_ACTIVITY = { items: [], nextCursor: null };

/** タブごとの先頭のページ */
const TAB_HREFS = { all: "/", following: "/?tab=following", activity: "/?tab=activity" } as const;

let { data }: PageProps = $props();
// 投稿欄で外した（または投稿した）コレクションのシェア。モーダルを開き直しても付け直さない
let clearedCollectionShareId = $state<string | null>(null);
// 投稿した、または投稿画面の「破棄する」で捨てた、引用やシェアの初期値。開き直しても入れ直さない
let initialValuesSpent = $state(false);

type PageExtras = Awaited<PageProps["data"]["pageExtras"]>;

/**
 * リンクで渡された引用・シェアを見分ける鍵。
 * URL の掃除（replaceState）はアドレスバーを書き換えるだけで、SvelteKit が覚えている URL には
 * `?share_collection=…` などが残る。投稿やいいねのあとの読み直しでも同じ引用・シェアが返ってくるので、
 * 「新しいリンクで開いた」のか「同じリンクのまま読み直しただけ」なのかを、この鍵で見分ける
 */
function initialShareKey(extras: PageExtras): string | null {
	if (extras.initialExchangeShare) return `exchange:${extras.initialExchangeId ?? ""}`;
	if (extras.initialCollectionShare) return `collection:${extras.initialCollectionShare.id}`;
	if (extras.initialAnime) return `anime:${extras.initialAnime.id}`;
	return null;
}

/** 投稿欄に最初から入れておく引用・共有。使い終えたあとは空にする（モーダルは開くたびに作り直されるため） */
function composerInitialValues(extras: PageExtras) {
	if (initialValuesSpent) {
		return { initialAnime: null, initialContent: "", initialExchangeId: null, initialExchangeShare: null };
	}
	return {
		initialAnime: extras.initialAnime,
		initialContent: extras.initialContent,
		initialExchangeId: extras.initialExchangeId,
		initialExchangeShare: extras.initialExchangeShare,
	};
}

// data.timeline は deferred Promise。load が再実行されて新しい Promise になっても、
// 解決するまでは前回の一覧を表示し続ける（スケルトンは初回だけ、#100）。
// タブや「さらに読み込む」のカーソルが変わったときは別の一覧なので保持しない
const timeline = createLatestResolved(
	() => data.timeline,
	// アカウント切替（invalidateAll でページは作り直されない）でも前のアカウントの一覧を見せない
	() => `${data.user?.id ?? ""}:${data.tab}:${data.before ?? ""}`,
);

// data.pageExtras（投稿フォームの初期値・サイド情報）も deferred Promise。
// {#await} で包むと load の再実行で Promise が差し替わるたびに待機表示へ戻り、投稿フォームが
// 作り直されて、アニメ詳細からの引用やアニメボトルの共有の初期値が消える（#294）。
// 最後に解決した値を保持し、フォームは初回の解決後ずっと同じインスタンスを使う
// ユーザーが変わったら（アカウント切替）保持値を捨てて待機表示に戻し、投稿フォームも作り直す。
// 前のアカウントの視聴中作品や打ちかけの本文を別アカウントに持ち越さないため
const pageExtras = createLatestResolved(
	() => data.pageExtras,
	() => data.user?.id ?? "",
);

// 別の引用・シェアのリンクで開いたときだけ、外した・使い終えた覚えを消す。
// 読み直すたびに消すと、投稿した直後の読み直しで、いま投稿したシェアが投稿欄に付き直す
let seenShareKey: string | null | undefined;
$effect(() => {
	const extras = pageExtras.value;
	if (!extras) return;
	const key = initialShareKey(extras);
	if (key === seenShareKey) return;
	seenShareKey = key;
	clearedCollectionShareId = null;
	initialValuesSpent = false;
});

// アクティビティ（181）。アクティビティのタブ以外では null
const activity = createLatestResolved(
	() => data.activity ?? NO_ACTIVITY,
	() => `${data.user?.id ?? ""}:${data.tab}:${data.before ?? ""}`,
);

// 表示名もアイコンも未設定（初期設定で飛ばした）なら、案内でプロフィールの編集へ誘う
const profileIncomplete = $derived(
	data.profile !== null && data.profile !== undefined && !data.profile.display_name && !data.profile.avatar_url,
);
let homeSidebarSlot = $state<HTMLElement | null>(null);
let homeSidebarReady = $state(false);

// スマホの投稿画面。「投稿」ボタンと残り文字数は見出しに出す（投稿欄の横に置くと、打つ場所が8文字ほどに狭まる）
const COMPOSE_FORM_ID = "compose-modal-form";
let modalComposer = $state<ReturnType<typeof PostComposer>>();
let composeStatus = $state<ComposerStatus>();
// 書きかけがあるまま閉じようとしたとき、残すか破棄するかを尋ねる
let closeAskOpen = $state(false);

function closeModal() {
	closeAskOpen = false;
	composeOpen.set(false);
}

/** 「×」・Esc・背景のクリック。書きかけがあれば尋ね、無ければそのまま閉じる */
function requestCloseModal() {
	if (composeStatus?.submitting) return;
	if (composeStatus?.hasDraft) closeAskOpen = true;
	else closeModal();
}

function discardAndCloseModal() {
	modalComposer?.discardDraft();
	initialValuesSpent = true;
	closeModal();
}

/** 投稿欄に最初から付けておくコレクションのシェア。外した・使い終えたあとは付けない */
function initialCollectionShareFor(extras: PageExtras) {
	const share = extras.initialCollectionShare;
	if (!share || initialValuesSpent || share.id === clearedCollectionShareId) return null;
	return share;
}

/** 投稿できた。リンクで渡された引用・シェアは使い終えたので、投稿画面を開き直しても入れ直さない */
function markInitialValuesSpent() {
	initialValuesSpent = true;
}

// 「さらに読み込む」は、続きをその場で下に足す（別のページへは移らない）。
// 先頭のページは load が返し、足した分は画面側で持つ。投稿や削除のあとの読み直しで取り直すのは先頭だけ
const listKey = () => `${data.user?.id ?? ""}:${data.tab}:${data.before ?? ""}`;

/** 続きの1ページ（一覧だけ。右の列や投稿欄の分は取らない） */
function fetchMore<T>(tab: "all" | "following" | "activity", cursor: TimelineCursor) {
	return fetchListPage<T>("/api/timeline", cursor, { tab });
}

const postsFirstPage = $derived(
	timeline.value ? { items: timeline.value.posts, nextCursor: timeline.value.nextCursor } : null,
);
const postList = createAppendedList<Post>({
	first: () => postsFirstPage,
	key: listKey,
	// フォロー中では、リポストはリポストされた時刻の位置に並ぶ
	position: (post) => ({ createdAt: post.repost_context?.created_at ?? post.created_at, id: post.id }),
	fetchPage: (cursor) => fetchMore<Post>(data.tab === "following" ? "following" : "all", cursor),
});
const activityList = createAppendedList<MylistActivity>({
	first: () => activity.value,
	key: listKey,
	position: (item) => ({ createdAt: item.created_at, id: item.id }),
	fetchPage: (cursor) => fetchMore<MylistActivity>("activity", cursor),
});

// 自分で削除した投稿は、足した分からも外す（読み直しで取り直すのは先頭のページだけなので）
$effect(() => listenPostDeleted((id) => postList.remove(id)));

$effect(() => {
	if (!homeSidebarSlot) return;

	function updateHomeSidebarMetrics() {
		if (!homeSidebarSlot) return;
		const rect = homeSidebarSlot.getBoundingClientRect();
		homeSidebarSlot.style.setProperty("--home-sidebar-left", `${rect.left}px`);
		homeSidebarSlot.style.setProperty("--home-sidebar-top", `${rect.top}px`);
		homeSidebarSlot.style.setProperty("--home-sidebar-width", `${rect.width}px`);
		homeSidebarReady = true;
	}

	updateHomeSidebarMetrics();
	const resizeObserver = new ResizeObserver(updateHomeSidebarMetrics);
	resizeObserver.observe(homeSidebarSlot);
	window.addEventListener("resize", updateHomeSidebarMetrics);

	return () => {
		resizeObserver.disconnect();
		window.removeEventListener("resize", updateHomeSidebarMetrics);
	};
});

// 投稿画面を開いた（URL を掃除した）引用・シェアの鍵
let openedShareKey: string | null = null;
$effect(() => {
	let active = true;
	void data.pageExtras.then((extras) => {
		if (!active) return;
		const key = initialShareKey(extras);
		// 同じリンクのまま読み直しただけ（投稿やいいねのあと）なら、投稿画面を開き直さない。
		// 開き直すと、投稿したのに画面が閉じず、同じシェアをもう一度投稿できてしまう
		if (key === openedShareKey) return;
		openedShareKey = key;
		if (!key || !data.profile) return;
		if (window.matchMedia("(max-width: 960px)").matches) {
			composeOpen.set(true);
		}
		// 引用パラメータを URL から消す（再読み込みや「戻る→進む」で二重に付かないように）。
		// goto だと同じページの load が再実行されるので、URL だけを書き換える
		const url = new URL(window.location.href);
		url.searchParams.delete("quote_anime");
		url.searchParams.delete("share_exchange");
		url.searchParams.delete("share_collection");
		url.hash = "";
		replaceState(url.toString(), {});
	});
	return () => {
		active = false;
	};
});
</script>

<SeoMeta title={data.user ? "タイムライン - Anipolis" : "Anipolis — アニメファンのためのSNS"} />

<div class="page-container">
	<div class="feed-column">
		<!-- Desktop: composer / landing hero -->
		<div class="composer-desktop" class:composer-desktop--fab={Boolean(data.profile)} id="compose">
			{#if data.profile}
				{#if pageExtras.value}
					{@const extras = pageExtras.value}
					<PostComposer
						username={data.profile.username}
						displayName={data.profile.display_name}
						avatarUrl={data.profile.avatar_url}
						{...composerInitialValues(extras)}
						initialCollectionShare={initialCollectionShareFor(extras)}
						oncollectionsharecleared={(id) => (clearedCollectionShareId = id)}
						{clearedCollectionShareId}
						watchingAnime={extras.watchingAnime}
						onsubmitsuccess={markInitialValuesSpent}
					/>
				{:else if pageExtras.error}
					<div class="home-deferred-error" role="alert" data-deferred-error="true">
						投稿フォームを読み込めませんでした。<a href="/">再読み込み</a>
					</div>
				{:else}
					<div class="composer-loading" role="status" aria-label="投稿フォームを読み込み中"></div>
				{/if}
			{:else if data.session}
				<div class="auth-gate">
					<p>ようこそ！<a href="/settings">設定</a>を確認してから投稿できます。</p>
				</div>
			{:else}
				<div class="home-welcome">
					<div>
						<strong>いま観ている、そのひとこと。</strong>
						<p>同じアニメを観ている人と、感想を気軽に。</p>
					</div>
					<a href="/auth" class="btn btn-primary">ログイン / 登録</a>
				</div>
			{/if}
		</div>

		<!-- はじめての人への案内。プロフィール（表示名・アイコン）が未設定の人にも出し、案内の先頭でプロフィールの編集へ誘う。
		     フォロー中タブでは、おすすめはタブの空の表示に出す（同じ一覧を 2 か所に並べない） -->
		{#if data.user && (pageExtras.value?.welcome.show || profileIncomplete)}
			<WelcomeCard
				userId={data.user.id}
				profileEditHref={profileIncomplete && data.profile
					? `/profile/${data.profile.username}?edit=profile`
					: null}
				listEmpty={pageExtras.value?.welcome.listEmpty ?? false}
				followsNobody={pageExtras.value?.welcome.followsNobody ?? false}
				suggestions={pageExtras.value?.welcome.suggestions ?? []}
				suggestionsElsewhere={data.tab === "following"}
			/>
		{/if}

		{#if data.user}
			<div class="timeline-tabs">
				<a href="/" class="timeline-tab" class:active={data.tab === "all"}> 全体 </a>
				<a href="/?tab=following" class="timeline-tab" class:active={data.tab === "following"}> フォロー中 </a>
				<a href="/?tab=activity" class="timeline-tab" class:active={data.tab === "activity"}>
					アクティビティ
				</a>
			</div>
			<!-- 右の列が出ない幅では、いま放送中のルームをタイムラインのいちばん上に帯で出す（無ければ出ない） -->
			{#if pageExtras.value}
				<LiveRoomsStrip rooms={pageExtras.value.liveRooms} />
			{/if}
		{/if}

		{#if !data.user}
			<!-- 投稿の一覧は登録した人だけに見せる。未ログインでも作品とカレンダーは見られる -->
			<div class="home-guest">
				<p>投稿は登録すると読めるようになります。</p>
				<div class="home-guest-links">
					<!-- 灰色の文字だけだと押せると分からないので、補助のボタン（灰色の枠）に記号を添える（#706） -->
					<a href="/anime" class="btn btn-secondary"><AnimeIcon size={16} />アニメを探す</a>
					<a href="/schedule" class="btn btn-secondary"
						><span class="i-lucide-calendar" aria-hidden="true"></span>放送カレンダー</a
					>
				</div>
			</div>
			<!-- 案内の下が空いたままにならないよう、人気の作品を並べる。どれも作品ページへ行ける（#706） -->
			{#if (pageExtras.value?.guestPopularAnime.length ?? 0) > 0}
				<section class="home-guest-popular" aria-labelledby="home-guest-popular-title">
					<h2 id="home-guest-popular-title">人気のアニメ</h2>
					<ol class="home-guest-popular-grid">
						{#each pageExtras.value?.guestPopularAnime ?? [] as anime (anime.id)}
							<li>
								<AnimePosterTile
									href="/anime/{anime.id}"
									title={anime.title}
									coverUrl={anime.cover_url}
								/>
							</li>
						{/each}
					</ol>
				</section>
			{/if}
		{:else if data.tab === "activity"}
			<!-- 自分とフォロー中の人のマイリストの動き（181・195） -->
			{#if activity.error}
				<div class="home-deferred-error" role="alert" data-deferred-error="true">
					アクティビティを読み込めませんでした。<a href={TAB_HREFS.activity}>再読み込み</a>
				</div>
			{:else if activity.value === null}
				<div class="posts-loading-spinner" role="status" aria-label="アクティビティを読み込み中">
					<div class="spinner" aria-hidden="true"></div>
					<span>読み込み中…</span>
				</div>
			{:else}
				{@const page = activityList}
				{#if data.before}
					<a href={TAB_HREFS.activity} class="timeline-back-link">← 新しいアクティビティに戻る</a>
				{/if}
				{#if page.items.length === 0 && !page.nextCursor}
					<div class="empty-state">
						<p>
							マイリストの動きはまだありません。<br>
							あなたやフォローしている人が作品を視聴予定・視聴中・完了にすると、ここに流れます。
						</p>
					</div>
				{:else}
					<ActivityFeed items={page.items} canLike={Boolean(data.profile)} viewerId={data.user?.id} />
					{#if page.nextCursor}
						<LoadMoreButton loading={page.loading} failed={page.failed} onclick={page.loadMore} />
					{/if}
				{/if}
			{/if}
		{:else}
			<!--
			data.timeline は deferred Promise（{ posts, nextCursor }）。
			- 初回の待機中: スピナー + スケルトンカードを表示してレイアウトシフトを最小化
			- 解決後: 実際の投稿カードに差し替え。再取得中は前回の一覧を保持する
			- エラー時: 再読み込みを促すメッセージ
		-->
			{#if timeline.error}
				<div class="home-deferred-error" role="alert" data-deferred-error="true">
					投稿を読み込めませんでした。<a href={TAB_HREFS[data.tab]}>再読み込み</a>
				</div>
			{:else if timeline.value === null}
				<div class="posts-loading-spinner" role="status" aria-label="投稿を読み込み中">
					<div class="spinner" aria-hidden="true"></div>
					<span>読み込み中…</span>
				</div>
				{#each { length: SKELETON_COUNT } as _, i (i)}
					<PostCardSkeleton />
				{/each}
			{:else}
				{@const posts = postList.items}
				{@const nextCursor = postList.nextCursor}
				{#if data.before}
					<a href={TAB_HREFS[data.tab]} class="timeline-back-link">← 新しい投稿に戻る</a>
				{/if}
				{#if posts.length === 0 && !nextCursor}
					<div class="empty-state">
						{#if data.tab === "following"}
							<p>
								フォロー中のユーザーの投稿がありません。<br>気になるユーザーをフォローしてみましょう！
							</p>
							{#if (pageExtras.value?.welcome.suggestions.length ?? 0) > 0}
								<div class="following-empty-suggestions">
									<FollowSuggestions suggestions={pageExtras.value?.welcome.suggestions ?? []} />
								</div>
							{/if}
						{:else}
							<p>まだ投稿がありません。最初の投稿をしてみましょう！</p>
						{/if}
					</div>
				{:else}
					{#if posts.length === 0}
						<!-- 取得した分がすべてミュートで除外された。空状態ではなく続きの導線を出す（#35） -->
						<div class="empty-state">
							<p>このページの投稿はミュート設定によりすべて非表示です。</p>
						</div>
					{/if}
					<!-- 同じ人の同じルームへの実況が続いたら 1 つにたたむ（読み飛ばしやすく、開けば続けて読める） -->
					{#each groupLiveRuns(posts) as item (item.kind === "run" ? item.key : item.post.id)}
						{#if item.kind === "run"}
							<TimelineLiveRun posts={item.posts} currentUserId={data.user?.id ?? null} />
						{:else}
							<PostRow post={item.post} currentUserId={data.user?.id ?? null} />
						{/if}
					{/each}
					{#if nextCursor}
						<LoadMoreButton
							loading={postList.loading}
							failed={postList.failed}
							onclick={postList.loadMore}
						/>
					{/if}
				{/if}
			{/if}
		{/if}
	</div>

	<aside class="sidebar-column home-sidebar-column" bind:this={homeSidebarSlot}>
		<div class="home-sidebar-fixed scrollbar-thin-muted" class:home-sidebar-fixed-ready={homeSidebarReady}>
			{#if pageExtras.value}
				{@const extras = pageExtras.value}
				{#if data.user}
					<LiveRoomsPanel rooms={extras.liveRooms} />
				{/if}
				<TrendingPanel trending={extras.trending} animeTrending={extras.animeTrending} />
			{:else if pageExtras.error}
				<div class="home-deferred-error" role="alert" data-deferred-error="true">
					サイド情報を読み込めませんでした。
				</div>
			{:else}
				<div class="home-sidebar-loading" role="status" aria-label="サイド情報を読み込み中">
					<div class="spinner" aria-hidden="true"></div>
				</div>
			{/if}
		</div>
	</aside>
</div>

<!-- Mobile compose modal -->
{#if $composeOpen && data.profile}
	<!--
		共通の Modal（<dialog>）で開く（#600）。フォーカスの閉じ込め・Esc・閉じたあと起点（FAB）へ戻すのは Modal に任せる。
		内側の作品選択ダイアログやメンション候補は Esc を自分で処理して preventDefault するので、投稿画面までは閉じない。
	-->
	<Modal
		onclose={closeModal}
		dismissible={!composeStatus?.hasDraft && !composeStatus?.submitting}
		ondismiss={requestCloseModal}
		labelledby="compose-modal-title"
	>
		<div class="compose-modal">
			<!--
				見出しの文字は出さない（すぐ右の「投稿」と重なる）。「×」は左、「投稿」は右に離す。
				隣り合わせだと、閉じるつもりで投稿してしまう。題名は読み上げ用に残す
			-->
			<header class="compose-modal-header">
				<CloseButton onclick={requestCloseModal} disabled={composeStatus?.submitting ?? false} />
				<h2 id="compose-modal-title" class="sr-only">投稿する</h2>
				<div class="compose-modal-actions">
					{#if composeStatus && composeStatus.remaining <= 40}
						<span class="char-count {composeStatus.countClass}" role="status" aria-label="残り文字数"
							>{composeStatus.remaining}</span
						>
					{/if}
					<button
						type="submit"
						form={COMPOSE_FORM_ID}
						class="btn btn-primary compose-modal-submit"
						disabled={!composeStatus?.canSubmit}
						aria-keyshortcuts="Control+Enter Meta+Enter"
					>
						{composeStatus?.submitting ? "投稿中…" : "投稿"}
					</button>
				</div>
			</header>
			<div class="compose-modal-body">
				{#if pageExtras.value}
					{@const extras = pageExtras.value}
					<PostComposer
						username={data.profile.username}
						displayName={data.profile.display_name}
						avatarUrl={data.profile.avatar_url}
						{...composerInitialValues(extras)}
						initialCollectionShare={initialCollectionShareFor(extras)}
						oncollectionsharecleared={(id) => (clearedCollectionShareId = id)}
						{clearedCollectionShareId}
						watchingAnime={extras.watchingAnime}
						onsubmitsuccess={() => {
							markInitialValuesSpent();
							closeModal();
						}}
						focusOnMount
						draftKey={data.profile.id}
						formId={COMPOSE_FORM_ID}
						bind:this={modalComposer}
						bind:status={composeStatus}
					/>
				{:else if pageExtras.error}
					<div class="home-deferred-error" role="alert" data-deferred-error="true">
						投稿フォームを読み込めませんでした。<a href="/">再読み込み</a>
					</div>
				{:else}
					<div class="composer-loading" role="status" aria-label="投稿フォームを読み込み中"></div>
				{/if}
			</div>
		</div>
		<!-- 書きかけがあるまま閉じようとしたとき。Esc と背景のクリックは「書き続ける」と同じ -->
		{#if closeAskOpen}
			<Modal
				onclose={() => (closeAskOpen = false)}
				labelledby="compose-close-title"
				describedby="compose-close-description"
			>
				<div class="compose-close-ask">
					<h3 id="compose-close-title">書きかけの投稿があります</h3>
					<p id="compose-close-description">残すと、次に開いたとき続きから書けます。</p>
					<div class="compose-close-actions">
						<button type="button" class="btn btn-primary" onclick={closeModal}>下書きに残す</button>
						<button
							type="button"
							class="btn btn-secondary compose-close-discard"
							onclick={discardAndCloseModal}
						>
							破棄する
						</button>
						<button type="button" class="btn btn-secondary" onclick={() => (closeAskOpen = false)}>
							書き続ける
						</button>
					</div>
				</div>
			</Modal>
		{/if}
	</Modal>
{/if}

<style>
.home-welcome {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 16px;
	padding: 20px 12px;
	border-bottom: 1px solid var(--color-border);
}
.home-welcome strong {
	font-size: 17px;
}
.home-welcome p {
	font-size: 12px;
	color: var(--color-text-muted);
	margin-top: 4px;
}
.home-welcome .btn {
	font-size: 12px;
	white-space: nowrap;
}
@media (max-width: 640px) {
	.home-welcome {
		align-items: flex-start;
		flex-direction: column;
		gap: 8px;
	}
}

.composer-desktop {
	display: block;
}
/*
 * スマホ幅のホームでは、投稿の入口を右下の投稿ボタン（+layout.svelte の FAB）だけにする（#508）。
 * FAB は「ログイン中・ホーム・960px 以下」で出る。ホームでログイン中ならプロフィールがある
 * （無ければ +layout.server.ts が初期設定へ回す）ので、FAB と同じ境目の幅で隠す。
 * JS で出し分けるとサーバーの描画で一瞬出てしまうので CSS で隠す。display: none なのでフォーカスも読み上げも外れる。
 * 書きかけの保存（draftKey）はモーダルの投稿欄だけが持ち、隠れた投稿欄は端末に何も残さない
 */
@media (max-width: 960px) {
	.composer-desktop--fab {
		display: none;
	}
}

.home-guest {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 12px;
	padding: 40px 12px;
	color: var(--color-text-muted);
	text-align: center;
}
.home-guest-links {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 8px;
}
.home-guest-links .btn {
	/* 指で押す範囲は 40px 以上（ux-guidelines「スマホの余白と大きさ」） */
	min-height: 40px;
}
.home-guest-links .i-lucide-calendar {
	width: 16px;
	height: 16px;
}
.home-guest-popular {
	padding: 0 12px 24px;
}
.home-guest-popular h2 {
	margin: 0 0 8px;
	font-size: var(--text-base);
	font-weight: 700;
}
/* スマホは3列、広い画面は6作品を1段に並べる */
.home-guest-popular-grid {
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 8px;
	margin: 0;
	padding: 0;
	list-style: none;
}
@media (min-width: 641px) {
	.home-guest-popular-grid {
		grid-template-columns: repeat(6, minmax(0, 1fr));
	}
}

/* Compose modal（上から出るシート。背景・最前面への表示は Modal の <dialog> が受け持つ） */
.compose-modal {
	position: fixed;
	top: 0;
	left: 0;
	right: 0;
	background: var(--color-bg);
	border-bottom: 1px solid var(--color-border);
	border-radius: 0 0 var(--radius-lg) var(--radius-lg);
	max-height: 90dvh;
	display: flex;
	flex-direction: column;
	overflow: hidden;
	/* 投稿欄の上で回したホイールを後ろのタイムラインへ伝えない（#599） */
	overscroll-behavior: contain;
}

/* 「×」は左、「投稿」は右。スマホでは画面いっぱいに開くので、上の切り欠きのぶんだけ下げる */
.compose-modal-header {
	display: flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: calc(8px + env(safe-area-inset-top)) 12px 8px;
	border-bottom: 1px solid var(--color-border);
}

.compose-modal-actions {
	display: flex;
	align-items: center;
	gap: 12px;
}

.sr-only {
	position: absolute;
	width: 1px;
	height: 1px;
	padding: 0;
	margin: -1px;
	overflow: hidden;
	clip: rect(0, 0, 0, 0);
	white-space: nowrap;
	border: 0;
}

.compose-modal-body {
	overflow-y: auto;
	padding: 12px 12px 0;
}

/* 見出しの「投稿」。指で押す範囲は 40px 以上（ux-guidelines「スマホの余白と大きさ」） */
.compose-modal-submit {
	flex: none;
	min-height: 40px;
	padding: 6px 16px;
}

.compose-close-ask {
	width: min(100%, 360px);
	padding: 22px;
	border: 1px solid var(--color-border-hover);
	border-radius: var(--radius);
	background: var(--color-surface);
	text-align: center;
}

.compose-close-ask h3 {
	margin: 0;
	color: var(--color-text);
	font-size: 1rem;
}

.compose-close-ask p {
	margin: 10px 0 18px;
	color: var(--color-text-muted);
	font-size: 0.84rem;
	line-height: 1.6;
}

.compose-close-actions {
	display: grid;
	gap: 8px;
}

.compose-close-actions .btn {
	justify-content: center;
	min-height: 40px;
}

.compose-close-discard {
	color: var(--color-danger);
}

.composer-loading {
	min-height: 166px;
	margin-bottom: 12px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background:
		linear-gradient(100deg, var(--color-surface) 34%, var(--color-surface-hover) 48%, var(--color-surface) 62%) 0 0
		/ 220% 100%;
	animation: home-loading-shimmer 1.2s ease-in-out infinite;
}

.home-sidebar-loading {
	display: flex;
	justify-content: center;
	padding: 32px 0;
}

.home-deferred-error {
	padding: 16px;
	color: var(--color-text-muted);
	font-size: 0.9rem;
	text-align: center;
}

.home-deferred-error a {
	margin-left: 8px;
	color: var(--color-accent);
}

@keyframes home-loading-shimmer {
	to {
		background-position: -120% 0;
	}
}

.home-sidebar-column {
	position: static;
}

.home-sidebar-fixed {
	position: fixed;
	top: var(--home-sidebar-top, calc(var(--nav-height) + 24px));
	bottom: 0;
	left: var(--home-sidebar-left, 0);
	width: var(--home-sidebar-width, var(--sidebar-width));
	overflow-x: hidden;
	overflow-y: auto;
	overscroll-behavior: contain;
	visibility: hidden;
}

.home-sidebar-fixed-ready {
	visibility: visible;
}

/* Landing hero (unauthenticated) */
/* 空の表示は中央寄せなので、おすすめの一覧だけ左揃えに戻す */
.following-empty-suggestions {
	max-width: 420px;
	margin: 16px auto 0;
	text-align: left;
}

.timeline-back-link {
	display: block;
	padding: 10px 16px;
	text-align: center;
	font-size: 0.88rem;
	color: var(--color-accent);
	text-decoration: none;
	border-bottom: 1px solid var(--color-border);
}
.timeline-back-link:hover {
	background: color-mix(in srgb, var(--color-accent) 6%, transparent);
}
</style>
