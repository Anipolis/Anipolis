<script lang="ts">
import { onMount } from "svelte";
import { makeTimelinePosts } from "#lib/components/fixtures/timeline.ts";
import LiveRoomsPanel from "#lib/components/LiveRoomsPanel.svelte";
import LiveRoomsStrip from "#lib/components/LiveRoomsStrip.svelte";
import PostComposer from "#lib/components/PostComposer.svelte";
import PostRow from "#lib/components/PostRow.svelte";
import LiveRoomView from "#lib/components/room/LiveRoomView.svelte";
import TimelineLiveRun from "#lib/components/TimelineLiveRun.svelte";
import TrendingPanel from "#lib/components/TrendingPanel.svelte";
import type { LiveRoomData } from "#lib/types/live-room.ts";
import { groupLiveRuns } from "#lib/utils/live-runs.ts";

// 4〜9 件目を同じ人の話数ルームへの連投にして、ホームで実況のまとまり（groupLiveRuns）を確かめられるようにする。
// 「○分前」や当日だけ出す時刻を確かめられるよう、いちばん新しい投稿が 5 分前になるよう時刻をずらす
const basePosts = makeTimelinePosts();
const shiftMs = Date.now() - 5 * 60 * 1000 - Date.parse(basePosts.at(-1)?.created_at ?? new Date().toISOString());
let posts = $state(
	basePosts.map((post, index, all) => {
		const runner = all[4];
		const created_at = new Date(Date.parse(post.created_at) + shiftMs).toISOString();
		return runner && index >= 4 && index <= 9
			? {
					...post,
					created_at,
					// 話数ルームへの実況にして、名前の行のルームリンクを確かめる
					episode_room_id: "preview-episode-room",
					anime_quote: post.anime_quote && {
						...post.anime_quote,
						room_href: "/rooms/anime/42/ep/7",
						episode_number: 7,
					},
					user_id: runner.user_id,
					username: runner.username,
					display_name: runner.display_name,
				}
			: // 3 件に 1 件は返信付きにして、行を開いたときの返信の一覧を確かめる
				{ ...post, created_at, reply_count: index % 3 === 1 ? 2 : post.reply_count };
	}),
);
let room = $state(false);
// 話数ルームとして出す（放送枠の見出しなど、話数ルームだけの表示を確かめる）
let episodeRoom = $state(true);
let dark = $state(false);
let submitted = $state(0);
const previewCover = `data:image/svg+xml,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 566"><rect width="400" height="566" fill="#4b6584"/><circle cx="280" cy="150" r="60" fill="#f7d794"/></svg>',
)}`;
const channel = {
	on() {
		return this;
	},
	// 本番と同じく、リアルタイムの購読がつながった状態にする（接続状態の表示が出ない普段の見た目）
	subscribe(callback?: (status: "SUBSCRIBED") => void) {
		callback?.("SUBSCRIBED");
		return this;
	},
};
const roomData = $derived({
	supabase: {
		channel: () => channel,
		removeChannel: async () => "ok",
		// ルームは購読の前にトークンを取り直す（migration 212）。プレビューでは何もしない
		realtime: { setAuth: async () => {} },
	} as unknown as LiveRoomData["supabase"],
	// 右の列のカバーと、その横のボタン（マイリスト・コレクション・通知）を見るための見本の作品
	anime: {
		id: "1",
		title: "星をめぐる旅",
		cover_url: previewCover,
		episode_count: 12,
		status: "airing",
		computed_broadcast_status: "airing",
		user_entry: null,
	} as unknown as LiveRoomData["anime"],
	room: {
		session_id: "preview-room",
		date: "2026-09-08",
		kind: episodeRoom ? "episode_room" : "global",
		hashtag: "星をめぐる旅",
		scheduled_at: "2026-09-08T12:00:00Z",
		posting_opens_at: "2020-01-01T00:00:00Z",
		posting_closes_at: "2099-01-01T00:00:00Z",
		duration_minutes: null,
		title: "星をめぐる旅 / 第7話",
	},
	posts,
	trending: [],
	animeTrending: [],
	user: {
		id: "preview-user-0",
		app_metadata: {},
		user_metadata: {},
		aud: "authenticated",
		created_at: "2026-09-08T00:00:00Z",
	},
} satisfies LiveRoomData);

let previewNotify = false;

// ホームの「ライブ実況ルーム」（右の列のカードと、狭い幅の帯）の見本。件数を切り替えて確かめる
const LIVE_SAMPLES = [
	["星をめぐる旅", "第7話", 128, -10, true],
	[
		"とても長い題名のアニメ 〜二期のサブタイトルつき〜 さらに続く副題まで付いた四行に入りきらない作品",
		"第12話",
		1234,
		-20,
		false,
	],
	["まもなく始まる作品", "第1話", 0, 3, false],
	["特番のある作品", "放送直前スペシャル", 42, -5, false],
	["五つ目の作品", "第3話", 9, -15, false],
] as const;
let liveCount = $state(2);
const liveRooms = $derived(
	LIVE_SAMPLES.slice(0, liveCount).map(([title, label, postCount, startMinutes, inMylist], index) => ({
		id: `live-${index}`,
		anime_id: String(index + 1),
		title,
		cover_url: index === 3 ? null : previewCover,
		href: "#live",
		label,
		scheduled_at: new Date(Date.now() + startMinutes * 60_000).toISOString(),
		ends_at: new Date(Date.now() + (startMinutes + 30) * 60_000).toISOString(),
		post_count: postCount,
		in_mylist: inMylist,
	})),
);

function addPost() {
	const post = makeTimelinePosts(1)[0];
	if (post)
		posts = [
			...posts,
			{
				...post,
				id: `preview-${posts.length}`,
				content: "新着のリアクション！",
				created_at: new Date().toISOString(),
			},
		];
}

onMount(() => {
	const originalTheme = document.documentElement.getAttribute("data-theme");
	const originalFetch = window.fetch;
	window.fetch = (input, init) => {
		const url = String(input);
		// 返信の一覧の見た目を確かめられるよう、返信数のある投稿には別の投稿を返信として返す
		const replyParent = /^\/api\/posts\/([^/]+)\/replies/.exec(url)?.[1];
		if (replyParent) {
			const count = posts.find((post) => post.id === replyParent)?.reply_count ?? 0;
			const replies = basePosts.slice(0, Math.min(count, 2)).map((post, index) => ({
				...post,
				id: `${replyParent}-reply-${index}`,
				parent_id: replyParent,
				reply_count: 0,
				anime_quote: null,
			}));
			return Promise.resolve(Response.json({ replies, nextCursor: null, hasMore: false }));
		}
		// 「リポストした人」の画面の見た目を確かめられるよう、引用とリポストした人の見本を返す
		const quoteParent = /^\/api\/posts\/([^/]+)\/quotes/.exec(url)?.[1];
		if (quoteParent) {
			const original = posts.find((post) => post.id === quoteParent) ?? basePosts[0];
			const quotes = basePosts.slice(0, 2).map((post, index) => ({
				...post,
				id: `${quoteParent}-quote-${index}`,
				reply_count: 0,
				anime_quote: null,
				quoted_post_id: quoteParent,
				quoted_post: original
					? {
							id: original.id,
							content: original.content,
							user_id: original.user_id,
							created_at: original.created_at,
							username: original.username,
							display_name: original.display_name,
							avatar_url: original.avatar_url,
							cw_anime_id: null,
							cw_anime: null,
							image_urls: [],
							anime_id: null,
							anime: null,
							quoted_post_id: null,
						}
					: null,
			}));
			return Promise.resolve(Response.json({ quotes }));
		}
		if (/^\/api\/posts\/[^/]+\/reactions\?type=repost/.test(url)) {
			const users = basePosts.slice(0, 3).map((post, index) => ({
				user_id: `preview-reposter-${index}`,
				username: post.username,
				display_name: post.display_name,
				avatar_url: post.avatar_url,
			}));
			return Promise.resolve(Response.json({ users }));
		}
		if (url.startsWith("/api/anime/1/broadcast-notification")) {
			if (init?.method === "POST") previewNotify = !previewNotify;
			return Promise.resolve(Response.json({ subscribed: previewNotify }));
		}
		if (url.startsWith("/api/rooms/posts")) return Promise.resolve(Response.json({ posts: [], replies: [] }));
		return originalFetch(input, init);
	};
	function interceptSubmit(event: SubmitEvent) {
		event.preventDefault();
		event.stopImmediatePropagation();
		submitted += 1;
	}
	document.addEventListener("submit", interceptSubmit, true);
	return () => {
		window.fetch = originalFetch;
		document.removeEventListener("submit", interceptSubmit, true);
		if (originalTheme) document.documentElement.setAttribute("data-theme", originalTheme);
		else document.documentElement.removeAttribute("data-theme");
	};
});

$effect(() => {
	document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
});
</script>

<svelte:head><title>投稿UIの確認 - Anipolis</title> </svelte:head>
<div class="preview-controls">
	<span>開発用 · 40件の混在投稿</span>
	<button type="button" onclick={() => (room = !room)}>{room ? "ホーム表示へ" : "実況表示へ"}</button>
	{#if room}
		<button type="button" onclick={() => (episodeRoom = !episodeRoom)}>
			{episodeRoom ? "ロビーとして表示" : "話数ルームとして表示"}
		</button>
	{/if}
	<button type="button" onclick={() => (dark = !dark)}>{dark ? "ライト表示" : "ダーク表示"}</button>
	<button type="button" onclick={addPost}>新着を追加</button>
	{#if !room}
		<button type="button" onclick={() => (liveCount = (liveCount + 1) % 6)}>ライブ {liveCount} 件</button>
	{/if}
	<span>送信確認: {submitted}</span>
</div>
{#if room}
	<LiveRoomView data={roomData} form={null} />
{:else}
	<div class="page-container">
		<div class="feed-column">
			<!-- 本物のホームと同じく、スマホ幅では投稿欄を出さない（入口は右下の投稿ボタン） -->
			<div class="preview-composer"><PostComposer username="viewer_0" avatarUrl={null} /></div>
			<LiveRoomsStrip rooms={liveRooms} />
			{#each groupLiveRuns([...posts].reverse()) as item (item.kind === "run" ? item.key : item.post.id)}
				{#if item.kind === "run"}
					<TimelineLiveRun posts={item.posts} currentUserId="preview-user-0" />
				{:else}
					<PostRow post={item.post} currentUserId="preview-user-0" />
				{/if}
			{/each}
		</div>
		<aside class="sidebar-column">
			<LiveRoomsPanel rooms={liveRooms} />
			<TrendingPanel
				trending={[
					{ name: "星をめぐる旅", post_count: 128 },
					{ name: "今週のアニメ", post_count: 64 },
				]}
			/>
		</aside>
	</div>
{/if}

<style>
@media (max-width: 960px) {
	.preview-composer {
		display: none;
	}
}
.preview-controls {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	padding: 8px 16px;
	border-bottom: 1px solid var(--color-border);
	font-size: 12px;
}
.preview-controls button {
	padding: 6px 10px;
	border: 1px solid var(--color-border);
	background: var(--color-surface);
	color: var(--color-text);
	cursor: pointer;
}
:global(.room-page-container) {
	height: calc(100dvh - 74px);
}
</style>
