<script lang="ts">
import { untrack } from "svelte";
import { scrollableTabs } from "#lib/actions/scrollableTabs.ts";
import type { MylistActivity } from "#lib/activity.ts";
import { createAppendedList, fetchListPage } from "#lib/appended-list.svelte.ts";
import ActivityFeed from "#lib/components/ActivityFeed.svelte";
import AnimeStatusSection from "#lib/components/AnimeStatusSection.svelte";
import CachedTrendingPanel from "#lib/components/CachedTrendingPanel.svelte";
import DiscardChangesConfirm from "#lib/components/DiscardChangesConfirm.svelte";
import FavoriteAnimeShelf from "#lib/components/FavoriteAnimeShelf.svelte";
import ImageCropper from "#lib/components/ImageCropper.svelte";
import LoadMoreButton from "#lib/components/LoadMoreButton.svelte";
import Modal from "#lib/components/Modal.svelte";
import ModalHeader from "#lib/components/ModalHeader.svelte";
import MyListQuickEdit from "#lib/components/MyListQuickEdit.svelte";
import MylistSortSelect from "#lib/components/MylistSortSelect.svelte";
import MylistStatusTabs from "#lib/components/MylistStatusTabs.svelte";
import PostRow from "#lib/components/PostRow.svelte";
import { listenPostDeleted } from "#lib/components/post/post-deleted.ts";
import SeoMeta from "#lib/components/SeoMeta.svelte";
import ShareMenu from "#lib/components/ShareMenu.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import { enhance } from "#lib/enhance.ts";
import { checkCropSource } from "#lib/image-crop.ts";
import {
	countMylistByStatus,
	groupMylistByStatus,
	MYLIST_TAB_LABELS,
	type MylistSort,
	type MylistTab,
	parseMylistSort,
	parseMylistTab,
	sortMylist,
} from "#lib/mylist/sort.ts";
import { ANIME_STATUS_LABELS } from "#lib/mylist/status.ts";
import { crawlerSafeImage } from "#lib/seo.ts";
import type { TimelineCursor } from "#lib/timeline-cursor.ts";
import { clearTrendingCache } from "#lib/trending-cache.svelte.ts";
import type { Anime, Post, UserAnimeEntry } from "#lib/types.ts";
import type { SubmitFunction } from "$app/forms";
import { invalidateAll } from "$app/navigation";
import { page } from "$app/state";
import type { PageProps } from "./$types";

let { data, form }: PageProps = $props();

const { profile, isOwn, canViewContent } = $derived(data);
const displayName = $derived(profile.display_name ?? profile.username);
// 共有したときのカード（#271）。鍵アカウントは自己紹介とアイコンを出さない
const profileSocialImage = $derived(profile.is_private ? null : crawlerSafeImage(profile.avatar_url));
const profileSocialDescription = $derived(
	!profile.is_private && profile.bio?.trim() ? profile.bio : `@${profile.username}さんの Anipolis のプロフィール`,
);

// 最初からサーバーの値で始める（false で始めると、サーバーで出す HTML と開いた直後に「フォローする」が一瞬見える）。
// そのあとの変化は下の $effect で合わせる
let isFollowing = $state(untrack(() => data.isFollowing));
let followRequestStatus = $state<"none" | "pending">(untrack(() => data.followRequestStatus));
let followerCount = $state(untrack(() => data.followCounts.followers));
let isProcessing = $state(false);
let editDisplayName = $state(untrack(() => data.profile.display_name ?? ""));
let editBio = $state(untrack(() => data.profile.bio ?? ""));
let editProfileId = $state(untrack(() => data.profile.id));
let profileSubmitting = $state(false);
let headerUploading = $state(false);
let headerMessage = $state("");
let headerPreviewUrl = $state<string | null>(null);
let headerPendingFile = $state<File | null>(null);
let headerPendingDelete = $state(false);
let avatarUploading = $state(false);
let avatarMessage = $state("");
let avatarPreviewUrl = $state<string | null>(null);
let avatarPendingFile = $state<File | null>(null);
let avatarPendingDelete = $state(false);
let avatarFileInput = $state<HTMLInputElement | null>(null);
let headerFileInput = $state<HTMLInputElement | null>(null);
let showProfileEditModal = $state(false);
let showUserReportModal = $state(false);
let reportReason = $state("harassment");
let reportDetails = $state("");
let reportSubmitting = $state(false);
let reportMessage = $state("");
let showKebabMenu = $state(false);
let blocking = $state(false);
let muting = $state(false);
$effect(() => {
	isFollowing = data.isFollowing;
	followRequestStatus = data.followRequestStatus;
	followerCount = data.followCounts.followers;
});

$effect(() => {
	if (editProfileId === data.profile.id) return;
	editProfileId = data.profile.id;
	editDisplayName = data.profile.display_name ?? "";
	editBio = data.profile.bio ?? "";
});

const requestedTab = $derived(page.url.searchParams.get("tab"));
const activeTab = $derived(
	requestedTab === "images" ||
		requestedTab === "list" ||
		requestedTab === "activity" ||
		requestedTab === "likes" ||
		// ブックマークは自分だけのタブ。ほかの人のページで直接開かれたら投稿のタブを出す（空白にしない）
		(requestedTab === "bookmarks" && isOwn)
		? requestedTab
		: "posts",
);

// 開いているタブの一覧。サーバーは開いているタブの分だけを読む（#250）。
// 「さらに読み込む」は、続きをその場で下に足す（別のページへは移らない）。別の人・別のタブに移ったら、足した分を捨てる
const listKey = () => `${profile.id}:${data.user?.id ?? ""}:${activeTab}:${page.url.searchParams.get("before") ?? ""}`;
function fetchMore<T>(tab: string, cursor: TimelineCursor) {
	return fetchListPage<T>(`/api/users/${encodeURIComponent(profile.username)}/timeline`, cursor, { tab });
}
// 投稿・画像・いいね・ブックマーク
// 読み直しに失敗したときは null にして、足した分を持ったまま待つ（空のページを「最後まで届いた」と取り違えない）
const postsFirstPage = $derived(data.listFailed ? null : { items: data.listPosts, nextCursor: data.listNextCursor });
const postList = createAppendedList<Post>({
	first: () => postsFirstPage,
	key: listKey,
	// いいね・ブックマークはその日時、投稿タブのリポストはリポストされた時刻の位置に並ぶ
	position: (post) => ({
		createdAt: post.listed_at ?? post.repost_context?.created_at ?? post.created_at,
		id: post.id,
	}),
	fetchPage: (cursor) => fetchMore<Post>(activeTab, cursor),
});
const listPosts = $derived(postList.items);
const activityList = createAppendedList<MylistActivity>({
	first: () => data.activity,
	key: listKey,
	position: (item) => ({ createdAt: item.created_at, id: item.id }),
	fetchPage: (cursor) => fetchMore<MylistActivity>("activity", cursor),
});
// 自分で削除した投稿は、足した分からも外す（読み直しで取り直すのは先頭のページだけなので）
$effect(() => listenPostDeleted((id) => postList.remove(id)));

const bioRemaining = $derived(160 - editBio.length);
// 表示名は上限（50文字）に届くことが少ないので、近づいたときだけ残りを出す
const displayNameRemaining = $derived(50 - editDisplayName.length);
const editableHeaderUrl = $derived(headerPreviewUrl ?? (headerPendingDelete ? null : profile.header_url));
// 何か変えるまで「保存する」は押せない（ux-guidelines「色と強調」）
const profileChanged = $derived(
	editDisplayName !== (profile.display_name ?? "") ||
		editBio !== (profile.bio ?? "") ||
		headerPreviewUrl !== null ||
		headerPendingDelete ||
		avatarPreviewUrl !== null ||
		avatarPendingDelete,
);
const editableAvatarUrl = $derived(avatarPreviewUrl ?? (avatarPendingDelete ? null : profile.avatar_url));

// ミュートは相手に伝わらず、フォローも残るので確認は出さない
const submitMute: SubmitFunction = () => {
	muting = true;
	return async ({ update }) => {
		muting = false;
		showKebabMenu = false;
		await update({ reset: false });
		await invalidateAll();
	};
};

const submitBlock: SubmitFunction = ({ cancel }) => {
	if (!data.isBlocked && !window.confirm(`@${profile.username} をブロックします。フォロー関係も解除されます。`)) {
		cancel();
		return;
	}
	blocking = true;
	return async ({ update }) => {
		blocking = false;
		showKebabMenu = false;
		// ブロックすると相手の投稿を落とすため、表示中のタイムラインも取り直す
		await update({ reset: false });
		await invalidateAll();
		// トレンドのハッシュタグもブロック関係で数え方が変わる（migration 211）
		clearTrendingCache();
	};
};

/** 画像を先に読み込んでおく（読み込めなくても、待ちすぎないよう 5 秒で先へ進む） */
function preloadImage(url: string | null | undefined): Promise<void> {
	if (!url) return Promise.resolve();
	const image = new Image();
	image.src = url;
	return Promise.race([image.decode().catch(() => {}), new Promise<void>((resolve) => setTimeout(resolve, 5000))]);
}

const handleProfileSubmit: SubmitFunction = () => {
	// 保存中に選択が変わっても送信開始時点の画像状態を使う
	const pendingHeaderFile = headerPendingFile;
	const shouldDeleteHeader = headerPendingDelete;
	const pendingAvatarFile = avatarPendingFile;
	const shouldDeleteAvatar = avatarPendingDelete;
	// 保存できた画像。手元のプレビュー（または「削除する」の表示）は、ページを読み直すまで残す。
	// 先に片付けると、読み直すまでのあいだ前の画像に一瞬戻ってしまう
	let headerSaved = false;
	let avatarSaved = false;
	const settleSavedImages = () => {
		if (headerSaved) {
			if (headerPreviewUrl) URL.revokeObjectURL(headerPreviewUrl);
			headerPreviewUrl = null;
			headerPendingDelete = false;
		}
		if (avatarSaved) {
			if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
			avatarPreviewUrl = null;
			avatarPendingDelete = false;
		}
	};
	profileSubmitting = true;
	return async ({ result, update }) => {
		// プロフィールテキストの保存が失敗した場合は画像処理をスキップ
		if (result.type !== "success") {
			profileSubmitting = false;
			await update({ reset: false });
			return;
		}

		if (pendingHeaderFile) {
			headerUploading = true;
			headerMessage = "";
			try {
				const body = new FormData();
				body.append("file", pendingHeaderFile);
				const response = await fetch("/api/upload/profile-header", { method: "POST", body });
				const res = (await response.json().catch(() => ({}))) as { message?: string };
				if (!response.ok) throw new Error(res.message ?? "ヘッダー画像の更新に失敗しました");
				headerPendingFile = null;
				headerSaved = true;
			} catch (uploadError) {
				headerMessage = uploadError instanceof Error ? uploadError.message : "ヘッダー画像の更新に失敗しました";
				headerUploading = false;
				profileSubmitting = false;
				await update({ reset: false });
				settleSavedImages();
				return;
			}
			headerUploading = false;
		} else if (shouldDeleteHeader) {
			headerUploading = true;
			headerMessage = "";
			try {
				const response = await fetch("/api/upload/profile-header", { method: "DELETE" });
				const res = (await response.json().catch(() => ({}))) as { message?: string };
				if (!response.ok) throw new Error(res.message ?? "ヘッダー画像の削除に失敗しました");
				headerSaved = true;
			} catch (deleteError) {
				headerMessage = deleteError instanceof Error ? deleteError.message : "ヘッダー画像の削除に失敗しました";
				headerUploading = false;
				profileSubmitting = false;
				await update({ reset: false });
				settleSavedImages();
				return;
			}
			headerUploading = false;
		}

		if (pendingAvatarFile) {
			avatarUploading = true;
			avatarMessage = "";
			try {
				const body = new FormData();
				body.append("file", pendingAvatarFile);
				const response = await fetch("/api/upload/avatar", { method: "POST", body });
				const res = (await response.json().catch(() => ({}))) as { message?: string };
				if (!response.ok) throw new Error(res.message ?? "アイコン画像の更新に失敗しました");
				avatarPendingFile = null;
				avatarSaved = true;
			} catch (uploadError) {
				avatarMessage = uploadError instanceof Error ? uploadError.message : "アイコン画像の更新に失敗しました";
				avatarUploading = false;
				profileSubmitting = false;
				await update({ reset: false });
				settleSavedImages();
				return;
			}
			avatarUploading = false;
		} else if (shouldDeleteAvatar) {
			avatarUploading = true;
			avatarMessage = "";
			try {
				const response = await fetch("/api/upload/avatar", { method: "DELETE" });
				const res = (await response.json().catch(() => ({}))) as { message?: string };
				if (!response.ok) throw new Error(res.message ?? "アイコン画像の削除に失敗しました");
				avatarSaved = true;
			} catch (deleteError) {
				avatarMessage = deleteError instanceof Error ? deleteError.message : "アイコン画像の削除に失敗しました";
				avatarUploading = false;
				profileSubmitting = false;
				await update({ reset: false });
				settleSavedImages();
				return;
			}
			avatarUploading = false;
		}

		await update({ reset: false });
		// 新しい画像を読み込み終えてから閉じる。閉じた直後にプロフィールで前の画像が一瞬見えないように
		await Promise.all([
			headerSaved ? preloadImage(data.profile.header_url) : null,
			avatarSaved ? preloadImage(data.profile.avatar_url) : null,
		]);
		settleSavedImages();
		profileSubmitting = false;
		editDisplayName = data.profile.display_name ?? "";
		editBio = data.profile.bio ?? "";
		showProfileEditModal = false;
	};
};

$effect(() => {
	if (isOwn && (page.url.searchParams.get("edit") === "profile" || page.url.searchParams.get("tab") === "edit")) {
		showProfileEditModal = true;
	}
});

function openProfileEditModal() {
	editDisplayName = data.profile.display_name ?? "";
	editBio = data.profile.bio ?? "";
	showProfileEditModal = true;
}

// 保存していない変更があるまま閉じようとしたとき、破棄してよいかを尋ねる
let discardAskOpen = $state(false);

/** 「×」・Esc・背景のクリック・「キャンセル」。変更があれば尋ね、無ければそのまま閉じる */
function requestCloseProfileEditModal() {
	if (profileSubmitting || headerUploading || avatarUploading) return;
	// 切り抜きの画面を開いている間は、後ろの編集画面を閉じない
	if (avatarCropSource || headerCropSource) return;
	if (profileChanged) discardAskOpen = true;
	else closeProfileEditModal();
}

function closeProfileEditModal() {
	if (profileSubmitting || headerUploading || avatarUploading) return;
	discardAskOpen = false;
	showProfileEditModal = false;
	headerMessage = "";
	avatarMessage = "";
	if (headerPreviewUrl) {
		URL.revokeObjectURL(headerPreviewUrl);
		headerPreviewUrl = null;
	}
	headerPendingFile = null;
	headerPendingDelete = false;
	if (avatarPreviewUrl) {
		URL.revokeObjectURL(avatarPreviewUrl);
		avatarPreviewUrl = null;
	}
	avatarPendingFile = null;
	avatarPendingDelete = false;
	editDisplayName = data.profile.display_name ?? "";
	editBio = data.profile.bio ?? "";
}

// 選んだ画像は、まず切り抜きの画面（ImageCropper）に回し、決めた範囲の画像を保存のときに送る
let avatarCropSource = $state<File | null>(null);
let headerCropSource = $state<File | null>(null);

function updateHeaderImage(event: Event) {
	const input = event.currentTarget as HTMLInputElement;
	const file = input.files?.[0];
	// 同じ画像を選び直しても選んだことになるように、欄はすぐ空に戻す
	input.value = "";
	if (!file) return;

	headerMessage = "";
	// 決まりは画面に書かず、外れたときだけ伝える（ux-guidelines）
	const problem = checkCropSource(file);
	if (problem) {
		headerMessage = problem;
		return;
	}
	headerCropSource = file;
}

function applyCroppedHeader(cropped: File) {
	headerCropSource = null;
	if (headerPreviewUrl) URL.revokeObjectURL(headerPreviewUrl);
	headerPreviewUrl = URL.createObjectURL(cropped);
	headerPendingFile = cropped;
	headerPendingDelete = false;
}

function updateAvatarImage(event: Event) {
	const input = event.currentTarget as HTMLInputElement;
	const file = input.files?.[0];
	// 同じ画像を選び直しても選んだことになるように、欄はすぐ空に戻す
	input.value = "";
	if (!file) return;

	avatarMessage = "";
	const problem = checkCropSource(file);
	if (problem) {
		avatarMessage = problem;
		return;
	}
	avatarCropSource = file;
}

function applyCroppedAvatar(cropped: File) {
	avatarCropSource = null;
	if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
	avatarPreviewUrl = URL.createObjectURL(cropped);
	avatarPendingFile = cropped;
	avatarPendingDelete = false;
}

/** アイコン画像を外す（頭文字のアイコンに戻す）。保存したときに消す */
function removeAvatarImage() {
	if (avatarPreviewUrl) {
		URL.revokeObjectURL(avatarPreviewUrl);
		avatarPreviewUrl = null;
	}
	avatarPendingFile = null;
	avatarPendingDelete = true;
	avatarMessage = "";
}

function removeHeaderImage() {
	if (headerPreviewUrl) {
		URL.revokeObjectURL(headerPreviewUrl);
		headerPreviewUrl = null;
	}
	headerPendingFile = null;
	headerPendingDelete = true;
	headerMessage = "";
}

async function submitUserReport() {
	if (reportSubmitting) return;
	reportSubmitting = true;
	reportMessage = "";

	try {
		const fd = new FormData();
		fd.append("target_type", "user");
		fd.append("target_id", profile.id);
		fd.append("reason", reportReason);
		fd.append("details", reportDetails.trim());

		const res = await fetch("/api/reports", { method: "POST", body: fd });
		const body: Record<string, unknown> = await res.json().catch(() => ({}));
		if (!res.ok) {
			reportMessage =
				(typeof body["message"] === "string" ? body["message"] : null) ?? "通報の送信に失敗しました";
		} else {
			reportMessage = "通報を受け付けました";
			reportDetails = "";
			setTimeout(() => {
				showUserReportModal = false;
				reportMessage = "";
			}, 900);
		}
	} catch {
		reportMessage = "通報の送信に失敗しました";
	}

	reportSubmitting = false;
}

// 通報・プロフィール編集のモーダルの Esc は Modal が受け持つ（#600）。ここではメニューだけ閉じる
function handleKebabKeydown(event: KeyboardEvent) {
	if (showKebabMenu && event.key === "Escape") showKebabMenu = false;
}

const animeList = $derived((data.animeList ?? []) as Anime[]);

// マイリストのタブで開いているステータスと並び順（URL の ?status= と ?sort=。切り替えは MylistStatusTabs と MylistSortSelect が URL に残す）
let selectedStatus = $state<MylistTab>(parseMylistTab(page.url.searchParams.get("status")));
let listSort = $state<MylistSort>(parseMylistSort(page.url.searchParams.get("sort")));

const grouped = $derived(groupMylistByStatus(sortMylist(animeList, listSort)));

// カードの右のマスは見ている人自身のマイリスト。自分のプロフィールなら並んでいる登録そのもの、
// 他の人なら別に読んだ自分の登録（読めなかったときは null でボタンを出さない）
let quickEdit = $state<MyListQuickEdit>();
// 他の人のプロフィールで保存した自分の登録。読み込み直すと並び順が変わらないよう、ページは読み直さず表示だけ変える
// 外した作品は null を入れる。読み込み直し（data.viewerEntries が変わる）で捨てる
let savedViewerEntries = $state.raw<{
	base: Record<string, UserAnimeEntry> | null;
	entries: Record<string, UserAnimeEntry | null>;
} | null>(null);

function myEntryOf(anime: { id: string }): UserAnimeEntry | null | undefined {
	if (isOwn) return animeList.find((a) => a.id === anime.id)?.user_entry;
	if (savedViewerEntries?.base === data.viewerEntries && anime.id in savedViewerEntries.entries) {
		return savedViewerEntries.entries[anime.id];
	}
	return data.viewerEntries?.[anime.id] ?? null;
}

function rememberViewerEntry(anime: { id: string }, entry: UserAnimeEntry | null) {
	const entries = savedViewerEntries?.base === data.viewerEntries ? savedViewerEntries.entries : {};
	savedViewerEntries = { base: data.viewerEntries, entries: { ...entries, [anime.id]: entry } };
}

function scoreButtonFor(anime: Anime) {
	return {
		expanded: quickEdit?.isOpenFor(anime.id, "score") ?? false,
		onclick: (e: MouseEvent) => quickEdit?.open(e, anime, "score"),
	};
}

const showListButtons = $derived(Boolean(data.user) && (isOwn || data.viewerEntries != null));

function listButtonFor(anime: Anime) {
	const status = myEntryOf(anime)?.status;
	return {
		status,
		label: status ? `自分のマイリスト: ${ANIME_STATUS_LABELS[status]}` : "自分のマイリストに追加",
		expanded: quickEdit?.isOpenFor(anime.id) ?? false,
		onclick: (e: MouseEvent) => quickEdit?.open(e, anime),
	};
}
</script>

<SeoMeta
	title="{displayName} (@{profile.username}) - Anipolis"
	description={profileSocialDescription}
	image={profileSocialImage}
	imageAlt="{displayName}のアイコン"
	type="profile"
/>

<svelte:window
	onkeydown={handleKebabKeydown}
	onclick={() => {
		if (showKebabMenu) showKebabMenu = false;
	}}
/>

<div class="page-container">
	<div class="feed-column">
		<div class="profile-header">
			<!-- ヘッダー画像が未設定なら、場所も取らない（灰色の箱だけが出て、名前や投稿を下へ押し出していた） -->
			{#if profile.header_url}
				<img class="profile-header-image" src={profile.header_url} alt="{displayName}のヘッダー画像">
			{/if}
			<div class="profile-header-content">
				<div class="profile-header-top">
					<UserAvatar src={profile.avatar_url} username={profile.username} {displayName} size="lg" />
					<div class="profile-header-actions">
						<!-- 共有（#271）。自分のプロフィールを広めるのにも使うので、誰のページでも出す -->
						<ShareMenu title="{displayName} (@{profile.username})" />
						{#if isOwn}
							<button
								type="button"
								class="btn btn-secondary"
								style="font-size: 13px;"
								onclick={openProfileEditModal}
							>
								プロフィールを編集
							</button>
						{:else if data.user}
							{#if data.isBlocked}
								<!-- ブロック中はフォローできない（RLS で拒否される）ので、操作の代わりに状態を示す -->
								<span class="btn btn-secondary profile-blocked-label">ブロック中</span>
							{:else}
								<form
									method="POST"
									action="?/follow"
									use:enhance={({ cancel }) => {
										if (isProcessing) {
											cancel();
											return;
										}
										isProcessing = true;
										return async ({ result }) => {
											try {
												if (result.type === "success" && result.data) {
													const payload = result.data as {
														followed: boolean;
														requestStatus?: "none" | "pending";
													};
													const followed = payload.followed;
													isFollowing = followed;
													followRequestStatus = payload.requestStatus ?? "none";
													if (followed !== data.isFollowing) {
														followerCount += followed ? 1 : -1;
													}
													await invalidateAll();
												}
											} finally {
												isProcessing = false;
											}
										};
									}}
								>
									<input type="hidden" name="target_id" value={profile.id}>
									<!-- 切り替えではなく、見えている状態からどうしたいかを送る（申請中・フォロー中なら外す） -->
									<input
										type="hidden"
										name="follow"
										value={isFollowing || followRequestStatus === "pending" ? "0" : "1"}
									>
									<button
										type="submit"
										class="btn {isFollowing || followRequestStatus === "pending"
											? "btn-secondary"
											: "btn-primary"}"
										disabled={isProcessing}
										aria-label={!isFollowing && followRequestStatus === "pending"
											? "フォロー申請中（押すと取り消し）"
											: undefined}
										style="font-size: 13px;"
									>
										{isFollowing
											? "フォロー中"
											: followRequestStatus === "pending"
												? "申請中"
												: profile.is_private
													? "フォロー申請"
													: "フォローする"}
									</button>
								</form>
							{/if}
							<div class="profile-kebab-menu">
								<button
									type="button"
									class="profile-kebab-btn"
									aria-label="その他のオプション"
									aria-haspopup="true"
									aria-expanded={showKebabMenu}
									onclick={(e) => {
										e.stopPropagation();
										showKebabMenu = !showKebabMenu;
									}}
								>
									<span class="i-lucide-ellipsis-vertical" aria-hidden="true"></span>
								</button>
								{#if showKebabMenu}
									<div
										class="profile-kebab-dropdown"
										role="menu"
										tabindex="-1"
										onclick={(e) => e.stopPropagation()}
										onkeydown={(e) => {
											if (e.key === "Escape") {
												showKebabMenu = false;
												return;
											}
											e.stopPropagation();
										}}
									>
										<form
											method="POST"
											action={data.isMuted ? "?/unmute" : "?/mute"}
											use:enhance={submitMute}
										>
											<input type="hidden" name="target_id" value={profile.id}>
											<button type="submit" role="menuitem" disabled={muting}>
												{data.isMuted ? "ミュート解除" : "ミュート"}
											</button>
										</form>
										<form
											method="POST"
											action={data.isBlocked ? "?/unblock" : "?/block"}
											use:enhance={submitBlock}
										>
											<input type="hidden" name="target_id" value={profile.id}>
											<button
												type="submit"
												role="menuitem"
												class="danger-menuitem"
												disabled={blocking}
											>
												{data.isBlocked ? "ブロック解除" : "ブロック"}
											</button>
										</form>
										<button
											type="button"
											role="menuitem"
											onclick={() => {
												showKebabMenu = false;
												showUserReportModal = true;
											}}
										>
											通報
										</button>
									</div>
								{/if}
							</div>
						{/if}
					</div>
				</div>
				<div class="profile-info">
					<div class="profile-display-name">{displayName}</div>
					<div class="profile-username">
						@{profile.username}
						{#if profile.is_private}
							<span class="profile-lock-badge" title="鍵アカウント">鍵</span>
						{/if}
						{#if data.isMuted}
							<span
								class="profile-lock-badge"
								title="タイムラインや通知に、この人の投稿と動きを出していません"
								>ミュート中</span
							>
						{/if}
					</div>
					{#if profile.bio}
						<p class="profile-bio">{profile.bio}</p>
					{/if}
					<div class="profile-stats">
						<span class="profile-stat">
							<strong>{data.postCount}</strong>
							<span>投稿</span>
						</span>
						{#if canViewContent}
							<a href="/profile/{profile.username}/followers" class="profile-stat profile-stat--link">
								<strong>{followerCount}</strong>
								<span>フォロワー</span>
							</a>
							<a href="/profile/{profile.username}/following" class="profile-stat profile-stat--link">
								<strong>{data.followCounts.following}</strong>
								<span>フォロー中</span>
							</a>
						{:else}
							<!-- 鍵アカウントの一覧は承認されたフォロワーだけが見られるので、人数だけを押せない数字で出す -->
							<span class="profile-stat">
								<strong>{followerCount}</strong>
								<span>フォロワー</span>
							</span>
							<span class="profile-stat">
								<strong>{data.followCounts.following}</strong>
								<span>フォロー中</span>
							</span>
						{/if}
						{#if canViewContent && (profile.list_is_public || isOwn)}
							<span class="profile-stat">
								<strong>{animeList.length}</strong>
								<span>アニメ</span>
							</span>
						{/if}
					</div>
					{#if canViewContent && !data.isBlocked}
						<FavoriteAnimeShelf favorites={data.favoriteAnime} {isOwn} />
					{/if}
				</div>
			</div>
		</div>

		{#if showUserReportModal}
			<Modal onclose={() => (showUserReportModal = false)} labelledby="user-report-title">
				<div class="report-modal-card">
					<ModalHeader
						id="user-report-title"
						title="@{profile.username} を通報"
						onclose={() => (showUserReportModal = false)}
					/>
					<div class="report-modal-body">
						<label class="report-field">
							<span>理由</span>
							<select bind:value={reportReason}>
								<option value="spam">スパム</option>
								<option value="harassment">嫌がらせ</option>
								<option value="sexual">性的コンテンツ</option>
								<option value="violence">暴力的コンテンツ</option>
								<option value="illegal">違法・危険行為</option>
								<option value="other">その他</option>
							</select>
						</label>
						<label class="report-field">
							<span>詳細</span>
							<textarea rows="3" maxlength="500" bind:value={reportDetails}></textarea>
						</label>
						{#if reportMessage}
							<p class="report-message">{reportMessage}</p>
						{/if}
					</div>
					<div class="report-modal-footer">
						<button
							type="button"
							class="btn btn-danger"
							disabled={reportSubmitting}
							onclick={submitUserReport}
						>
							{reportSubmitting ? "送信中..." : "送信"}
						</button>
					</div>
				</div>
			</Modal>
		{/if}

		{#if showListButtons}
			<MyListQuickEdit
				bind:this={quickEdit}
				entryOf={myEntryOf}
				removeAction="?/removeWatchlist"
				onsaved={isOwn ? undefined : rememberViewerEntry}
			/>
		{/if}

		{#if showProfileEditModal && isOwn}
			<!--
				保存・画像の処理中は閉じない（closeProfileEditModal と同じ条件）。切り抜きの画面を開いている間も、
				Esc や背景のクリックで後ろの編集画面まで閉じないようにする。
				保存していない変更があるときは、すぐには閉じず、破棄してよいかを尋ねる（ondismiss）
			-->
			<Modal
				onclose={closeProfileEditModal}
				dismissible={!(
					profileSubmitting ||
					headerUploading ||
					avatarUploading ||
					avatarCropSource ||
					headerCropSource ||
					profileChanged
				)}
				ondismiss={requestCloseProfileEditModal}
				labelledby="profile-edit-title"
			>
				<div class="profile-edit-modal-card mobile-full-sheet">
					<ModalHeader
						id="profile-edit-title"
						title="プロフィールを編集"
						onclose={requestCloseProfileEditModal}
						closeDisabled={profileSubmitting}
					/>

					<form
						class="profile-edit-modal-form"
						method="POST"
						action="?/updateProfile"
						use:enhance={handleProfileSubmit}
					>
						<div class="profile-edit-modal-body scrollbar-thin-muted">
							{#if form?.success}
								<div class="flash-success">プロフィールを更新しました。</div>
							{/if}

							{#if form && "message" in form && !("field" in form)}
								<div class="flash-error">{form.message}</div>
							{/if}

							<div class="field">
								<span class="field-label">アイコン画像</span>
								<!-- 左にアイコン、右にボタン（初期設定と同じ並び）。アイコンを押しても選べる。Tab の移動先と読み上げはボタンだけ -->
								<div class="profile-avatar-editor">
									<!-- アイコンのクリックはマウス向けの補助。読み上げとキーボードは右のボタンだけに任せる -->
									<button
										type="button"
										class="avatar-pick"
										aria-hidden="true"
										tabindex="-1"
										onclick={() => avatarFileInput?.click()}
									>
										<UserAvatar
											src={editableAvatarUrl}
											username={profile.display_name || profile.username}
											size="lg"
										/>
									</button>
									<div class="profile-image-actions">
										<label class="btn btn-secondary profile-image-button">
											{avatarUploading
												? "処理中..."
												: editableAvatarUrl
													? "画像を変更"
													: "画像を選択"}
											<input
												bind:this={avatarFileInput}
												id="profile-avatar-input"
												type="file"
												accept="image/jpeg,image/png,image/webp"
												disabled={profileSubmitting || avatarUploading}
												onchange={updateAvatarImage}
											>
										</label>
										{#if editableAvatarUrl}
											<button
												type="button"
												class="btn btn-ghost"
												disabled={profileSubmitting || avatarUploading}
												onclick={removeAvatarImage}
											>
												削除
											</button>
										{/if}
									</div>
								</div>
								{#if avatarMessage}
									<p class="field-error-msg" role="alert">{avatarMessage}</p>
								{/if}
							</div>

							<div class="field">
								<span class="field-label">ヘッダー画像</span>
								<!-- プレビューのクリックはマウス向けの補助。読み上げとキーボードは下のボタンだけに任せる -->
								<button
									type="button"
									class="profile-header-editor"
									aria-hidden="true"
									tabindex="-1"
									onclick={() => headerFileInput?.click()}
								>
									{#if editableHeaderUrl}
										<img src={editableHeaderUrl} alt="">
									{:else}
										<span class="profile-header-editor-empty">ヘッダー画像は未設定です</span>
									{/if}
								</button>
								<div class="profile-image-actions profile-header-actions-row">
									<label class="btn btn-secondary profile-image-button">
										{headerUploading
											? "処理中..."
											: editableHeaderUrl
												? "画像を変更"
												: "画像を選択"}
										<input
											bind:this={headerFileInput}
											id="profile-header-input"
											type="file"
											accept="image/jpeg,image/png,image/webp"
											disabled={profileSubmitting || headerUploading}
											onchange={updateHeaderImage}
										>
									</label>
									{#if editableHeaderUrl}
										<button
											type="button"
											class="btn btn-ghost"
											disabled={profileSubmitting || headerUploading}
											onclick={removeHeaderImage}
										>
											削除
										</button>
									{/if}
								</div>
								{#if headerMessage}
									<p class="field-error-msg" role="alert">{headerMessage}</p>
								{/if}
							</div>

							<div class="field">
								<label for="display_name" class="field-label">表示名</label>
								<input
									id="display_name"
									name="display_name"
									type="text"
									class="field-input"
									class:field-error={form && "field" in form && form.field === "display_name"}
									maxlength="50"
									bind:value={editDisplayName}
								>
								{#if form && "field" in form && form.field === "display_name"}
									<p class="field-error-msg">{form.message}</p>
								{:else}
									<!-- 空のまま保存できる（表示名は任意）。消してしまったと思わせないよう、空だとどうなるかを書く（初期設定の画面と同じ文） -->
									<p class="field-hint field-hint--split">
										<span>空欄にすると、ユーザー名が表示されます</span>
										{#if displayNameRemaining <= 10}
											<span class="field-hint-count">残り {displayNameRemaining} 文字</span>
										{/if}
									</p>
								{/if}
							</div>

							<div class="field">
								<label for="bio" class="field-label">自己紹介</label>
								<textarea
									id="bio"
									name="bio"
									class="field-textarea"
									class:field-error={form && "field" in form && form.field === "bio"}
									placeholder="好きな作品や今見ているアニメなど"
									rows="3"
									maxlength="160"
									bind:value={editBio}
								></textarea>
								<p class="field-hint" class:danger={bioRemaining < 0}>
									{#if form && "field" in form && form.field === "bio"}
										{form.message}
									{:else}
										残り {bioRemaining} 文字
									{/if}
								</p>
							</div>
						</div>

						<div class="profile-edit-modal-footer">
							<button
								type="button"
								class="btn btn-ghost"
								disabled={profileSubmitting || headerUploading}
								onclick={requestCloseProfileEditModal}
							>
								キャンセル
							</button>
							<button
								type="submit"
								class="btn btn-primary"
								disabled={profileSubmitting || headerUploading || !profileChanged}
							>
								{profileSubmitting ? "保存中..." : "保存する"}
							</button>
						</div>
					</form>
				</div>

				<!--
					切り抜きの画面は編集画面の <dialog> の中に置く。外に置くと、showModal() で開いた編集画面の後ろに隠れ、
					操作もできなくなる（<dialog> の外は inert になる）
				-->
				{#if avatarCropSource}
					<ImageCropper
						file={avatarCropSource}
						onconfirm={applyCroppedAvatar}
						oncancel={() => {
							avatarCropSource = null;
						}}
					/>
				{/if}

				{#if headerCropSource}
					<ImageCropper
						file={headerCropSource}
						kind="header"
						onconfirm={applyCroppedHeader}
						oncancel={() => {
							headerCropSource = null;
						}}
					/>
				{/if}

				{#if discardAskOpen}
					<DiscardChangesConfirm
						oncontinue={() => (discardAskOpen = false)}
						ondiscard={closeProfileEditModal}
					/>
				{/if}
			</Modal>
		{/if}

		<!-- タブ -->
		<nav
			class="profile-tabs"
			aria-label="プロフィールタブ"
			{@attach scrollableTabs(".profile-tab.active", activeTab)}
		>
			<a href="/profile/{profile.username}" class="profile-tab" class:active={activeTab === "posts"}>投稿</a>
			<a href="/profile/{profile.username}?tab=images" class="profile-tab" class:active={activeTab === "images"}
				>画像</a
			>
			<a href="/profile/{profile.username}?tab=list" class="profile-tab" class:active={activeTab === "list"}>
				マイリスト
				{#if !canViewContent || !profile.list_is_public}
					<span class="tab-lock i-lucide-lock-keyhole" aria-hidden="true"></span>
				{/if}
			</a>
			<a
				href="/profile/{profile.username}?tab=activity"
				class="profile-tab"
				class:active={activeTab === "activity"}
			>
				アクティビティ
				{#if !canViewContent || !profile.list_is_public}
					<span class="tab-lock i-lucide-lock-keyhole" aria-hidden="true"></span>
				{/if}
			</a>
			{#if isOwn}
				<a href="/profile/{profile.username}?tab=likes" class="profile-tab" class:active={activeTab === "likes"}
					>いいね</a
				>
				<a
					href="/profile/{profile.username}?tab=bookmarks"
					class="profile-tab"
					class:active={activeTab === "bookmarks"}
				>
					ブックマーク
				</a>
			{/if}
		</nav>

		<!-- 投稿タブ -->
		{#if activeTab === "posts"}
			{#if data.isBlocked}
				<div class="empty-state">
					<p>@{profile.username} さんをブロックしています</p>
				</div>
			{:else if !canViewContent}
				<div class="empty-state profile-private-state">
					<p>このアカウントの投稿はフォロワーだけが見ることができます</p>
				</div>
			{:else if !data.user}
				<div class="empty-state">
					<p>
						<a href="/auth?next={encodeURIComponent(page.url.pathname + page.url.search)}">ログイン</a
						>すると投稿が見られます
					</p>
				</div>
			{:else if data.listFailed}
				<div class="empty-state" role="alert">
					<p>投稿を読み込めませんでした。時間をおいて開き直してください</p>
				</div>
			{:else if listPosts.length === 0 && !postList.nextCursor}
				<div class="empty-state">
					<p>まだ投稿がありません</p>
				</div>
			{:else}
				{#each listPosts as post (post.id)}
					<PostRow {post} currentUserId={data.user?.id ?? null} />
				{/each}
				{#if postList.nextCursor}
					<LoadMoreButton loading={postList.loading} failed={postList.failed} onclick={postList.loadMore} />
				{/if}
			{/if}
		{/if}

		<!-- 画像タブ -->
		{#if activeTab === "images"}
			{#if !canViewContent}
				<div class="empty-state profile-private-state">
					<p>このアカウントの画像投稿はフォロワーだけが見ることができます</p>
				</div>
			{:else if !data.user}
				<div class="empty-state">
					<p>
						<a href="/auth?next={encodeURIComponent(page.url.pathname + page.url.search)}">ログイン</a
						>すると投稿が見られます
					</p>
				</div>
			{:else if data.listFailed}
				<div class="empty-state" role="alert">
					<p>投稿を読み込めませんでした。時間をおいて開き直してください</p>
				</div>
			{:else if listPosts.length === 0 && !postList.nextCursor}
				<div class="empty-state">
					<p>画像付きの投稿がありません</p>
				</div>
			{:else}
				{#each listPosts as post (post.id)}
					<PostRow {post} currentUserId={data.user?.id ?? null} />
				{/each}
				{#if postList.nextCursor}
					<LoadMoreButton loading={postList.loading} failed={postList.failed} onclick={postList.loadMore} />
				{/if}
			{/if}
		{/if}

		<!-- マイリストタブ -->
		{#if activeTab === "list"}
			{#if !canViewContent || (!profile.list_is_public && !isOwn)}
				<div class="empty-state list-private">
					<svg
						width="36"
						height="36"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="1.5"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
						style="margin-bottom: 12px; color: var(--fg-muted);"
					>
						<rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
						<path d="M7 11V7a5 5 0 0 1 10 0v4" />
					</svg>
					<p>
						{!canViewContent
							? "このアカウントのマイリストはフォロワーだけが見ることができます"
							: "このユーザーのマイリストは非公開です"}
					</p>
				</div>
			{:else if animeList.length === 0}
				<div class="empty-state">
					<p>まだアニメがありません</p>
				</div>
			{:else}
				<div class="profile-mylist">
					<div class="profile-list-controls">
						{#if isOwn}
							<a href="/mylist" class="list-manage-link">リストを管理</a>
						{/if}
						<MylistSortSelect bind:sort={listSort} />
					</div>
					<MylistStatusTabs counts={countMylistByStatus(grouped)} bind:status={selectedStatus} />

					<div role="tabpanel" aria-label={MYLIST_TAB_LABELS[selectedStatus]}>
						{#if grouped[selectedStatus].length === 0}
							<div class="empty-state">
								<p>{MYLIST_TAB_LABELS[selectedStatus]}の作品はありません</p>
							</div>
						{:else}
							<AnimeStatusSection
								animes={grouped[selectedStatus]}
								scoreLabel={isOwn ? "自分のスコア" : `${displayName}のスコア`}
								scoreButtonFor={isOwn ? scoreButtonFor : undefined}
								listButtonFor={showListButtons ? listButtonFor : undefined}
							/>
						{/if}
					</div>
				</div>
			{/if}
		{/if}

		<!-- アクティビティタブ（181）。マイリストと同じ相手に見せる -->
		{#if activeTab === "activity"}
			{#if !canViewContent || (!profile.list_is_public && !isOwn)}
				<div class="empty-state profile-private-state">
					<p>
						{!canViewContent
							? "このアカウントのアクティビティはフォロワーだけが見ることができます"
							: "このユーザーのマイリストは非公開です"}
					</p>
				</div>
			{:else if data.activity === null}
				<div class="empty-state">
					<p>アクティビティを読み込めませんでした。ページを再読み込みしてください</p>
				</div>
			{:else if activityList.items.length === 0 && !activityList.nextCursor}
				<div class="empty-state">
					<p>
						{isOwn
							? "マイリストを視聴予定・視聴中・完了にすると、ここに流れます"
							: "まだアクティビティがありません"}
					</p>
				</div>
			{:else}
				<ActivityFeed
					items={activityList.items}
					canLike={Boolean(data.user)}
					showUser={false}
					viewerId={data.user?.id}
				/>
				{#if activityList.nextCursor}
					<LoadMoreButton
						loading={activityList.loading}
						failed={activityList.failed}
						onclick={activityList.loadMore}
					/>
				{/if}
			{/if}
		{/if}

		<!-- いいねタブ -->
		{#if activeTab === "likes"}
			{#if !isOwn}
				<div class="empty-state profile-private-state">
					<p>他のユーザーのいいねは表示できません</p>
				</div>
			{:else if data.listFailed}
				<div class="empty-state" role="alert">
					<p>投稿を読み込めませんでした。時間をおいて開き直してください</p>
				</div>
			{:else if listPosts.length === 0 && !postList.nextCursor}
				<div class="empty-state">
					<p>いいねした投稿がありません</p>
				</div>
			{:else}
				{#each listPosts as post (post.id)}
					<PostRow {post} currentUserId={data.user?.id ?? null} />
				{/each}
				{#if postList.nextCursor}
					<LoadMoreButton loading={postList.loading} failed={postList.failed} onclick={postList.loadMore} />
				{/if}
			{/if}
		{/if}

		<!-- ブックマークタブ（自分だけ） -->
		{#if activeTab === "bookmarks" && isOwn}
			{#if data.listFailed}
				<div class="empty-state" role="alert">
					<p>投稿を読み込めませんでした。時間をおいて開き直してください</p>
				</div>
			{:else if listPosts.length === 0 && !postList.nextCursor}
				<div class="empty-state">
					<p>保存した投稿はまだありません</p>
				</div>
			{:else}
				{#each listPosts as post (post.id)}
					<PostRow {post} currentUserId={data.user?.id ?? null} />
				{/each}
				{#if postList.nextCursor}
					<LoadMoreButton loading={postList.loading} failed={postList.failed} onclick={postList.loadMore} />
				{/if}
			{/if}
		{/if}
	</div>

	<aside class="sidebar-column">
		<CachedTrendingPanel />
	</aside>
</div>

<style>
/* 入力欄の下の補足。左に説明、右に残り文字数 */
.field-hint--split {
	display: flex;
	justify-content: space-between;
	gap: 12px;
}
.field-hint-count {
	flex: none;
}
.profile-stat--link {
	text-decoration: none;
	color: inherit;
	cursor: pointer;
}

.profile-kebab-menu {
	position: relative;
}

.profile-kebab-btn {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 34px;
	height: 34px;
	border: 1px solid var(--color-border);
	border-radius: 999px;
	corner-shape: round;
	background: transparent;
	color: var(--color-text-muted);
	cursor: pointer;
	font-size: 20px;
	line-height: 1;
}

.profile-kebab-btn:hover {
	background: var(--color-surface-hover);
	color: var(--color-text);
}

.profile-kebab-dropdown {
	position: absolute;
	right: 0;
	top: calc(100% + 6px);
	z-index: 100;
	min-width: 140px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	background: var(--color-surface);
	box-shadow: 0 8px 24px rgb(0 0 0 / 0.24);
	overflow: hidden;
}

.profile-kebab-dropdown .danger-menuitem {
	color: var(--color-danger);
}

.profile-kebab-dropdown button {
	display: block;
	width: 100%;
	padding: 10px 14px;
	border: 0;
	background: transparent;
	color: var(--color-text);
	font-size: 14px;
	text-align: left;
	cursor: pointer;
}

.profile-kebab-dropdown button:hover {
	background: var(--color-surface-hover);
}

.profile-lock-badge {
	display: inline-flex;
	align-items: center;
	margin-left: 6px;
	padding: 1px 6px;
	border: 1px solid var(--color-border);
	border-radius: 999px;
	corner-shape: round;
	color: var(--color-text-muted);
	font-size: 0.72rem;
	font-weight: 700;
	vertical-align: middle;
}

.profile-tabs {
	position: relative;
	display: flex;
	border-bottom: 1px solid var(--color-border);
	margin: 16px 0 0;
	/* 入りきらない幅では横スクロールで見せる（タブの文字は折り返さない、#429） */
	overflow-x: auto;
	scrollbar-width: none;
}

.profile-tab {
	padding: 10px 20px;
	font-size: 0.9rem;
	font-weight: 500;
	color: var(--color-text-muted);
	text-decoration: none;
	border-bottom: 2px solid transparent;
	margin-bottom: -1px;
	transition:
		color 0.15s,
		border-color 0.15s;
	display: flex;
	align-items: center;
	gap: 6px;
	flex-shrink: 0;
	white-space: nowrap;
}

/* スマホでは入りきる幅なら余りを均等に分け、入らなければ横に送る */
@media (max-width: 480px) {
	.profile-tab {
		flex: 1 0 auto;
		justify-content: center;
		padding: 10px 14px;
		font-size: 0.85rem;
	}
}

.profile-tab:hover {
	color: var(--color-text);
}

.profile-tab.active {
	color: var(--color-accent);
	border-bottom-color: var(--color-accent);
	font-weight: 700;
}

.report-modal-card {
	width: min(100%, 420px);
	border: 1px solid var(--color-border, var(--border, #334155));
	border-radius: var(--radius-sm);
	background: var(--color-surface, var(--surface, #1e293b));
	box-shadow: 0 24px 60px rgb(0 0 0 / 0.36);
}

.report-modal-footer {
	display: flex;
	align-items: center;
	justify-content: flex-end;
	gap: 12px;
	padding: 12px 14px;
	border-top: 1px solid var(--color-border, var(--border, #334155));
}

.report-modal-body {
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 14px;
}

.report-field {
	display: flex;
	flex-direction: column;
	gap: 6px;
	color: var(--color-text-secondary, var(--fg-muted, #94a3b8));
	font-size: 13px;
	font-weight: 700;
}

.report-field select,
.report-field textarea {
	width: 100%;
	border: 1px solid var(--color-border, var(--border, #334155));
	border-radius: var(--radius-control);
	background: var(--color-bg, var(--bg, #0f172a));
	color: var(--color-text, var(--fg, #e2e8f0));
	padding: 9px 10px;
	font: inherit;
	font-weight: 500;
}

.report-field textarea {
	resize: vertical;
}

.report-message {
	margin: 0;
	color: var(--color-text-muted, var(--fg-muted, #94a3b8));
	font-size: 13px;
}

.profile-edit-modal-card {
	display: flex;
	flex-direction: column;
	width: min(100%, 520px);
	max-height: calc(100dvh - 32px);
	overflow: hidden;
	border: 1px solid var(--color-border, var(--border, #334155));
	border-radius: var(--radius-sm);
	background: var(--color-surface, var(--surface, #1e293b));
	box-shadow: 0 24px 60px rgb(0 0 0 / 0.36);
}

.profile-edit-modal-footer {
	display: flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: flex-end;
	gap: 12px;
	padding: 12px 14px;
	border-top: 1px solid var(--color-border, var(--border, #334155));
}

.profile-edit-modal-form {
	display: flex;
	flex: 1 1 auto;
	flex-direction: column;
	min-height: 0;
	overflow: hidden;
}

.profile-edit-modal-body {
	display: flex;
	flex: 1 1 auto;
	flex-direction: column;
	gap: 16px;
	min-height: 0;
	padding: 14px;
	overflow-y: auto;
}

/* 欄どうしの間は .profile-edit-modal-body の gap だけにする（.field の下の余白と重なって広がっていた） */
.profile-edit-modal-body :global(.field) {
	margin-bottom: 0;
}

.profile-avatar-editor {
	display: flex;
	align-items: center;
	gap: 14px;
}

.profile-header-editor {
	display: block;
	padding: 0;
	font: inherit;
	color: inherit;
	text-align: inherit;
	cursor: pointer;
	transition: opacity 0.15s;
	overflow: hidden;
	width: 100%;
	aspect-ratio: 3 / 1;
	border: 1px solid var(--color-border, var(--border, #334155));
	border-radius: var(--radius-sm);
	background: var(--color-bg, var(--bg, #0f172a));
}

.profile-header-editor img {
	display: block;
	width: 100%;
	aspect-ratio: 3 / 1;
	object-fit: cover;
}

.profile-header-editor-empty {
	display: grid;
	place-items: center;
	height: 100%;
	color: var(--color-text-muted, var(--fg-muted, #94a3b8));
	font-size: 13px;
}

.profile-header-editor:hover {
	opacity: 0.8;
}

.profile-image-actions {
	display: flex;
	align-items: center;
	gap: 8px;
}

.profile-header-actions-row {
	margin-top: 8px;
}

/* 「ブロック中」は押せない状態の表示なので、灰色の枠にして押せる見た目（カーソル・ホバー）を消す */
.profile-blocked-label {
	cursor: default;
	font-size: 13px;
}

.profile-blocked-label:hover:not(:disabled) {
	background: transparent;
}

/* 画像のボタンは補助の操作なので灰色の枠（.btn-secondary）にし、青は「保存する」だけに残す */
.profile-image-button {
	position: relative;
	cursor: pointer;
	font-size: 13px;
}

.profile-image-button input {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip: rect(0 0 0 0);
	clip-path: inset(50%);
	white-space: nowrap;
}

.tab-lock {
	font-size: 0.75rem;
}

.empty-state {
	text-align: center;
	padding: 48px 0;
	color: var(--color-text-muted);
}

.list-private {
	display: flex;
	flex-direction: column;
	align-items: center;
}

.profile-mylist {
	padding-top: 12px;
}

.profile-list-controls {
	display: flex;
	align-items: center;
	justify-content: flex-end;
	gap: 12px;
	margin-bottom: 8px;
}

.profile-stat--link:hover strong {
	color: var(--color-accent);
}

.list-manage-link {
	margin-right: auto;
	font-size: 0.8rem;
	color: var(--color-accent);
	text-decoration: none;
}

.list-manage-link:hover {
	text-decoration: underline;
}
</style>
