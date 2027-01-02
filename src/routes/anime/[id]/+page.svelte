<script lang="ts">
import { tick, untrack } from "svelte";
import { tabListKeys } from "#lib/actions/tabListKeys.ts";
import { isCoverHiddenWithoutCopyright } from "#lib/anime-cover.ts";
import { animeRelationLabel, animeSeasonLabel, animeTypeLabel } from "#lib/anime-labels.ts";
import { canRenderAnimeOg } from "#lib/anime-og.ts";
import AddToCollectionModal from "#lib/components/AddToCollectionModal.svelte";
import AnimeIcon from "#lib/components/AnimeIcon.svelte";
import AnimePosterTile from "#lib/components/AnimePosterTile.svelte";
import AnimeRegisterForm from "#lib/components/AnimeRegisterForm.svelte";
import BackLink from "#lib/components/BackLink.svelte";
import InfoTip from "#lib/components/InfoTip.svelte";
import Modal from "#lib/components/Modal.svelte";
import ModalHeader from "#lib/components/ModalHeader.svelte";
import MyListModal from "#lib/components/MyListModal.svelte";
import MyListStatusPopover from "#lib/components/MyListStatusPopover.svelte";
import { requestRoomMute, requestRoomUnmute } from "#lib/components/post/room-mute.ts";
import SeoMeta from "#lib/components/SeoMeta.svelte";
import ShareMenu, { type ShareMenuExtraItem } from "#lib/components/ShareMenu.svelte";
import StreamingLinks from "#lib/components/StreamingLinks.svelte";
import UserRow from "#lib/components/UserRow.svelte";
import { enhance } from "#lib/enhance.ts";
import {
	episodeRoomChipLabels,
	episodeRoomEntryState,
	formatAiringTime,
	isEpisodeRoomEntryLive,
} from "#lib/episode-room.ts";
import { ANIME_STATUS_LABELS } from "#lib/mylist/status.ts";
import { MAX_RECOMMEND_RECIPIENTS } from "#lib/recommendation.ts";
import type { AnimeStatus, UserAnimeEntry } from "#lib/types.ts";
import {
	type BroadcastOverrideKind,
	formatBroadcastOverrideEpisodeSummary,
	formatBroadcastOverrideKindLabel,
} from "#lib/utils/broadcast-episodes.ts";
import type { SubmitFunction } from "$app/forms";
import { invalidateAll } from "$app/navigation";
import { page } from "$app/state";
import type { PageProps } from "./$types";

interface UserResult {
	id: string;
	username: string;
	display_name: string | null;
	avatar_url: string | null;
}

let { data, form }: PageProps = $props();

const displayStudios = $derived(data.anime.studio ?? []);
const displayGenres = $derived(data.anime.genre ?? []);
// 共有したときのカードの説明（#271）: 「2026年秋・TV アニメ。ジャンル」＋ Anipolis でできること
const ogDescription = $derived.by(() => {
	const facts = [animeSeasonLabel(data.anime.season), animeTypeLabel(data.anime.type)].filter(Boolean).join("・");
	const genres = displayGenres.slice(0, 3).join("・");
	const lead = [facts, genres].filter(Boolean).join("。");
	return `${lead ? `${lead}。` : ""}${data.anime.title}の感想・実況・視聴記録を Anipolis で。`;
});
// 共有用カード（1200x630、/og/anime/[id]）。© の無いカバーは作品ページで隠しているので、カードも既定の画像にする。
// カードが未作成の作品は /og/anime/[id] が既定の画像を返す
const ogImage = $derived(canRenderAnimeOg(data.anime) ? `/og/anime/${data.anime.id}` : null);
const displayOfficialLinks = $derived(
	buildDisplayOfficialLinks(data.anime.official_site_url, data.anime.official_x_url),
);
const displayResources = $derived(
	buildDisplayResources(
		data.anime.resources,
		data.anime.mal_id,
		data.syobocalUrl,
		data.anime.official_site_url,
		data.anime.official_x_url,
	),
);
const hasWorkInfo = $derived(
	displayStudios.length > 0 ||
		(data.anime.producer?.length ?? 0) > 0 ||
		!!data.anime.source ||
		!!data.anime.season ||
		displayGenres.length > 0,
);
const hasEntryInfo = $derived(
	(data.anime.official_hashtag?.length ?? 0) > 0 || displayOfficialLinks.length > 0 || displayResources.length > 0,
);
const prequelRelations = $derived(data.relations.filter((relation) => relation.relation_type === "Prequel"));
const sequelRelations = $derived(data.relations.filter((relation) => relation.relation_type === "Sequel"));
const otherRelations = $derived(
	data.relations.filter((relation) => relation.relation_type !== "Prequel" && relation.relation_type !== "Sequel"),
);
const relationGroups = $derived(
	[
		{ key: "prequel", label: "前作", relations: prequelRelations },
		{ key: "sequel", label: "続編", relations: sequelRelations },
		{ key: "other", label: "その他", relations: otherRelations },
	].filter((group) => group.relations.length > 0),
);
// 「その他」だけのときは、見出し「関連作品」の下に同じような小見出しを重ねない
const showRelationGroupLabels = $derived(relationGroups.length > 1 || relationGroups[0]?.key !== "other");
const animeListHref = $derived(getAnimeListHref());
// 話数ルームの「Latest」: 放送中の作品で、投稿できる最も新しい話
const latestEpisodeRoom = $derived(
	[...data.episodeRooms]
		.reverse()
		.find((entry) => entry.kind === "episode" && episodeRoomEntryState(entry, episodeRoomNow) === "open"),
);
const episodeRoomChips = $derived(episodeRoomChipLabels(data.episodeRooms));
const isAnimeAiring = $derived(data.anime.computed_broadcast_status === "airing");
const hasScore = $derived(data.anime.avg_score != null && (data.anime.score_count ?? 0) > 0);

const broadcastLabels: Record<string, string> = {
	airing: "放送中",
	upcoming: "放送予定",
	finished: "放送終了",
	unknown: "未定",
};

function getAnimeListHref() {
	const from = page.url.searchParams.get("from");
	if (!from) return "/anime";

	try {
		const url = new URL(from, page.url.origin);
		if (url.origin !== page.url.origin || url.pathname !== "/anime") return "/anime";
		return `${url.pathname}${url.search}`;
	} catch {
		return "/anime";
	}
}

/** 「2026年10月3日〜」「2024年4月6日〜6月29日」（同じ年なら終わりの年を省く） */
function formatAiredPeriod(airedFrom: string | null, airedTo: string | null): string | null {
	const from = parseDateParts(airedFrom);
	if (!from) return null;
	const to = parseDateParts(airedTo);
	const start = `${from.year}年${from.month}月${from.day}日`;
	if (!to) return `${start}〜`;
	return `${start}〜${to.year === from.year ? "" : `${to.year}年`}${to.month}月${to.day}日`;
}

function parseDateParts(value: string | null): { year: number; month: number; day: number } | null {
	const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})/);
	return match ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) } : null;
}

/** 話数ルームの日付「10月24日」（年はタイトル下の放送期間で分かるので省く） */
function formatRoomDate(value: string | null): string {
	const date = parseDateParts(value);
	return date ? `${date.month}月${date.day}日` : "";
}

/** 「全12話」。話数が数字でなければそのまま「〜話」 */
function formatEpisodeCount(value: string): string {
	return /^\d+$/.test(value) ? `全${value}話` : `${value}話`;
}

import { formatCompactCount, formatCount } from "#lib/utils/format.ts";
import { isHttpUrl, isMalUrl } from "#lib/utils/url.ts";

function buildDisplayOfficialLinks(officialSiteUrl: string | null, officialXUrl: string | null) {
	const links: { name: string; url: string }[] = [];

	if (isHttpUrl(officialSiteUrl)) links.push({ name: "公式サイト", url: officialSiteUrl });
	if (isHttpUrl(officialXUrl)) links.push({ name: "公式X", url: officialXUrl });

	return dedupeLinks(links);
}

function buildDisplayResources(
	resources: { name: string; url: string }[],
	malId: number | null,
	syobocalUrl: string | null,
	officialSiteUrl: string | null,
	officialXUrl: string | null,
) {
	const links: { name: string; url: string }[] = [];

	// 作品の外部ページは MAL・しょぼいカレンダー・Wikipedia の順に同列で並べる
	if (malId) links.push({ name: "MAL", url: `https://myanimelist.net/anime/${malId}` });
	if (isHttpUrl(syobocalUrl)) links.push({ name: "しょぼいカレンダー", url: syobocalUrl });
	links.push(
		...resources
			.filter((resource) => resource.name && isHttpUrl(resource.url))
			.map((resource) => {
				if (isMalUrl(resource.url) || resource.name.toLowerCase() === "mal") {
					return null;
				}
				if (resource.name === "Home" || resource.name.toLowerCase() === "official site") {
					return null;
				}
				if (resource.url === officialSiteUrl || resource.url === officialXUrl) return null;
				return resource;
			})
			.filter((resource): resource is { name: string; url: string } => resource !== null),
	);

	return dedupeLinks(links);
}

function dedupeLinks(links: { name: string; url: string }[]) {
	const seen = new Set<string>();
	return links.filter((link) => {
		const key = link.url.toLowerCase();
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

let myListModalOpen = $state(false);
// マイリストのボタンの左側から開く、状態だけを選ぶ欄
let myListStatusOpen = $state(false);
let myListStatusAnchor = $state<HTMLElement | null>(null);
// マイリストのボタンは、アニメ一覧のカードと同じく登録したかどうかを形と色で示す
// 保存の応答が来たら、マイリストのボタンと登録者数をすぐ変える（ページの読み直しは裏で待つ）
let savedMyList = $state.raw<{
	animeId: typeof data.anime.id;
	entry: UserAnimeEntry | null;
	listCount: number;
} | null>(null);
const userEntry = $derived(savedMyList?.animeId === data.anime.id ? savedMyList.entry : data.anime.user_entry);
const listCount = $derived(
	savedMyList?.animeId === data.anime.id ? savedMyList.listCount : (data.anime.list_count ?? 0),
);
function handleMyListSaved(entry: UserAnimeEntry | null, savedAnimeId: string) {
	// 保存中に別の作品へ移っていたら、その作品の表示には使わない
	if (savedAnimeId !== String(data.anime.id)) return;
	const delta = (entry ? 1 : 0) - (userEntry ? 1 : 0);
	const saved = { animeId: data.anime.id, entry, listCount: Math.max(0, listCount + delta) };
	savedMyList = saved;
	// 読み直しが済んだらページのデータに戻す（その間にもう一度保存していたら、新しい方を残す）
	void invalidateAll().finally(() => {
		if (savedMyList === saved) savedMyList = null;
	});
}
const myListLabel = $derived.by(() => {
	const status = userEntry?.status as AnimeStatus | undefined;
	return status ? `マイリスト: ${ANIME_STATUS_LABELS[status]}` : "マイリストに追加";
});
let showUserListModal = $state(false);
let recommendModalOpen = $state(false);
let collectionModalOpen = $state(false);

// 題名の右の「…」。ログイン中は、共有のほかに「ルームをミュート」を並べる（流れてくる前にミュートしておく入口）。
// 押したらすぐ切り替え、結果を項目の文字で見せる
let roomMuted = $state(untrack(() => data.roomMuted));
let roomMuteNote = $state<"" | "muted" | "unmuted" | "failed">("");
$effect(() => {
	roomMuted = data.roomMuted;
});

async function setRoomMuted(next: boolean) {
	// 応答が返る前に別の作品へ移っていたら、移った先の表示には反映しない（ページは作品の間で使い回される）
	const animeId = data.anime.id;
	const ok = next ? await requestRoomMute({ kind: "anime", id: animeId }) : await requestRoomUnmute(animeId);
	if (data.anime.id !== animeId) return;
	if (ok) roomMuted = next;
	roomMuteNote = !ok ? "failed" : next ? "muted" : "unmuted";
	// メニューが閉じたあとで元の文字に戻す
	setTimeout(() => (roomMuteNote = ""), 1500);
}

const moreItems = $derived.by((): ShareMenuExtraItem[] => {
	if (roomMuteNote === "failed") {
		return [{ icon: "i-lucide-circle-alert", label: "変更できませんでした", onSelect: () => {} }];
	}
	if (roomMuteNote) {
		const label = roomMuteNote === "muted" ? "ミュートしました" : "ミュートを解除しました";
		return [{ icon: "i-lucide-check", label, onSelect: () => {} }];
	}
	if (roomMuted) {
		return [
			{
				icon: "i-lucide-volume-2",
				label: "ルームのミュートを解除",
				onSelect: () => setRoomMuted(false),
				linger: true,
			},
		];
	}
	return [{ icon: "i-lucide-volume-x", label: "ルームをミュート", onSelect: () => setRoomMuted(true), linger: true }];
});
// 別の作品へ移ったら閉じる（ページが使い回されると、前の作品のチェック状態のまま新しい作品に保存してしまう）
$effect(() => {
	void data.anime.id;
	untrack(() => {
		collectionModalOpen = false;
		myListStatusOpen = false;
		// 推薦も、前の作品で選んだ相手のまま新しい作品を送らないように閉じて選び直しにする
		recommendModalOpen = false;
		clearRecipients();
		recommendFeedback = "";
		recommendError = "";
	});
});
let hideRecommendFormResult = $state(false);
const recommendFormMessage = $derived(hideRecommendFormResult ? "" : (form?.recommendMessage ?? ""));
const recommendFormSuccess = $derived(!hideRecommendFormResult && Boolean(form?.recommendSuccess));
// svelte-ignore state_referenced_locally
let adminEditOpen = $state(Boolean(form?.success || form?.message || (form && "roomMessage" in form)));
// 話数ルームの管理操作の結果を返したときは、そのタブを開いておく（最初の値だけを使う）
// svelte-ignore state_referenced_locally
let activeAdminTab = $state<"basic" | "overrides" | "rooms">(form && "roomMessage" in form ? "rooms" : "basic");
let activeRoomTab = $state<"log" | "event">("log");
let overrideFormOpen = $state(false);
let selectedOverrideKind = $state<BroadcastOverrideKind>("cancelled");
let overrideAdvancedOpen = $state(false);
$effect(() => {
	if (form?.success || form?.message) adminEditOpen = true;
});

$effect(() => {
	if (form?.recommendSuccess || form?.recommendMessage) {
		hideRecommendFormResult = false;
		recommendModalOpen = true;
	}
});

const overrideKindOptions: { kind: BroadcastOverrideKind; label: string; description: string }[] = [
	{ kind: "cancelled", label: "放送休止", description: "休止カードを表示" },
	{ kind: "recap", label: "総集編/特別編", description: "話数を進めずに表示" },
	{ kind: "time_change", label: "放送時間変更", description: "開始時刻や枠を変更" },
	{ kind: "marathon", label: "一挙放送", description: "話数範囲をまとめて表示" },
	{ kind: "custom", label: "詳細設定", description: "全項目を直接指定" },
];

function selectOverrideKind(kind: BroadcastOverrideKind) {
	selectedOverrideKind = kind;
	overrideAdvancedOpen = kind === "custom";
}

function openRecommendModal() {
	recommendError = "";
	recommendFeedback = "";
	hideRecommendFormResult = true;
	recommendModalOpen = true;
}

let coverUrl = $state("");
// 画像はあるが © が無いため表示されていない（管理者にだけ理由を示す）
let coverHidden = $state(false);

$effect(() => {
	coverUrl = data.anime.cover_url ?? "";
	coverHidden = isCoverHiddenWithoutCopyright(data.anime);
});

async function resizeImage(file: File, maxWidth: number): Promise<Blob> {
	return new Promise((resolve) => {
		const img = new Image();
		const url = URL.createObjectURL(file);
		img.onload = () => {
			URL.revokeObjectURL(url);
			const ratio = Math.min(maxWidth / img.width, 1);
			const canvas = document.createElement("canvas");
			canvas.width = Math.round(img.width * ratio);
			canvas.height = Math.round(img.height * ratio);
			const ctx = canvas.getContext("2d");
			if (!ctx) {
				resolve(file);
				return;
			}
			ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
			canvas.toBlob((blob) => resolve(blob ?? file), "image/jpeg", 0.95);
		};
		img.src = url;
	});
}
let coverUploading = $state(false);
let coverFileInput = $state<HTMLInputElement | null>(null);
let coverError = $state("");

async function uploadCover(e: Event) {
	const input = e.target as HTMLInputElement;
	const file = input.files?.[0];
	if (!file) return;

	coverUploading = true;
	coverError = "";
	const resized = await resizeImage(file, 2000);
	const form = new FormData();
	form.append("file", resized, file.name.replace(/\.[^.]+$/, ".jpg"));
	form.append("anime_id", String(data.anime.id));

	const res = await fetch("/api/upload/anime-cover", { method: "POST", body: form });
	if (res.ok) {
		const json = await res.json();
		if (json.visible === false) {
			coverHidden = true;
		} else {
			coverUrl = json.url;
			coverHidden = false;
		}
	} else {
		const json = await res.json().catch(() => ({}));
		coverError = json.message ?? "アップロードに失敗しました";
	}
	coverUploading = false;
	input.value = "";
}
let recipientQuery = $state("");
let recipientResults = $state<UserResult[]>([]);
let selectedRecipients = $state<UserResult[]>([]);
const recipientLimitReached = $derived(selectedRecipients.length >= MAX_RECOMMEND_RECIPIENTS);
let recipientInput = $state<HTMLInputElement | null>(null);
let recipientSearching = $state(false);
let recipientDebounce = $state<ReturnType<typeof setTimeout> | null>(null);
let recommendSubmitting = $state(false);
let recommendFeedback = $state("");
let recommendError = $state("");
let liveEpisodeRoomKeys = $state(new Set<string>());
// 一覧の状態（投稿できる／未放送）を開く時刻で計算し直すための現在時刻（30秒ごとに更新）
let episodeRoomNow = $state(Date.now());

function handleRecipientInput() {
	recommendFeedback = "";
	recommendError = "";
	if (recipientDebounce) clearTimeout(recipientDebounce);
	const q = recipientQuery.trim().replace(/^@/, "");
	if (q.length === 0 || recipientLimitReached) {
		recipientResults = [];
		return;
	}
	recipientDebounce = setTimeout(async () => {
		recipientSearching = true;
		try {
			const res = await fetch(`/api/users/search?q=${encodeURIComponent(q)}`);
			const users: UserResult[] = res.ok ? await res.json() : [];
			// 打ち直したあとに届いた古い結果は出さない
			if (q !== recipientQuery.trim().replace(/^@/, "")) return;
			recipientResults = users.filter((user) => user.id !== data.user?.id);
		} catch {
			recipientResults = [];
		} finally {
			recipientSearching = false;
		}
	}, 250);
}

// この作品をすでに推薦した相手。同じ相手に同じ作品は二度送れないので、候補では「推薦済み」と出して選べなくする。
// 読み込んだ分に、この画面で送った分を足す。送った分は作品ごとに覚える（ページは作品をまたいで使い回される）
let sentRecipientsByAnime = $state<Record<string, string[]>>({});
const recommendedRecipientIds = $derived(
	new Set([...data.recommendedRecipientIds, ...(sentRecipientsByAnime[data.anime.id] ?? [])]),
);

// 選んだ相手は候補から外す（同じ人を二度選べないように）
const recipientCandidates = $derived(
	recipientResults.filter((user) => !selectedRecipients.some((selected) => selected.id === user.id)),
);

function selectRecipient(user: UserResult) {
	// 送信中に足した相手は送る内容に入らないので、応答が返るまで足せないようにする
	if (recommendSubmitting) return;
	if (recommendedRecipientIds.has(user.id)) return;
	if (recipientLimitReached || selectedRecipients.some((selected) => selected.id === user.id)) return;
	selectedRecipients = [...selectedRecipients, user];
	if (recipientDebounce) clearTimeout(recipientDebounce);
	recipientQuery = "";
	recipientResults = [];
	recommendFeedback = "";
	recommendError = "";
	// 押した候補の行は消えるので、続けて次の相手を探せるように入力欄へ戻す
	recipientInput?.focus();
}

function removeRecipient(userId: string) {
	if (recommendSubmitting) return;
	selectedRecipients = selectedRecipients.filter((user) => user.id !== userId);
	recommendFeedback = "";
	recommendError = "";
	recipientInput?.focus();
}

function clearRecipients() {
	if (recipientDebounce) clearTimeout(recipientDebounce);
	selectedRecipients = [];
	recipientQuery = "";
	recipientResults = [];
}

// 送り終えたらモーダルは閉じ、押した「推薦する」のボタンをしばらく「送信しました」にする
let recommendSent = $state(false);
let recommendSentTimer: ReturnType<typeof setTimeout> | null = null;

function flashRecommendSent() {
	recommendSent = true;
	if (recommendSentTimer) clearTimeout(recommendSentTimer);
	recommendSentTimer = setTimeout(() => {
		recommendSent = false;
	}, 3000);
}

const handleRecommendSubmit: SubmitFunction = () => {
	recommendSubmitting = true;
	recommendFeedback = "";
	recommendError = "";
	hideRecommendFormResult = true;
	// 送信中は相手を変えられないようにする（探している途中の候補も片づける）
	if (recipientDebounce) clearTimeout(recipientDebounce);
	recipientQuery = "";
	recipientResults = [];
	// 応答を待つあいだに別の作品へ移ることがあるので、送った時点の作品と相手を覚えておく
	const submittedAnimeId = data.anime.id;
	const submittedRecipients = selectedRecipients;
	return async ({ result }) => {
		recommendSubmitting = false;
		const sent =
			result.type === "success"
				? (result.data as { sentCount?: number; failedRecipientIds?: string[] } | undefined)
				: undefined;
		const failedIds = new Set(sent?.failedRecipientIds ?? []);
		if (result.type === "success") {
			const sentIds = submittedRecipients.map((user) => user.id).filter((id) => !failedIds.has(id));
			sentRecipientsByAnime = {
				...sentRecipientsByAnime,
				[submittedAnimeId]: [...(sentRecipientsByAnime[submittedAnimeId] ?? []), ...sentIds],
			};
		}
		// 別の作品へ移っていたら、結果をいまの画面には出さない（送った作品の「推薦済み」だけ覚えた）
		if (data.anime.id !== submittedAnimeId) return;
		if (result.type === "success") {
			if (failedIds.size === 0) {
				// 同じ作品を続けて推薦することはまず無いので、送れたら閉じる
				clearRecipients();
				recommendModalOpen = false;
				flashRecommendSent();
				return;
			}
			// 一部だけ送れたときは閉じず、送れなかった相手だけを残して知らせる
			selectedRecipients = submittedRecipients.filter((user) => failedIds.has(user.id));
			recommendFeedback = `${sent?.sentCount ?? 0}人に送信しました`;
			recommendError = "残りの相手には送れませんでした";
		} else if (result.type === "failure") {
			recommendError =
				(result.data as { recommendMessage?: string })?.recommendMessage ?? "推薦の送信に失敗しました";
		} else {
			recommendError = "推薦の送信に失敗しました";
		}
	};
};

function refreshLiveEpisodeRooms() {
	const now = new Date();
	const nowMs = now.getTime();
	episodeRoomNow = nowMs;
	liveEpisodeRoomKeys = new Set(
		data.episodeRooms.filter((entry) => isEpisodeRoomEntryLive(entry, nowMs)).map((entry) => entry.key),
	);
}

$effect(() => {
	data.anime.id;
	refreshLiveEpisodeRooms();
	const id = setInterval(refreshLiveEpisodeRooms, 30_000);
	return () => clearInterval(id);
});
</script>

<SeoMeta
	title="{data.anime.title} - Anipolis"
	description={ogDescription}
	image={ogImage}
	imageAlt="{data.anime.title}のカバー"
	card={ogImage ? "summary_large_image" : null}
/>

{#snippet relationsSection()}
	{#if data.relations.length > 0}
		<section class="relations-section">
			<h2>関連作品</h2>
			{#each relationGroups as group (group.key)}
				{#if group.relations.length > 0}
					<div class="relation-group">
						{#if showRelationGroupLabels}
							<h3>{group.label}</h3>
						{/if}
						<div class="relation-list">
							{#each group.relations as relation (`${relation.relation_type}-${relation.related_anime_mal_id}`)}
								<div class="relation-item">
									<AnimePosterTile
										href="/anime/{relation.anime.id}"
										title={relation.anime.title}
										coverUrl={relation.anime.cover_url}
										note={group.key === "other"
											? animeRelationLabel(relation.relation_type) || undefined
											: undefined}
									/>
								</div>
							{/each}
						</div>
					</div>
				{/if}
			{/each}
		</section>
	{/if}
{/snippet}

<div class="detail-page">
	<BackLink fallbackHref={animeListHref} class="anime-detail-back">← 戻る</BackLink>

	<div class="anime-layout">
		<div class="title-block">
			<!-- 共有（#271）は未ログインでも使えるよう、操作の段ではなく題名の右に記号だけの丸いボタンで置く。
			     情報の行に入れると情報の一部に見え、スマホ幅で1つだけ次の行に落ちる（#707） -->
			<div class="title-head">
				<div class="title-head-text">
					<h1 class="anime-title">{data.anime.title}</h1>
					{#if data.anime.title_en}
						<p class="anime-title-en">{data.anime.title_en}</p>
					{/if}
				</div>
				<!-- ログイン中は「…」にして、共有と「ルームをミュート」をまとめる。未ログインは共有だけなので、共有の記号のまま -->
				{#if data.user}
					<ShareMenu title={data.anime.title} variant="more" extraItems={moreItems} />
				{:else}
					<ShareMenu title={data.anime.title} variant="icon" />
				{/if}
			</div>
			<!-- 押せない情報（放送状態・種別・話数・放送期間）は「·」で区切った文字にし、放送状態は色の点で示す。
			     シーズン（一覧へのリンク）は放送期間の言い直しになるので、作品情報のタグの段に置く（#707） -->
			<div class="meta-row">
				<span class="meta-text">
					<span class="meta-status status-{data.anime.computed_broadcast_status}">
						{broadcastLabels[data.anime.computed_broadcast_status] ?? data.anime.computed_broadcast_status}
					</span>
					{#if data.anime.type}
						<span>{animeTypeLabel(data.anime.type)}</span>
					{/if}
					{#if data.anime.episode_count}
						<span>{formatEpisodeCount(data.anime.episode_count)}</span>
					{/if}
					{#if data.anime.aired_from}
						<span>{formatAiredPeriod(data.anime.aired_from, data.anime.aired_to)}</span>
					{/if}
				</span>
			</div>
		</div>

		<!-- Left: Cover + production info -->
		<aside class="left-panel">
			<div class="cover-col">
				<div class="anime-cover">
					{#if coverUrl}
						<!-- ページでいちばん大きい画像（LCP）なので先に取りに行く。描画には影響しない -->
						<img src={coverUrl} alt={data.anime.title} fetchpriority="high">
					{:else}
						<div class="anime-cover-placeholder">
							<AnimeIcon size={56} />
						</div>
					{/if}
					{#if data.isAdmin}
						<button
							type="button"
							class="cover-upload-btn"
							title="カバー画像を変更"
							aria-label="カバー画像を変更"
							class:uploading={coverUploading}
							onclick={() => coverFileInput?.click()}
						>
							{#if coverUploading}
								<span>...</span>
							{:else}
								<svg
									width="16"
									height="16"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
									aria-hidden="true"
								>
									<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
									<polyline points="17 8 12 3 7 8" />
									<line x1="12" y1="3" x2="12" y2="15" />
								</svg>
							{/if}
						</button>
						<input
							bind:this={coverFileInput}
							type="file"
							accept="image/jpeg,image/png,image/webp,image/avif"
							onchange={uploadCover}
							disabled={coverUploading}
							class="cover-upload-file"
						>
					{/if}
				</div>
				{#if data.anime.copyright}
					<p class="copyright-notice">{data.anime.copyright}</p>
				{/if}
			</div>
			<div class="left-panel-info">
				{#if coverError}
					<p class="cover-error">{coverError}</p>
				{/if}
				{#if data.isAdmin && coverHidden}
					<p class="cover-hidden-note">権利表記（©）が未設定のため、カバー画像は表示されていません。</p>
				{/if}

				<!-- 作品情報。左の列は作品の中身（スタジオ・制作・原作・ジャンル）、右の列は外への入口
				     （ハッシュタグ・公式リンク・関連リンク）。PC は縦に続け、スマホは左右に並べる -->
				{#if hasWorkInfo || hasEntryInfo || data.streamingLinks.length > 0}
					<!-- スマホではカードをやめ、話数ルーム・関連作品と同じ段の見出しで区切る（PC は左の列のカード） -->
					<h2 class="info-heading">作品情報</h2>
					<div class="prod-info">
						{#if hasWorkInfo}
							<dl class="prod-col">
								{#if displayStudios.length}
									<div class="prod-row prod-row--wrap">
										<dt>スタジオ</dt>
										<dd class="genre-list">
											{#each displayStudios as s}
												<a href="/anime?studio={encodeURIComponent(s)}" class="genre-chip"
													>{s}</a
												>
											{/each}
										</dd>
									</div>
								{/if}
								{#if data.anime.producer?.length}
									<div class="prod-row prod-row--wrap">
										<dt>制作</dt>
										<dd class="genre-list">
											{#each data.anime.producer as p}
												<a href="/anime?producer={encodeURIComponent(p)}" class="genre-chip"
													>{p}</a
												>
											{/each}
										</dd>
									</div>
								{/if}
								{#if data.anime.source}
									<div class="prod-row">
										<dt>原作</dt>
										<dd>
											<a
												href="/anime?source={encodeURIComponent(data.anime.source)}"
												class="genre-chip"
												>{data.anime.source}</a
											>
										</dd>
									</div>
								{/if}
								{#if data.anime.season}
									<div class="prod-row">
										<dt>シーズン</dt>
										<dd>
											<a
												href="/anime?season={encodeURIComponent(data.anime.season)}"
												class="genre-chip"
												>{animeSeasonLabel(data.anime.season)}</a
											>
										</dd>
									</div>
								{/if}
								{#if displayGenres.length}
									<div class="prod-row prod-row--wrap">
										<dt>ジャンル</dt>
										<dd class="genre-list">
											{#each displayGenres as g}
												<a href="/anime?genre={encodeURIComponent(g)}" class="genre-chip"
													>{g}</a
												>
											{/each}
										</dd>
									</div>
								{/if}
							</dl>
						{/if}
						{#if data.streamingLinks.length > 0}
							<dl class="prod-col prod-col--streaming">
								<div class="prod-row">
									<dt>
										配信
										<InfoTip
											label="配信"
											text="配信が終わっていることや、ほかのサービスで見られることもあります。"
										/>
									</dt>
									<dd><StreamingLinks links={data.streamingLinks} /></dd>
								</div>
							</dl>
						{/if}
						{#if hasEntryInfo}
							<dl class="prod-col">
								{#if data.anime.official_hashtag?.length}
									<div class="prod-row prod-row--wrap">
										<dt>ハッシュタグ</dt>
										<dd class="genre-list">
											{#each data.anime.official_hashtag as tag}
												<a href="/hashtag/{tag.replace(/^#/, "")}" class="hashtag-link"
													>#{tag.replace(/^#/, "")}</a
												>
											{/each}
										</dd>
									</div>
								{/if}
								{#if displayOfficialLinks.length}
									<div class="prod-row prod-row--wrap">
										<dt>公式リンク</dt>
										<dd class="links-list">
											{#each displayOfficialLinks as resource (resource.url)}
												<a
													href={resource.url}
													target="_blank"
													rel="noopener noreferrer"
													class="external-link"
													>{resource.name}
													<span class="i-lucide-arrow-up-right" aria-hidden="true"></span></a
												>
											{/each}
										</dd>
									</div>
								{/if}
								{#if displayResources.length}
									<div class="prod-row prod-row--wrap">
										<dt>関連リンク</dt>
										<dd class="links-list">
											{#each displayResources as resource (resource.url)}
												<a
													href={resource.url}
													target="_blank"
													rel="noopener noreferrer"
													class="external-link"
													>{resource.name}
													<span class="i-lucide-arrow-up-right" aria-hidden="true"></span></a
												>
											{/each}
										</dd>
									</div>
								{/if}
							</dl>
						{/if}
					</div>
				{/if}
			</div>
			<!-- スマホでは作品情報の後ろに関連作品を出す（PC では右の列の下。中身は同じスニペット） -->
			{#if data.relations.length > 0}
				<div class="relations-slot relations-slot--mobile">
					{@render relationsSection()}
				</div>
			{/if}
		</aside>

		<!-- Right column: スマホ版はアクション専用リモコン / PC版はmain上部に従来配置 -->
		<div class="remote">
			<!-- スコアと登録者数をカードにせず、大きい数字の下に説明を添えて並べる。
			     0件のものは大きく出さず、薄い1行にする（どちらも0件なら1行にまとめる、#708） -->
			<div class="stats-line">
				{#if !hasScore && !listCount}
					<span class="stats-empty">まだ評価・登録はありません</span>
				{:else if hasScore && data.anime.avg_score != null}
					<span class="stat">
						<span class="stat-value stat-value--score">★ {data.anime.avg_score.toFixed(2)}</span>
						<span class="stat-label">
							<!-- スマホでは大きな数を「1.2万」と縮める（PC はそのまま） -->
							<span
								><span class="count-full">{formatCount(data.anime.score_count ?? 0)}</span
								><span class="count-compact">{formatCompactCount(data.anime.score_count ?? 0)}</span
								>人が評価</span
							>
						</span>
					</span>
				{:else}
					<span class="stats-empty">まだ評価はありません</span>
				{/if}
				{#if listCount}
					<button
						type="button"
						class="stat stat--link"
						onclick={() => (showUserListModal = true)}
						aria-haspopup="dialog"
					>
						<!-- スマホでは大きな数を「1.2万」と縮める（PC はそのまま） -->
						<span class="stat-value">
							<span class="count-full">{formatCount(listCount)}</span>
							<span class="count-compact">{formatCompactCount(listCount)}</span>
						</span>
						<span class="stat-label"
							>人が登録<span class="i-lucide-chevron-right" aria-hidden="true"></span></span
						>
					</button>
				{:else if hasScore}
					<span class="stats-empty">まだ登録はありません</span>
				{/if}
			</div>
			<!-- アクションバー -->

			{#if data.user}
				<div class="action-bar">
					<!-- マイリストはいちばん大事なので、先頭のいちばん目立つ青いボタンにする。
					     左（文字）で状態だけを選び（その場で保存）、右（アイコン）でスコア・進捗まで入れる大きいモーダルを開く -->
					<div class="mylist-split" class:registered={!!userEntry}>
						<button
							type="button"
							class="mylist-split-main"
							bind:this={myListStatusAnchor}
							onclick={() => (myListStatusOpen = !myListStatusOpen)}
							aria-haspopup="dialog"
							aria-expanded={myListStatusOpen}
							aria-label={myListLabel}
							title={myListLabel}
						>
							<span class="mylist-split-label" aria-hidden="true">
								{#if userEntry}
									{ANIME_STATUS_LABELS[userEntry.status as AnimeStatus]}
								{:else}
									<!-- スマホの細い列では「マイリストに追加」が入らないので短くする -->
									<span class="mylist-label-long">マイリストに追加</span>
									<span class="mylist-label-short">リストに追加</span>
								{/if}
							</span>
							<span class="i-lucide-chevron-down mylist-split-caret" aria-hidden="true"></span>
						</button>
						<button
							type="button"
							class="mylist-split-detail"
							class:active={myListModalOpen}
							onclick={() => (myListModalOpen = true)}
							aria-haspopup="dialog"
							aria-label={userEntry ? "スコア・進捗を編集" : "スコア・進捗も入れて登録"}
							title={userEntry ? "スコア・進捗を編集" : "スコア・進捗も入れて登録"}
						>
							<!-- 未登録は list-plus、登録済みは list-check（アニメ一覧のカードと同じ） -->
							{#if userEntry}
								<span class="i-lucide-list-check mylist-split-icon" aria-hidden="true"></span>
							{:else}
								<span class="i-lucide-list-plus mylist-split-icon" aria-hidden="true"></span>
							{/if}
						</button>
					</div>
					<!-- コレクション（マイリストと同じく手元に集める）→ 引用（自分で語る）→ 推薦（人に勧める）の順 -->
					<button
						type="button"
						class="action-bar-btn"
						class:active={collectionModalOpen}
						onclick={() => (collectionModalOpen = true)}
						aria-haspopup="dialog"
						aria-expanded={collectionModalOpen}
					>
						<span class="i-lucide-folder-plus action-bar-icon" aria-hidden="true"></span>
						<span>コレクション</span>
					</button>
					<a href="/?quote_anime={data.anime.id}#compose" class="action-bar-btn">
						<svg
							width="18"
							height="18"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M12 20h9" />
							<path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
						</svg>
						<!-- 作品を引用した投稿欄を開く（「投稿」だとレビューを書くように見える） -->
						<span>引用する</span>
					</a>
					<button
						type="button"
						class="action-bar-btn"
						class:active={recommendModalOpen}
						onclick={openRecommendModal}
						aria-haspopup="dialog"
						aria-expanded={recommendModalOpen}
					>
						<svg
							width="18"
							height="18"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<line x1="22" y1="2" x2="11" y2="13" />
							<polygon points="22 2 15 22 11 13 2 9 22 2" />
						</svg>
						<span aria-live="polite">{recommendSent ? "送信しました" : "推薦する"}</span>
					</button>
				</div>
			{/if}
			{#if data.isAdmin}
				<button
					type="button"
					class="remote-admin-btn"
					aria-expanded={adminEditOpen}
					onclick={async () => {
						adminEditOpen = !adminEditOpen;
						if (adminEditOpen) {
							await tick();
							document
								.getElementById("admin-edit-section")
								?.scrollIntoView({ behavior: "smooth", block: "start" });
						}
					}}
				>
					{adminEditOpen ? "作品情報フォームを閉じる" : "作品情報を編集"}
				</button>
			{/if}
		</div>

		<!-- Main: synopsis, panels, relations, room log -->
		<div class="main-content">
			<!-- Synopsis -->
			{#if data.anime.synopsis}
				<section class="synopsis">
					<h2>あらすじ</h2>
					<p>{data.anime.synopsis}</p>
				</section>
			{/if}

			{#if data.isAdmin}
				<section
					id="admin-edit-section"
					class="admin-edit-section"
					class:admin-edit-section--open={adminEditOpen}
				>
					<button
						type="button"
						class="admin-edit-toggle"
						aria-expanded={adminEditOpen}
						onclick={() => {
							adminEditOpen = !adminEditOpen;
						}}
					>
						{adminEditOpen ? "作品情報フォームを閉じる" : "作品情報を編集"}
					</button>
					{#if adminEditOpen}
						<div class="admin-tab-list" role="tablist" aria-label="作品管理" {@attach tabListKeys}>
							<button
								type="button"
								class="admin-tab"
								class:admin-tab--active={activeAdminTab === "basic"}
								role="tab"
								aria-selected={activeAdminTab === "basic"}
								tabindex={activeAdminTab === "basic" ? 0 : -1}
								onclick={() => {
									activeAdminTab = "basic";
								}}
							>
								<span class="i-lucide-file-pen-line" aria-hidden="true"></span>
								基本情報を編集
							</button>
							<button
								type="button"
								class="admin-tab"
								class:admin-tab--active={activeAdminTab === "overrides"}
								role="tab"
								aria-selected={activeAdminTab === "overrides"}
								tabindex={activeAdminTab === "overrides" ? 0 : -1}
								onclick={() => {
									activeAdminTab = "overrides";
								}}
							>
								<span class="i-lucide-calendar-cog" aria-hidden="true"></span>
								イレギュラー放送設定
							</button>
							<button
								type="button"
								class="admin-tab"
								class:admin-tab--active={activeAdminTab === "rooms"}
								role="tab"
								aria-selected={activeAdminTab === "rooms"}
								tabindex={activeAdminTab === "rooms" ? 0 : -1}
								onclick={() => {
									activeAdminTab = "rooms";
								}}
							>
								<span class="i-lucide-messages-square" aria-hidden="true"></span>
								話数ルーム
							</button>
						</div>

						{#if activeAdminTab === "basic"}
							<div class="admin-edit-form">
								<AnimeRegisterForm {form} mode="edit" anime={data.anime} action="?/updateAnime" />
							</div>
						{:else if activeAdminTab === "rooms"}
							<section class="broadcast-override-section">
								<div>
									<h2 class="broadcast-override-heading">話数ルーム</h2>
									<p class="broadcast-override-hint">
										特番ルームの設置、話のルームを開く時刻の設定（週1配信の ONA
										など）、再放送・イベントの放送枠の追加、二重にできたルームの統合ができます。
									</p>
								</div>
								{#if form && "roomMessage" in form && form.roomMessage}
									<p class="episode-room-admin-message" role="status">{form.roomMessage}</p>
								{/if}

								<div class="broadcast-override-table-wrap">
									<table class="broadcast-override-table">
										<thead>
											<tr>
												<th>ルーム</th>
												<th>開く時刻</th>
												<th>状態</th>
											</tr>
										</thead>
										<tbody>
											{#if data.adminEpisodeRooms.length > 0}
												{#each data.adminEpisodeRooms as room (room.id)}
													<tr>
														<td>
															{room.kind === "special"
																? `特番：${room.label ?? room.special_key}（${room.special_key}）`
																: `第${room.episode_number}話`}
														</td>
														<td>
															{room.opens_at ? formatAiringTime(room.opens_at) : "未定"}
															{#if room.opens_at_locked}
																<span class="broadcast-override-tag">固定</span>
															{/if}
														</td>
														<td>
															{#if room.merged_into}
																統合済み
															{:else if room.opens_at &&
																Date.parse(room.opens_at) <= Date.now()}
																投稿できる
															{:else}
																未放送
															{/if}
														</td>
													</tr>
												{/each}
											{:else}
												<tr>
													<td colspan="3">まだ話数ルームはありません</td>
												</tr>
											{/if}
										</tbody>
									</table>
								</div>

								<form
									method="POST"
									action="?/addSpecialRoom"
									use:enhance
									class="broadcast-override-form"
								>
									<h3 class="episode-room-admin-heading">特番ルームを設置</h3>
									<div class="broadcast-override-field">
										<label for="special-room-key">URL の名前（英小文字・数字・ハイフン）</label>
										<input
											id="special-room-key"
											name="special_key"
											required
											pattern={"[a-z0-9][a-z0-9-]{0,39}"}
											placeholder="recap-1"
										>
									</div>
									<div class="broadcast-override-field">
										<label for="special-room-label">表示名</label>
										<input
											id="special-room-label"
											name="label"
											required
											maxlength="60"
											placeholder="総集編"
										>
									</div>
									<div class="broadcast-override-field">
										<label for="special-room-opens">開く時刻（日本時間・空なら未定）</label>
										<input id="special-room-opens" type="datetime-local" name="opens_at">
									</div>
									<button type="submit" class="btn btn-primary btn-sm">設置する</button>
								</form>

								<form
									method="POST"
									action="?/setEpisodeRoomOpensAt"
									use:enhance
									class="broadcast-override-form"
								>
									<h3 class="episode-room-admin-heading">話のルームを開く時刻を設定</h3>
									<div class="broadcast-override-field">
										<label for="room-opens-episode">話数</label>
										<input
											id="room-opens-episode"
											type="number"
											name="episode_number"
											min="1"
											max="9999"
											required
										>
									</div>
									<div class="broadcast-override-field">
										<label for="room-opens-at">開く時刻（日本時間・空にすると固定を外す）</label>
										<input id="room-opens-at" type="datetime-local" name="opens_at">
									</div>
									<button type="submit" class="btn btn-primary btn-sm">設定する</button>
								</form>

								<form
									method="POST"
									action="?/addEpisodeAiring"
									use:enhance
									class="broadcast-override-form"
								>
									<h3 class="episode-room-admin-heading">再放送・イベントの放送枠を追加</h3>
									<div class="broadcast-override-field">
										<label for="airing-episode">話数</label>
										<input
											id="airing-episode"
											type="number"
											name="episode_number"
											min="1"
											max="9999"
											required
										>
									</div>
									<div class="broadcast-override-field">
										<label for="airing-kind">種類</label>
										<select id="airing-kind" name="airing_kind">
											<option value="rerun">再放送</option>
											<option value="event">イベント（上映会など）</option>
										</select>
									</div>
									<div class="broadcast-override-field">
										<label for="airing-at">放送開始（日本時間）</label>
										<input id="airing-at" type="datetime-local" name="scheduled_at" required>
									</div>
									<div class="broadcast-override-field">
										<label for="airing-duration">放送時間（分）</label>
										<input
											id="airing-duration"
											type="number"
											name="duration_minutes"
											min="1"
											max="1440"
											value="30"
										>
									</div>
									<div class="broadcast-override-field">
										<label for="airing-channel">放送局・配信先（任意）</label>
										<input id="airing-channel" name="channel_name" maxlength="60">
									</div>
									<button type="submit" class="btn btn-primary btn-sm">追加する</button>
								</form>

								<form
									method="POST"
									action="?/mergeEpisodeRooms"
									use:enhance
									class="broadcast-override-form"
								>
									<h3 class="episode-room-admin-heading">ルームを統合</h3>
									<p class="broadcast-override-hint">
										話数のずれで同じ話のルームが二重にできたときに使います。統合元の投稿は統合先へ移り、統合元の
										URL
										は統合先へ転送されます。放送枠のあるルームは、先に放送枠の話数を直してください。
									</p>
									<div class="broadcast-override-field">
										<label for="merge-from">統合元の話数</label>
										<input
											id="merge-from"
											type="number"
											name="from_episode"
											min="1"
											max="9999"
											required
										>
									</div>
									<div class="broadcast-override-field">
										<label for="merge-to">統合先の話数</label>
										<input
											id="merge-to"
											type="number"
											name="to_episode"
											min="1"
											max="9999"
											required
										>
									</div>
									<button type="submit" class="btn btn-sm">統合する</button>
								</form>
							</section>
						{:else}
							<section class="broadcast-override-section">
								<div>
									<h2 class="broadcast-override-heading">イレギュラー放送設定</h2>
									<p class="broadcast-override-hint">
										特定の話だけ放送時刻・放送時間を変更したい場合（拡大放送・特番など）に登録します。
									</p>
								</div>

								<div class="broadcast-override-table-wrap">
									<table class="broadcast-override-table">
										<thead>
											<tr>
												<th>日付</th>
												<th>タイプ / 表示ラベル</th>
												<th>対象話数</th>
												<th>メモ</th>
												<th><span class="sr-only">操作</span></th>
											</tr>
										</thead>
										<tbody>
											{#if data.broadcastOverrides.length > 0}
												{#each data.broadcastOverrides as override (override.id)}
													<tr>
														<td class="broadcast-override-date">{override.room_date}</td>
														<td>
															<div class="broadcast-override-table-tags">
																<span
																	class="broadcast-override-tag broadcast-override-tag--kind"
																	>{formatBroadcastOverrideKindLabel(override)}</span
																>
																{#if override.announcement_label}
																	<span class="broadcast-override-tag"
																		>{override.announcement_label}</span
																	>
																{/if}
																{#if override.broadcast_time}
																	<span class="broadcast-override-tag"
																		>{override.broadcast_time}〜</span
																	>
																{/if}
																{#if override.duration_minutes != null}
																	<span class="broadcast-override-tag"
																		>{override.duration_minutes}分</span
																	>
																{/if}
															</div>
														</td>
														<td>
															<div class="broadcast-override-table-tags">
																{#if formatBroadcastOverrideEpisodeSummary(override)}
																	<span class="broadcast-override-tag"
																		>{formatBroadcastOverrideEpisodeSummary(
																			override,
																		)}</span
																	>
																{/if}
																{#if override.episode_count_increment != null}
																	<span class="broadcast-override-tag"
																		>+{override.episode_count_increment}</span
																	>
																{/if}
															</div>
														</td>
														<td>
															{#if override.note}
																<span class="broadcast-override-note"
																	>{override.note}</span
																>
															{:else}
																<span class="broadcast-override-empty">—</span>
															{/if}
														</td>
														<td class="broadcast-override-action-cell">
															<form
																method="POST"
																action="?/deleteBroadcastOverride"
																use:enhance
															>
																<input
																	type="hidden"
																	name="override_id"
																	value={override.id}
																>
																<button type="submit" class="broadcast-override-delete">
																	削除
																</button>
															</form>
														</td>
													</tr>
												{/each}
											{:else}
												<tr>
													<td colspan="5" class="broadcast-override-empty-row">
														登録済みのイレギュラー設定はありません
													</td>
												</tr>
											{/if}
										</tbody>
									</table>
								</div>

								{#if !overrideFormOpen}
									<button
										type="button"
										class="broadcast-override-add-toggle"
										onclick={() => {
											overrideFormOpen = true;
										}}
									>
										＋ イレギュラー設定を追加
									</button>
								{:else}
									<div class="broadcast-override-accordion">
										<form
											method="POST"
											action="?/addBroadcastOverride"
											use:enhance={() => {
												return async ({ update }) => {
													await update();
													overrideFormOpen = false;
												};
											}}
											class="broadcast-override-form"
										>
											<div class="broadcast-override-field">
												<label for="override-room-date">日付</label>
												<input id="override-room-date" type="date" name="room_date" required>
											</div>
											<div
												class="broadcast-override-kind-picker"
												role="radiogroup"
												aria-label="シチュエーション"
											>
												{#each overrideKindOptions as option}
													<label
														class="broadcast-override-kind-option"
														class:broadcast-override-kind-option--active={selectedOverrideKind ===
															option.kind}
													>
														<input
															type="radio"
															name="override_kind"
															value={option.kind}
															checked={selectedOverrideKind === option.kind}
															onchange={() => selectOverrideKind(option.kind)}
														>
														<span>{option.label}</span>
														<small>{option.description}</small>
													</label>
												{/each}
											</div>

											{#if selectedOverrideKind === "cancelled"}
												<div class="broadcast-override-field">
													<label for="override-announcement-label">休止時の表示文</label>
													<input
														id="override-announcement-label"
														type="text"
														name="announcement_label"
														placeholder="今週は放送休止"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-note">管理用メモ（任意）</label>
													<input
														id="override-note"
														type="text"
														name="note"
														placeholder="公式X確認済み"
													>
												</div>
											{:else if selectedOverrideKind === "recap"}
												<div class="broadcast-override-field">
													<label for="override-episode-label"
														>話数の代わりに表示するラベル</label
													>
													<input
														id="override-episode-label"
														type="text"
														name="episode_label"
														value="総集編"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-episode-count-increment"
														>話数カウント進行</label
													>
													<input
														id="override-episode-count-increment"
														type="number"
														name="episode_count_increment"
														min="0"
														max="99"
														value="0"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-note">管理用メモ（任意）</label>
													<input
														id="override-note"
														type="text"
														name="note"
														placeholder="総集編で通常話数は進めない"
													>
												</div>
											{:else if selectedOverrideKind === "time_change"}
												<div class="broadcast-override-field">
													<label for="override-broadcast-time">変更後の放送時刻</label>
													<input
														id="override-broadcast-time"
														type="text"
														name="broadcast_time"
														placeholder="23:30"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-duration">放送時間・分（任意）</label>
													<input
														id="override-duration"
														type="number"
														name="duration_minutes"
														min="1"
														max="1440"
														placeholder="60"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-note">管理用メモ（任意）</label>
													<input
														id="override-note"
														type="text"
														name="note"
														placeholder="特番編成で15分押し"
													>
												</div>
											{:else if selectedOverrideKind === "marathon"}
												<div class="broadcast-override-field">
													<label for="override-episode-start">対象話数（開始）</label>
													<input
														id="override-episode-start"
														type="number"
														name="episode_start"
														min="1"
														placeholder="1"
														required
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-episode-end">対象話数（終了）</label>
													<input
														id="override-episode-end"
														type="number"
														name="episode_end"
														min="1"
														placeholder="3"
														required
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-broadcast-time">放送時刻（任意）</label>
													<input
														id="override-broadcast-time"
														type="text"
														name="broadcast_time"
														placeholder="23:30"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-duration">放送時間・分（任意）</label>
													<input
														id="override-duration"
														type="number"
														name="duration_minutes"
														min="1"
														max="1440"
														placeholder="90"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-note">管理用メモ（任意）</label>
													<input
														id="override-note"
														type="text"
														name="note"
														placeholder="第1話〜第3話"
													>
												</div>
											{:else}
												<label class="broadcast-override-checkbox">
													<input type="checkbox" name="is_cancelled">
													<span>放送休止として告知する</span>
												</label>
												<div class="broadcast-override-field">
													<label for="override-announcement-label"
														>休止時の表示文（任意）</label
													>
													<input
														id="override-announcement-label"
														type="text"
														name="announcement_label"
														placeholder="今週は放送休止"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-broadcast-time"
														>放送時刻（任意・未指定で通常値）</label
													>
													<input
														id="override-broadcast-time"
														type="text"
														name="broadcast_time"
														placeholder="23:30"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-duration">放送時間・分（任意）</label>
													<input
														id="override-duration"
														type="number"
														name="duration_minutes"
														min="1"
														max="1440"
														placeholder="60"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-episode-start">対象話数（開始・任意）</label>
													<input
														id="override-episode-start"
														type="number"
														name="episode_start"
														min="1"
														placeholder="1"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-episode-end">対象話数（終了・任意）</label>
													<input
														id="override-episode-end"
														type="number"
														name="episode_end"
														min="1"
														placeholder="2"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-episode-label"
														>話数の代わりに表示するラベル（任意）</label
													>
													<input
														id="override-episode-label"
														type="text"
														name="episode_label"
														placeholder="総集編"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-episode-count-increment"
														>話数カウント進行（任意）</label
													>
													<input
														id="override-episode-count-increment"
														type="number"
														name="episode_count_increment"
														min="0"
														max="99"
														placeholder="0"
													>
												</div>
												<div class="broadcast-override-field">
													<label for="override-note">管理用メモ（任意）</label>
													<input
														id="override-note"
														type="text"
														name="note"
														placeholder="1時間拡大SP"
													>
												</div>
											{/if}

											{#if selectedOverrideKind !== "custom"}
												<div class="broadcast-override-advanced-toggle">
													<button
														type="button"
														class="broadcast-override-secondary"
														onclick={() => (overrideAdvancedOpen = !overrideAdvancedOpen)}
														aria-expanded={overrideAdvancedOpen}
													>
														詳細設定
													</button>
												</div>
											{/if}

											{#if overrideAdvancedOpen}
												<div class="broadcast-override-advanced-fields">
													<div class="broadcast-override-field">
														<label for="override-pre-open"
															>投稿開始の前倒し・分（任意）</label
														>
														<input
															id="override-pre-open"
															type="number"
															name="pre_open_minutes"
															min="0"
															max="1440"
														>
													</div>
													<div class="broadcast-override-field">
														<label for="override-post-close"
															>投稿終了の延長・分（任意）</label
														>
														<input
															id="override-post-close"
															type="number"
															name="post_close_minutes"
															min="0"
															max="1440"
														>
													</div>
												</div>
											{/if}
											<div class="broadcast-override-form-actions">
												<button type="submit" class="broadcast-override-submit">登録</button>
												<button
													type="button"
													class="broadcast-override-cancel"
													onclick={() => {
														overrideFormOpen = false;
													}}
												>
													キャンセル
												</button>
											</div>
										</form>
									</div>
								{/if}
							</section>
						{/if}
					{/if}
				</section>
			{/if}

			<section class="room-tabs-section">
				<div class="room-tabs" role="tablist" aria-label="ルーム表示切り替え" {@attach tabListKeys}>
					<button
						type="button"
						role="tab"
						id="room-tab-log"
						class="room-tab"
						class:room-tab--active={activeRoomTab === "log"}
						aria-selected={activeRoomTab === "log"}
						aria-controls="room-tabpanel"
						tabindex={activeRoomTab === "log" ? 0 : -1}
						onclick={() => (activeRoomTab = "log")}
					>
						ルーム
					</button>
					<button
						type="button"
						role="tab"
						id="room-tab-event"
						class="room-tab"
						class:room-tab--active={activeRoomTab === "event"}
						aria-selected={activeRoomTab === "event"}
						aria-controls="room-tabpanel"
						tabindex={activeRoomTab === "event" ? 0 : -1}
						onclick={() => (activeRoomTab = "event")}
					>
						イベント
					</button>
				</div>

				<div
					id="room-tabpanel"
					role="tabpanel"
					aria-labelledby={activeRoomTab === "log" ? "room-tab-log" : "room-tab-event"}
				>
					{#if activeRoomTab === "log"}
						{#if data.anime.room_type === "global"}
							<section class="global-lobby-section">
								<a href="/rooms/anime/{data.anime.id}/lobby" class="global-lobby-link">
									<span class="i-lucide-messages-square" aria-hidden="true"></span>
									<span>
										<strong>この作品の作品ルームに入る</strong>
									</span>
								</a>
							</section>
						{:else if data.episodeRooms.length > 0}
							<section class="room-log-section">
								<h2 class="room-log-heading">
									{data.episodeRooms.some((entry) => entry.kind === "episode")
										? "話数ルーム"
										: "特番ルーム"}
								</h2>
								<ol class="room-log-list">
									{#if isAnimeAiring && latestEpisodeRoom}
										<li class="room-log-latest-slot">
											<a
												href={latestEpisodeRoom.href ?? undefined}
												class="room-log-item room-log-item--latest"
											>
												<!-- 最新話は灰色の枠の横長のボタンにし、「最新話 第4話 10月24日」を1行で出す。放送中は「LIVE」も並べる -->
												<span class="room-log-latest-label">最新話</span>
												<span class="room-log-ep">{latestEpisodeRoom.label}</span>
												{#if liveEpisodeRoomKeys.has(latestEpisodeRoom.key)}
													<span class="room-log-live-badge">LIVE</span>
												{/if}
												<span class="room-log-date"
													>{formatRoomDate(latestEpisodeRoom.firstAiredOn)}</span
												>
												<span
													class="i-lucide-arrow-right room-log-latest-arrow"
													aria-hidden="true"
												></span>
											</a>
										</li>
									{/if}
									{#each data.episodeRooms as entry (entry.key)}
										{@const entryState = episodeRoomEntryState(entry, episodeRoomNow)}
										{@const isLatestTile = isAnimeAiring && latestEpisodeRoom?.key === entry.key}
										{@const entryDetail = [
											isLatestTile ? "最新話" : null,
											liveEpisodeRoomKeys.has(entry.key)
												? "放送中"
												: entryState !== "open"
													? "未放送"
													: formatRoomDate(entry.firstAiredOn),
										]
											.filter(Boolean)
											.join("・")}
										<!-- 最新話のマスは上の「最新話」のボタンと同じ行き先。抜くと穴があくので残し、印と「最新話」の説明で同じものと分かるようにする（#709） -->
										<li>
											<!-- 各話は数字だけの小さいボタン（未放送は暗くして見分ける）。話数と日付は読み上げとホバーで伝える -->
											<svelte:element
												this={entry.href ? "a" : "span"}
												href={entry.href ?? undefined}
												class="room-log-item"
												class:room-log-item--unaired={entryState !== "open"}
												class:room-log-item--current={isLatestTile}
												title={entryDetail ? `${entry.label}（${entryDetail}）` : entry.label}
											>
												<span class="room-log-ep-compact" aria-hidden="true"
													>{episodeRoomChips.get(entry.key)}</span
												>
												<span class="sr-only"
													>{entryDetail
														? `${entry.label}（${entryDetail}）`
														: entry.label}</span
												>
												{#if liveEpisodeRoomKeys.has(entry.key)}
													<span class="room-log-live-dot" aria-hidden="true"></span>
												{/if}
											</svelte:element>
										</li>
									{/each}
								</ol>
							</section>
						{:else if data.episodeRoomsFailed}
							<p class="room-tab-empty" role="alert">
								話数ルームを読み込めませんでした。ページを読み込み直してください。
							</p>
						{:else}
							<p class="room-tab-empty">このアニメにはルームがありません。</p>
						{/if}
					{:else if data.events.length === 0}
						<p class="room-tab-empty">このアニメに紐づくイベントはまだありません。</p>
					{:else}
						<ol class="event-log-list">
							{#each data.events as event (event.id)}
								<li>
									<a
										href="/events/{event.id}"
										class="event-log-item"
										class:event-log-item--cancelled={event.is_cancelled}
									>
										<span class="event-log-title">{event.title}</span>
										<span class="event-log-date">
											{new Date(event.scheduled_at).toLocaleString("ja-JP", {
												timeZone: "Asia/Tokyo",
												year: "numeric",
												month: "numeric",
												day: "numeric",
												hour: "2-digit",
												minute: "2-digit",
											})}
										</span>
										{#if event.is_cancelled}
											<span class="event-log-cancelled-badge">キャンセル済み</span>
										{/if}
									</a>
								</li>
							{/each}
						</ol>
					{/if}
				</div>
			</section>

			{#if data.relations.length > 0}
				<div class="relations-slot relations-slot--desktop">
					{@render relationsSection()}
				</div>
			{/if}
		</div>
	</div>
</div>

{#if showUserListModal}
	<Modal onclose={() => (showUserListModal = false)} labelledby="user-list-modal-title">
		<div class="user-list-modal">
			<div class="user-list-modal-header">
				<ModalHeader
					id="user-list-modal-title"
					title="リスト登録中のユーザー"
					onclose={() => (showUserListModal = false)}
					inset
				>
					{data.listedUsers.length}人
				</ModalHeader>
			</div>

			<div class="listed-users-list">
				{#each data.listedUsers as u (u.user_id)}
					<UserRow
						user={{
							id: u.user_id,
							username: u.username,
							display_name: u.display_name,
							avatar_url: u.avatar_url,
							bio: u.bio,
						}}
						followState={u.follow_state}
					>
						{#snippet meta()}
							<span>{ANIME_STATUS_LABELS[u.status] ?? u.status}</span>
							{#if u.score != null && u.score > 0}
								<span class="listed-user-score">★ {u.score}</span>
							{/if}
						{/snippet}
					</UserRow>
				{/each}
			</div>
		</div>
	</Modal>
{/if}

{#if myListStatusOpen && myListStatusAnchor && data.user}
	<MyListStatusPopover
		anchor={myListStatusAnchor}
		animeId={data.anime.id}
		animeTitle={data.anime.title}
		entry={userEntry}
		removeAction="?/removeWatchlist"
		onsaved={handleMyListSaved}
		onclose={() => {
			myListStatusOpen = false;
		}}
	/>
{/if}

{#if collectionModalOpen && data.user}
	{#key data.anime.id}
		<AddToCollectionModal
			animeId={Number(data.anime.id)}
			animeTitle={data.anime.title}
			onclose={() => {
				collectionModalOpen = false;
			}}
		/>
	{/key}
{/if}

{#if recommendModalOpen}
	<Modal
		onclose={() => (recommendModalOpen = false)}
		dismissible={!recommendSubmitting}
		labelledby="recommend-modal-title"
	>
		<div class="user-list-modal recommend-modal">
			<div class="user-list-modal-header">
				<ModalHeader
					id="recommend-modal-title"
					title="この作品を推薦する"
					onclose={() => (recommendModalOpen = false)}
					closeDisabled={recommendSubmitting}
					inset
				/>
			</div>

			{#if recommendFormSuccess || recommendFeedback}
				<p class="form-success">{recommendFeedback || "推薦を送信しました"}</p>
			{/if}
			{#if recommendFormMessage || recommendError}
				<p class="form-error">{recommendError || recommendFormMessage}</p>
			{/if}

			<form method="POST" action="?/recommendAnime" use:enhance={handleRecommendSubmit} class="recommend-form">
				<input type="hidden" name="anime_id" value={data.anime.id}>
				{#each selectedRecipients as user (user.id)}
					<input type="hidden" name="recipient_id" value={user.id}>
				{/each}

				<div class="recommend-recipient-field">
					<label class="form-label" for="recommend-recipient-input">
						相手（{MAX_RECOMMEND_RECIPIENTS}人まで）
					</label>

					{#if selectedRecipients.length > 0}
						<ul class="selected-recipients" aria-label="選んだ相手">
							{#each selectedRecipients as user (user.id)}
								<li class="selected-recipient">
									{#if user.avatar_url}
										<img src={user.avatar_url} alt="">
									{:else}
										<span class="recommend-user-avatar-fallback" aria-hidden="true">
											{(user.display_name ?? user.username).charAt(0).toUpperCase()}
										</span>
									{/if}
									<span class="selected-recipient-name">{user.display_name ?? user.username}</span>
									<button
										type="button"
										onclick={() => removeRecipient(user.id)}
										disabled={recommendSubmitting}
										aria-label="{user.display_name ?? user.username} を外す"
									>
										<span class="i-lucide-x" aria-hidden="true"></span>
									</button>
								</li>
							{/each}
						</ul>
					{/if}

					<div class="recommend-recipient-search">
						<input
							id="recommend-recipient-input"
							type="search"
							class="form-input recommend-user-input"
							placeholder={selectedRecipients.length > 0 ? "相手を追加" : "@username"}
							bind:this={recipientInput}
							bind:value={recipientQuery}
							oninput={handleRecipientInput}
							readonly={recommendSubmitting}
							autocomplete="off"
						>

						{#if recipientLimitReached && recipientQuery.trim()}
							<p class="recommend-search-hint">一度に送れるのは{MAX_RECOMMEND_RECIPIENTS}人までです</p>
						{:else if recipientCandidates.length > 0}
							<div class="recommend-user-results">
								{#each recipientCandidates as user (user.id)}
									<button
										type="button"
										class="recommend-user-result"
										onclick={() => selectRecipient(user)}
										disabled={recommendSubmitting || recommendedRecipientIds.has(user.id)}
									>
										{#if user.avatar_url}
											<img src={user.avatar_url} alt="">
										{:else}
											<span class="recommend-user-avatar-fallback" aria-hidden="true">
												{(user.display_name ?? user.username).charAt(0).toUpperCase()}
											</span>
										{/if}
										<span class="recommend-user-result-name">
											<strong>{user.display_name ?? user.username}</strong>
											<small>@{user.username}</small>
										</span>
										{#if recommendedRecipientIds.has(user.id)}
											<span class="recommend-user-result-note">推薦済み</span>
										{/if}
									</button>
								{/each}
							</div>
						{:else if recipientSearching}
							<p class="recommend-search-hint">検索中…</p>
						{/if}
					</div>
				</div>

				<button
					type="submit"
					class="btn-primary recommend-submit"
					disabled={selectedRecipients.length === 0 || recommendSubmitting}
				>
					{#if recommendSubmitting}
						送信中…
					{:else if selectedRecipients.length > 1}
						{selectedRecipients.length}人に推薦する
					{:else}
						推薦する
					{/if}
				</button>
			</form>
		</div>
	</Modal>
{/if}

<MyListModal
	open={myListModalOpen}
	animeId={data.anime.id}
	animeTitle={data.anime.title}
	episodeCount={data.anime.episode_count}
	entry={userEntry}
	removeAction="?/removeWatchlist"
	onsaved={handleMyListSaved}
	onclose={() => {
		myListModalOpen = false;
	}}
/>
<style>
.detail-page {
	width: 100%;
	box-sizing: border-box;
	padding-top: calc(var(--nav-height) + 24px);
	padding-bottom: 48px;
	padding-left: 24px;
	padding-right: 24px;
	max-width: 1100px;
	margin: 0 auto;
}

:global(.anime-detail-back) {
	display: inline-block;
	margin-bottom: 20px;
	color: var(--color-text-muted);
	text-decoration: none;
	font-size: var(--text-base);
}
:global(.anime-detail-back:hover) {
	color: var(--text);
}

@media (max-width: 960px) {
	.detail-page {
		padding-bottom: calc(80px + env(safe-area-inset-bottom));
	}
}

/* Two-column layout */
.anime-layout {
	display: grid;
	width: 100%;
	box-sizing: border-box;
	grid-template-columns: 220px minmax(0, 1fr);
	grid-template-rows: auto auto 1fr;
	grid-template-areas:
		"left title"
		"left remote"
		"left main";
	column-gap: 32px;
	row-gap: 24px;
	align-items: flex-start;
}

/* ── Left panel ── */
.left-panel {
	grid-area: left;
	display: flex;
	flex-direction: column;
	gap: 16px;
}

.cover-col {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.left-panel-info {
	display: flex;
	flex-direction: column;
	gap: 16px;
}

.anime-cover {
	width: 100%;
	/* カバーの規格（400×566）。縦横比の違う画像でも枠の下に余白が出ないよう、画像は枠いっぱいに合わせる */
	aspect-ratio: 400 / 566;
	border-radius: var(--radius-sm);
	overflow: hidden;
	background: var(--color-surface);
	border: 1px solid var(--color-border);
	position: relative;
}
.anime-cover img {
	width: 100%;
	height: 100%;
	object-fit: cover;
	display: block;
	-webkit-backface-visibility: hidden;
	backface-visibility: hidden;
	image-rendering: auto;
}
.anime-cover-placeholder {
	width: 100%;
	height: 100%;
	display: flex;
	align-items: center;
	justify-content: center;
	color: var(--color-text-muted);
	background: var(--color-surface-hover);
}

.cover-upload-btn {
	position: absolute;
	bottom: 8px;
	right: 8px;
	width: 32px;
	height: 32px;
	padding: 0;
	border: 0;
	border-radius: 50%;
	corner-shape: round;
	background: rgba(0, 0, 0, 0.65);
	color: #fff;
	display: flex;
	align-items: center;
	justify-content: center;
	cursor: pointer;
	opacity: 0;
	transition: opacity 0.15s;
}
.cover-upload-file {
	display: none;
}
.cover-upload-btn.uploading {
	opacity: 1;
	cursor: wait;
}
.anime-cover:hover .cover-upload-btn {
	opacity: 1;
}
.cover-error {
	font-size: var(--text-xs);
	color: var(--danger, #ef4444);
	margin: 0;
}

.cover-hidden-note {
	font-size: var(--text-xs);
	color: var(--color-text-muted);
	margin: 0;
}

/* Production info */
.prod-info {
	display: flex;
	flex-direction: column;
	gap: 10px;
	margin: 0;
	padding: 14px;
	background: var(--color-surface);
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
}
/* 「作品情報」の見出しはスマホだけ（PC は左の列のカードで分かる） */
.info-heading {
	display: none;
}
/* 作品情報の左右の列（PC では縦に続く） */
.prod-col {
	display: flex;
	flex-direction: column;
	gap: 10px;
	min-width: 0;
	margin: 0;
}
.prod-row {
	display: flex;
	flex-direction: column;
	gap: 2px;
	font-size: var(--text-sm);
}
.prod-row dt {
	color: var(--color-text-muted);
	font-weight: 600;
	font-size: var(--text-xs);
	text-transform: uppercase;
	letter-spacing: 0.04em;
}
.prod-row dd {
	margin: 0;
	color: var(--text);
	line-height: 1.4;
}
.prod-col--streaming dt {
	display: flex;
	align-items: center;
	gap: 2px;
}
.genre-list {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
}
/* 押すとその値で絞った一覧へ移るタグ。ボタン（角丸）と見分けられるようピルにする（ux-guidelines「ボタンとタグの形」） */
.genre-chip {
	font-size: var(--text-xs);
	padding: 2px 7px;
	border-radius: 999px;
	corner-shape: round;
	background: var(--color-surface-hover);
	color: var(--color-text-muted);
	border: 1px solid var(--color-border);
	text-decoration: none;
	transition:
		border-color 0.15s,
		color 0.15s;
}
/* タグが十数個並ぶので、ホバーで青く塗らない（青は主な操作だけ） */
.genre-chip:hover,
.genre-chip:focus-visible {
	border-color: var(--color-border-hover);
	color: var(--color-text);
}
/* 公式サイト・X・関連リンクは外部サイトなので、チップではなく下線の文字リンクにし、矢印で外へ出ることを示す */
.external-link {
	display: inline-flex;
	align-items: center;
	gap: 2px;
	color: var(--color-text-muted);
	font-size: var(--text-sm);
	text-decoration: underline;
	text-decoration-color: color-mix(in srgb, currentColor 40%, transparent);
	text-underline-offset: 3px;
	white-space: nowrap;
}
.external-link:hover {
	color: var(--accent);
	text-decoration-color: currentColor;
}
.external-link [class^="i-lucide"] {
	width: 12px;
	height: 12px;
}
.links-list {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
}

.copyright {
	font-size: var(--text-2xs);
	color: var(--color-text-muted);
}
.copyright-notice {
	font-size: var(--text-2xs);
	color: var(--color-text-muted);
	line-height: 1.4;
	margin: 6px 0 0;
	word-break: break-all;
}
.filter-link {
	color: var(--accent);
	text-decoration: none;
	font-size: inherit;
}
.filter-link:hover {
	text-decoration: underline;
}

/* ── Main content ── */
.main-content {
	grid-area: main;
	display: flex;
	flex-direction: column;
	gap: 24px;
	width: 100%;
	min-width: 0;
}

/* Action remote column (PC: main上部 / スマホ: 右カラム) */
.remote {
	grid-area: remote;
	display: flex;
	flex-direction: column;
	gap: 24px;
	min-width: 0;
}
/* スマホ版のみ表示するリモコン内の管理者編集トグル */
.remote-admin-btn {
	display: none;
}

.title-block {
	grid-area: title;
	display: flex;
	flex-direction: column;
	gap: 10px;
}
/* 題名（と英題）の右に共有のボタン。英題があれば題名と合わせた高さに収まり、ボタンで段が高くならない */
.title-head {
	display: flex;
	align-items: flex-start;
	gap: 12px;
}
.title-head-text {
	display: flex;
	flex: 1;
	flex-direction: column;
	gap: 10px;
	min-width: 0;
}
.anime-title {
	font-size: var(--text-xl);
	font-weight: 700;
	margin: 0;
	line-height: 1.3;
}
.anime-title-en {
	font-size: var(--text-base);
	color: var(--color-text-muted);
	margin: 0;
}

.meta-row {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	align-items: center;
}
/* 押せない情報は「·」で区切った文字。放送状態は先頭の点の色で示す */
.meta-text {
	display: inline-flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0 6px;
	color: var(--color-text-muted);
	font-size: var(--text-sm);
}
.meta-text > span + span::before {
	content: "·";
	margin-right: 6px;
}
.meta-status {
	display: inline-flex;
	align-items: center;
	gap: 6px;
}
.meta-status::before {
	content: "";
	width: 7px;
	height: 7px;
	border-radius: 50%;
	corner-shape: round;
	background: var(--color-text-muted);
}
.meta-status.status-airing::before {
	background: var(--status-watching);
}
.meta-status.status-upcoming::before {
	background: var(--status-plan);
}
/* 登録者数とスコア（カードにしない）。大きい数字の下に小さい説明を置いて左右に並べる */
.stats-line {
	display: flex;
	flex-wrap: wrap;
	align-items: flex-start;
	gap: 8px 28px;
}
.stat {
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	gap: 4px;
	padding: 0;
	border: 0;
	background: transparent;
	color: inherit;
	font: inherit;
	text-align: left;
}
/* 登録者数は押せるかたまり。ホバーで数字も含めた全体をうっすら明るくする（下線は付けない） */
.stat--link {
	margin: -6px -10px;
	padding: 6px 10px;
	border-radius: var(--radius-sm);
	cursor: pointer;
	transition: background 0.12s;
}
.stat--link:hover,
.stat--link:focus-visible {
	background: color-mix(in srgb, var(--color-text) 8%, transparent);
	outline: none;
}
.stat--link:focus-visible {
	box-shadow: 0 0 0 2px var(--accent);
}
.count-compact {
	display: none;
}
.stat-value {
	font-size: var(--text-xl);
	font-weight: 800;
	line-height: 1;
	white-space: nowrap;
}
.stat-value--score {
	color: var(--status-score);
}
/* 0件の評価・登録は大きい数字にせず、説明と同じ薄い小さな文字の1行にする（#708）。
   数のあるほうを先に出すため後ろへ回し、PC では横の数字の説明の段にそろえる */
.stats-empty {
	order: 1;
	align-self: flex-end;
	color: var(--color-text-muted);
	font-size: var(--text-xs);
	line-height: 1.4;
}
.stat-label {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	color: var(--color-text-muted);
	font-size: var(--text-xs);
	white-space: nowrap;
}
.stat-label [class^="i-lucide"] {
	width: 13px;
	height: 13px;
}

/* Synopsis */
.synopsis h2 {
	font-size: var(--text-md);
	font-weight: 600;
	margin: 0 0 8px;
}
.synopsis p {
	font-size: var(--text-base);
	line-height: 1.7;
	color: var(--text-secondary, var(--text));
	margin: 0;
}

.admin-edit-section {
	display: flex;
	flex-direction: column;
	gap: 18px;
	padding: 24px;
	border: 1px solid var(--border);
	border-radius: var(--radius);
	background: var(--card-bg);
}
.admin-edit-toggle {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-height: 40px;
	padding: 9px 16px;
	border-radius: var(--radius-control);
	border: 1px solid var(--border);
	background: var(--card-bg);
	color: var(--text);
	font-size: var(--text-base);
	font-weight: 700;
	cursor: pointer;
	transition:
		background 0.15s,
		border-color 0.15s,
		color 0.15s;
}
.admin-edit-toggle:hover {
	background: var(--hover-bg);
	border-color: var(--accent);
	color: var(--accent);
}
.admin-tab-list {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 8px;
	padding: 4px;
	border: 1px solid var(--border);
	border-radius: var(--radius);
	background: var(--hover-bg);
}
.admin-tab {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 7px;
	min-height: 40px;
	padding: 8px 12px;
	border: 1px solid transparent;
	border-radius: var(--radius-sm);
	background: transparent;
	color: var(--text-muted);
	font-size: var(--text-base);
	font-weight: 700;
	cursor: pointer;
	transition:
		background 0.15s,
		border-color 0.15s,
		color 0.15s;
}
.admin-tab:hover {
	color: var(--text);
	background: var(--card-bg);
}
.admin-tab--active {
	border-color: var(--color-border-hover);
	background: var(--card-bg);
	color: var(--text);
	box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
}
.admin-edit-form {
	min-width: 0;
}

.episode-room-admin-heading {
	font-size: var(--text-base);
	font-weight: 600;
	margin: 0;
}
.episode-room-admin-message {
	margin: 0;
	padding: 8px 12px;
	border-radius: var(--radius-sm);
	background: color-mix(in srgb, var(--color-primary) 10%, transparent);
	font-size: var(--text-sm);
}
.broadcast-override-section {
	display: flex;
	flex-direction: column;
	gap: 16px;
}
.broadcast-override-heading {
	font-size: var(--text-md);
	font-weight: 600;
	margin: 0;
}
.broadcast-override-hint {
	font-size: var(--text-sm);
	color: var(--text-muted);
	margin: 0;
}
.broadcast-override-table-wrap {
	overflow-x: auto;
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: #111113;
}
.broadcast-override-table {
	width: 100%;
	border-collapse: collapse;
	min-width: 680px;
	font-size: var(--text-sm);
}
.broadcast-override-table th,
.broadcast-override-table td {
	padding: 10px 12px;
	border-bottom: 1px solid var(--border);
	text-align: left;
	vertical-align: middle;
}
.broadcast-override-table th {
	color: var(--text-muted);
	font-size: var(--text-xs);
	font-weight: 700;
	letter-spacing: 0.04em;
	background: var(--hover-bg);
}
.broadcast-override-table tr:last-child td {
	border-bottom: 0;
}
.broadcast-override-table-tags {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 6px;
}
.broadcast-override-date {
	font-weight: 600;
	color: var(--text);
}
.broadcast-override-tag {
	display: inline-flex;
	align-items: center;
	min-height: 22px;
	padding: 2px 8px;
	border: 1px solid var(--border);
	border-radius: 999px;
	corner-shape: round;
	background: var(--card-bg);
	color: var(--text-muted);
	font-size: var(--text-xs);
}
.broadcast-override-tag--kind {
	border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
	color: var(--accent);
}
.broadcast-override-note {
	color: var(--text-muted);
	font-size: var(--text-sm);
	font-style: italic;
}
.broadcast-override-empty,
.broadcast-override-empty-row {
	color: var(--text-muted);
}
.broadcast-override-empty-row {
	padding: 18px 12px;
	text-align: center;
}
.broadcast-override-action-cell {
	width: 1%;
	white-space: nowrap;
}
.broadcast-override-delete {
	border: 1px solid var(--border);
	background: var(--card-bg);
	color: var(--text);
	border-radius: var(--radius-xs);
	padding: 4px 10px;
	font-size: var(--text-xs);
	cursor: pointer;
}
.broadcast-override-delete:hover {
	border-color: #ef4444;
	color: #ef4444;
}
.broadcast-override-add-toggle {
	align-self: flex-start;
	min-height: 40px;
	padding: 0 16px;
	border: 1px solid var(--border);
	border-radius: var(--radius-control);
	background: var(--card-bg);
	color: var(--text);
	font-size: var(--text-base);
	font-weight: 700;
	cursor: pointer;
	transition:
		background 0.15s,
		border-color 0.15s,
		color 0.15s;
}
.broadcast-override-add-toggle:hover {
	border-color: var(--accent);
	color: var(--accent);
	background: var(--hover-bg);
}
.broadcast-override-accordion {
	animation: override-form-enter 0.18s ease-out;
	padding: 14px;
	border: 1px solid var(--border);
	border-radius: var(--radius);
	background: var(--card-bg);
}
.broadcast-override-form {
	display: grid;
	grid-template-columns: repeat(1, minmax(0, 1fr));
	gap: 12px;
}
.broadcast-override-kind-picker,
.broadcast-override-advanced-toggle,
.broadcast-override-advanced-fields {
	grid-column: 1 / -1;
}
.broadcast-override-kind-picker {
	display: grid;
	grid-template-columns: repeat(1, minmax(0, 1fr));
	gap: 8px;
}
.broadcast-override-kind-option {
	position: relative;
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	gap: 2px;
	min-height: 56px;
	padding: 9px 11px;
	border: 1px solid var(--border);
	border-radius: var(--radius-sm);
	background: var(--card-bg);
	color: var(--text);
	text-align: left;
	cursor: pointer;
}
.broadcast-override-kind-option input {
	position: absolute;
	inset: 0;
	opacity: 0;
	cursor: pointer;
}
.broadcast-override-kind-option:focus-within {
	outline: 2px solid color-mix(in srgb, var(--accent) 70%, transparent);
	outline-offset: 2px;
}
.broadcast-override-kind-option span {
	font-size: var(--text-base);
	font-weight: 700;
}
.broadcast-override-kind-option small {
	font-size: var(--text-xs);
	color: var(--text-muted);
}
.broadcast-override-kind-option--active {
	border-color: var(--accent);
	background: color-mix(in srgb, var(--accent) 14%, var(--card-bg));
}
.broadcast-override-kind-option--active small {
	color: var(--text);
}
.broadcast-override-field {
	display: flex;
	flex-direction: column;
	gap: 4px;
}
.broadcast-override-field label {
	font-size: var(--text-xs);
	color: var(--text-muted);
}
.broadcast-override-field input {
	height: 36px;
	padding: 0 10px;
	border-radius: var(--radius-xs);
	border: 1px solid var(--border);
	background: var(--card-bg);
	color: var(--text);
	font-size: var(--text-md);
}
.broadcast-override-checkbox {
	display: flex;
	align-items: center;
	gap: 8px;
	min-height: 36px;
	font-size: var(--text-sm);
	color: var(--text);
}
.broadcast-override-checkbox input {
	width: 16px;
	height: 16px;
	accent-color: var(--accent);
}
.broadcast-override-advanced-toggle {
	display: flex;
	justify-content: flex-start;
}
.broadcast-override-secondary {
	min-height: 34px;
	padding: 0 12px;
	border: 1px solid var(--border);
	border-radius: var(--radius-control);
	background: transparent;
	color: var(--text-muted);
	font-size: var(--text-sm);
	font-weight: 700;
	cursor: pointer;
}
.broadcast-override-secondary:hover {
	background: var(--hover-bg);
	color: var(--text);
}
.broadcast-override-advanced-fields {
	display: grid;
	grid-template-columns: repeat(1, minmax(0, 1fr));
	gap: 12px;
	padding: 12px;
	border: 1px dashed var(--border);
	border-radius: var(--radius-sm);
	background: var(--hover-bg);
}
.broadcast-override-form-actions {
	grid-column: 1 / -1;
	display: flex;
	align-items: center;
	gap: 10px;
	flex-wrap: wrap;
}
.broadcast-override-submit,
.broadcast-override-cancel {
	height: 40px;
	border-radius: var(--radius-control);
	font-weight: 700;
	font-size: var(--text-base);
	cursor: pointer;
	padding: 0 20px;
}
.broadcast-override-submit {
	border: 1px solid var(--accent);
	background: var(--accent);
	color: var(--color-on-accent);
}
.broadcast-override-submit:hover {
	opacity: 0.9;
}
.broadcast-override-cancel {
	border: 1px solid var(--border);
	background: transparent;
	color: var(--text-muted);
}
.broadcast-override-cancel:hover {
	background: var(--hover-bg);
	color: var(--text);
}

@keyframes override-form-enter {
	from {
		opacity: 0;
		transform: translateY(-6px);
	}
	to {
		opacity: 1;
		transform: translateY(0);
	}
}

@media (min-width: 768px) {
	.broadcast-override-form {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.broadcast-override-kind-picker {
		grid-template-columns: repeat(5, minmax(0, 1fr));
	}
	.broadcast-override-advanced-fields {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
}

@media (max-width: 640px) {
	.admin-edit-section {
		padding: 16px;
		border-radius: var(--radius);
	}

	.admin-tab-list {
		grid-template-columns: 1fr;
	}
}

.global-lobby-section {
	padding-top: 20px;
	border-top: 1px solid var(--border);
}
.global-lobby-link {
	display: flex;
	align-items: center;
	gap: 12px;
	width: 100%;
	box-sizing: border-box;
	padding: 14px 16px;
	border-radius: var(--radius-sm);
	border: 1px solid color-mix(in srgb, #0f766e 36%, var(--border));
	background: color-mix(in srgb, #14b8a6 13%, var(--card-bg));
	color: var(--text);
	text-decoration: none;
}
.global-lobby-link:hover {
	border-color: #0f766e;
	background: color-mix(in srgb, #14b8a6 18%, var(--card-bg));
}
.global-lobby-link > span:first-child {
	flex: 0 0 auto;
	font-size: var(--text-lg);
	color: #0f766e;
}
.global-lobby-link strong {
	display: block;
}
.global-lobby-link strong {
	font-size: var(--text-md);
	line-height: 1.35;
}

/* Related anime */
/* 前作・続編・その他は幅が許す限り横に流し、作品が多いグループだけ折り返す */
.relations-section {
	display: flex;
	flex-wrap: wrap;
	gap: 12px 20px;
}
.relations-section h2 {
	flex-basis: 100%;
	font-size: var(--text-md);
	font-weight: 700;
	margin: 0;
}
.relation-group {
	display: flex;
	flex-direction: column;
	gap: 7px;
	min-width: 0;
}
.relation-group h3 {
	font-size: var(--text-xs);
	color: var(--text-muted);
	margin: 0;
	font-weight: 600;
}
.relation-list {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}
.relation-item {
	flex: 0 0 104px;
}
.relations-slot--mobile {
	display: none;
}
/* Action bar */
/* マイリストを先頭で大きく、残り（コレクション・引用・推薦）は控えめに並べる */
.action-bar {
	display: grid;
	grid-template-columns: minmax(0, 2fr) repeat(3, minmax(0, 1fr));
	gap: 10px;
	width: 100%;
	min-width: 0;
}
.action-bar-btn {
	flex: 1;
	min-width: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 6px;
	padding: 8px;
	background: var(--card-bg);
	border: 1px solid var(--border);
	border-radius: var(--radius-control);
	cursor: pointer;
	color: var(--text-muted);
	text-decoration: none;
	text-align: center;
	font-size: var(--text-xs);
	transition:
		background 0.12s,
		color 0.12s;
}

.action-bar-btn:hover {
	background: var(--hover-bg);
	color: var(--text);
}
.action-bar-btn.active {
	background: var(--accent);
	color: var(--color-on-accent);
}
.action-bar-icon {
	width: 18px;
	height: 18px;
}
.mylist-label-short {
	display: none;
}
/* マイリスト: 左（状態を選ぶ）と右（スコア・進捗の詳細）をくっつけた青いボタン。
   文字は --color-on-accent にする（青の上の白い文字はダークテーマで読みにくい、#500） */
.mylist-split {
	display: flex;
	min-width: 0;
	overflow: hidden;
	/* 登録済みの青枠と大きさをそろえるため、未登録でも同じ色の枠を付けておく */
	border: 1.5px solid var(--color-accent);
	border-radius: var(--radius-control);
}
/* 登録済みは青枠・中は塗らない（押した後の状態に見せ、未登録の塗りと見分けやすくする） */
.mylist-split.registered .mylist-split-main,
.mylist-split.registered .mylist-split-detail {
	background: transparent;
	color: var(--color-accent);
}
.mylist-split.registered .mylist-split-main:hover,
.mylist-split.registered .mylist-split-detail:hover,
.mylist-split.registered .mylist-split-main[aria-expanded="true"],
.mylist-split.registered .mylist-split-detail.active {
	background: color-mix(in srgb, var(--color-accent) 10%, transparent);
}
.mylist-split.registered .mylist-split-detail {
	border-left-color: color-mix(in srgb, var(--color-accent) 45%, transparent);
}
.mylist-split-main,
.mylist-split-detail {
	display: flex;
	align-items: center;
	padding: 8px 14px;
	border: 0;
	background: var(--color-accent);
	color: var(--color-on-accent);
	cursor: pointer;
	font: inherit;
	transition: background 0.12s;
}
.mylist-split-main:hover,
.mylist-split-detail:hover,
.mylist-split-main[aria-expanded="true"],
.mylist-split-detail.active {
	background: var(--color-accent-hover);
}
.mylist-split-main:focus-visible,
.mylist-split-detail:focus-visible {
	outline: 2px solid var(--color-text);
	outline-offset: -4px;
}
/* 状態の文字はボタンの真ん中に置き、▾ は右端に寄せる（並べると文字が左にずれる） */
.mylist-split-main {
	position: relative;
	flex: 1;
	justify-content: center;
	min-width: 0;
	padding-inline: 30px;
}
.mylist-split-detail {
	flex-shrink: 0;
	padding-inline: 12px;
	border-left: 1px solid color-mix(in srgb, var(--color-bg) 35%, transparent);
}
.mylist-split-icon {
	flex-shrink: 0;
	width: 20px;
	height: 20px;
}
.mylist-split-caret {
	position: absolute;
	top: 50%;
	right: 10px;
	width: 16px;
	height: 16px;
	opacity: 0.8;
	transform: translateY(-50%);
}
.mylist-split-label {
	overflow: hidden;
	font-size: var(--text-base);
	font-weight: 800;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.form-row {
	display: flex;
	flex-wrap: wrap;
	gap: 14px;
	min-width: 0;
	margin-bottom: 14px;
}
.form-label {
	display: flex;
	flex: 1 1 130px;
	flex-direction: column;
	gap: 4px;
	min-width: 0;
	font-size: var(--text-sm);
	color: var(--color-text-muted);
	font-weight: 500;
}
.form-select,
.form-input {
	width: 100%;
	box-sizing: border-box;
	padding: 6px 10px;
	border-radius: var(--radius-xs);
	border: 1px solid var(--color-border);
	background: var(--bg);
	color: var(--text);
	font-size: var(--text-md);
	min-width: 130px;
}

.form-actions {
	display: flex;
	gap: 10px;
	align-items: center;
	margin-top: 4px;
}
.btn-primary {
	display: inline-flex;
	align-items: center;
	gap: 7px;
	padding: 11px 24px;
	border-radius: var(--radius-control);
	background: var(--accent);
	color: var(--color-on-accent);
	border: none;
	font-weight: 700;
	cursor: pointer;
	font-size: var(--text-md);
	letter-spacing: 0.01em;
	transition: background 0.15s;
}
.btn-primary--add {
	background: var(--accent);
	min-width: 170px;
	justify-content: center;
}
.btn-primary--update {
	background: color-mix(in srgb, var(--color-accent) 75%, #000);
}
.btn-primary:hover {
	opacity: 0.92;
}
.form-error {
	color: var(--danger, #ef4444);
	font-size: var(--text-sm);
	margin-bottom: 10px;
}
.form-success {
	color: var(--status-watching);
	font-size: var(--text-sm);
	margin: 0 0 10px;
}

.recommend-form {
	display: grid;
	grid-template-columns: minmax(180px, 320px) auto;
	gap: 12px;
	align-items: end;
	min-width: 0;
}

.recommend-recipient-field {
	display: flex;
	flex-direction: column;
	gap: 6px;
	min-width: 0;
}

/* 縦に積むので、横並び用の伸び縮み（高さ 130px を取ってしまう）は切る */
.recommend-recipient-field .form-label {
	flex: none;
}

/* 候補の一覧は入力欄のすぐ下に出す（選んだ相手の並びをまたがない） */
.recommend-recipient-search {
	position: relative;
	min-width: 0;
}

.recommend-user-input {
	width: 100%;
	min-width: 0;
}

.selected-recipients {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.selected-recipient {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	min-width: 0;
	padding: 4px 6px 4px 4px;
	border: 1px solid var(--color-border);
	border-radius: 999px;
	corner-shape: round;
	font-size: var(--text-xs);
	color: var(--text);
	background: var(--color-surface-hover);
	max-width: 100%;
}

.selected-recipient img,
.recommend-user-result img,
.recommend-user-avatar-fallback {
	width: 24px;
	aspect-ratio: 1;
	border-radius: 50%;
	corner-shape: round;
	object-fit: cover;
	flex-shrink: 0;
}

.selected-recipient-name {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.selected-recipient button {
	position: relative;
	display: inline-flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: center;
	width: 20px;
	height: 20px;
	padding: 0;
	border: none;
	border-radius: 50%;
	corner-shape: round;
	background: transparent;
	color: var(--color-text-muted);
	cursor: pointer;
	font-size: var(--text-base);
}

/* 見た目は小さいまま、押せる範囲だけ広げる */
.selected-recipient button::after {
	position: absolute;
	inset: -8px;
	content: "";
}

.selected-recipient button:hover:not(:disabled) {
	background: var(--color-border);
	color: var(--color-text);
}

.recommend-user-results {
	position: absolute;
	z-index: 20;
	top: calc(100% + 6px);
	left: 0;
	right: 0;
	background: var(--color-surface);
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	box-shadow: 0 10px 24px rgba(0, 0, 0, 0.18);
	max-height: 240px;
	overflow-y: auto;
}

.recommend-user-result {
	display: flex;
	align-items: center;
	gap: 8px;
	width: 100%;
	padding: 9px 10px;
	border: none;
	background: transparent;
	color: var(--text);
	text-align: left;
	cursor: pointer;
}

.recommend-user-result:hover:not(:disabled) {
	background: var(--color-surface-hover);
}

.recommend-user-result:disabled {
	cursor: default;
}

/* 推薦済みの相手は、名前とアイコンを薄くして選べないことを示す（右の「推薦済み」は薄くしない） */
.recommend-user-result:disabled > :not(.recommend-user-result-note) {
	opacity: 0.5;
}

.recommend-user-result-name {
	display: flex;
	flex: 1;
	flex-direction: column;
	min-width: 0;
}

.recommend-user-result-note {
	flex-shrink: 0;
	color: var(--color-text-muted);
	font-size: var(--text-xs);
}

.recommend-user-result strong,
.recommend-user-result small {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.recommend-user-result small,
.recommend-search-hint {
	color: var(--color-text-muted);
	font-size: var(--text-xs);
}

.recommend-user-avatar-fallback {
	display: flex;
	align-items: center;
	justify-content: center;
	background: var(--color-surface-hover);
	color: var(--color-text-muted);
	font-weight: 700;
}

.recommend-submit {
	min-width: 96px;
	justify-content: center;
	padding: 9px 16px;
	font-size: var(--text-base);
}

.recommend-submit:disabled {
	opacity: 0.55;
	cursor: not-allowed;
}

/* Listed users modal（背景と重なり順は Modal が受け持つ） */
.user-list-modal {
	width: 100%;
	max-width: 448px;
	padding: 24px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: var(--color-bg);
	color: var(--color-text);
	box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.65);
}
.recommend-modal {
	max-width: 460px;
}
.recommend-modal .recommend-form {
	grid-template-columns: minmax(0, 1fr);
	align-items: stretch;
}
.recommend-modal .recommend-submit {
	width: 100%;
}
.user-list-modal-header {
	margin-bottom: 20px;
}
/* 行（UserRow）の左右の余白ぶん外へ広げて、名前の頭を見出しとそろえる */
.listed-users-list {
	max-height: min(480px, 60vh);
	margin: 0 -12px;
	overflow-y: auto;
}
.listed-user-score {
	color: var(--status-score);
	font-weight: 700;
}

/* Room tabs (ルーム / イベント) */
.room-tabs-section {
	display: flex;
	flex-direction: column;
	gap: 10px;
}
.room-tabs {
	display: flex;
	gap: 6px;
	border-bottom: 1px solid var(--border);
}
/* 見出しは2段階にそろえる。段の見出し（タブ・作品情報・関連作品）は 1rem の太字、
   その中の小見出し（話数ルーム・スタジオなど・前作／続編）は 0.75rem の薄い色 */
.room-tab {
	appearance: none;
	background: none;
	border: none;
	border-bottom: 2px solid transparent;
	padding: 8px 4px;
	font-size: var(--text-md);
	font-weight: 700;
	color: var(--text-muted);
	cursor: pointer;
}
.room-tab:hover {
	color: var(--text);
}
.room-tab--active {
	color: var(--text);
	border-bottom-color: var(--text);
}
.room-tab-empty {
	color: var(--text-muted);
	font-size: var(--text-sm);
	text-align: center;
	padding: 24px 0;
}
.event-log-list {
	list-style: none;
	padding: 0;
	margin: 0;
	display: flex;
	flex-direction: column;
	gap: 8px;
}
.event-log-item {
	position: relative;
	display: flex;
	flex-direction: column;
	gap: 2px;
	padding: 10px 12px;
	border-radius: var(--radius-sm);
	text-decoration: none;
	color: var(--text);
	border: 1px solid var(--border);
	background: var(--card-bg);
	transition:
		background 0.12s,
		border-color 0.12s;
}
.event-log-item:hover {
	background: var(--hover-bg);
	border-color: var(--text-muted);
}
.event-log-item--cancelled {
	opacity: 0.6;
}
.event-log-title {
	font-weight: 600;
	font-size: var(--text-base);
}
.event-log-date {
	color: var(--text-muted);
	font-size: var(--text-xs);
}
.event-log-cancelled-badge {
	display: inline-flex;
	align-items: center;
	align-self: flex-start;
	height: 18px;
	margin-top: 4px;
	padding: 0 6px;
	border-radius: 999px;
	corner-shape: round;
	background: #ef4444;
	color: #fff;
	font-size: var(--text-2xs);
	font-weight: 800;
	line-height: 1;
}

/* Room log */
.room-log-section {
	display: flex;
	flex-direction: column;
	gap: 10px;
}
.room-log-heading {
	font-size: var(--text-xs);
	font-weight: 600;
	color: var(--text-muted);
	margin: 0;
}
/* 各話は数字だけの小さい正方形のボタン。最新話だけは1段目に大きく出す */
.room-log-list {
	list-style: none;
	padding: 0;
	margin: 0;
	display: grid;
	/* 使える幅いっぱいに広げ、右に余りを残さない（#709）。auto-fill なので話数が少なくても空の列が残り、マスは 44〜50px ほどに収まる */
	grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
	gap: 6px;
}
.room-log-item {
	position: relative;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 6px;
	aspect-ratio: 1;
	padding: 0;
	border-radius: var(--radius-sm);
	text-decoration: none;
	color: var(--text);
	border: 1px solid var(--border);
	background: var(--card-bg);
	font-size: var(--text-base);
	transition:
		background 0.12s,
		border-color 0.12s;
}
.room-log-item:hover {
	background: var(--hover-bg);
	border-color: var(--text-muted);
}
/* 未放送は色の薄さだけでなく形でも分ける。放送済みは背景と実線の枠、未放送は背景なしの点線の枠と薄い数字 */
.room-log-item.room-log-item--unaired {
	border-style: dashed;
	background: transparent;
	color: var(--color-text-muted);
	font-weight: 500;
}
.room-log-item.room-log-item--unaired:hover {
	background: transparent;
	border-color: var(--color-text-muted);
}
/* 上の「最新話」のボタンと同じ話のマス。ボタンと同じ灰色の太い枠にし、数字の下に短い線を引く（#709） */
.room-log-item.room-log-item--current {
	border: 1.5px solid var(--color-border-hover);
}
.room-log-item--current::after {
	content: "";
	position: absolute;
	bottom: 6px;
	left: 50%;
	width: 14px;
	height: 2px;
	background: currentColor;
	transform: translateX(-50%);
}
/* 最新話は1段目の横長のボタン。青はマイリストのボタンだけにするので、補助のボタン（.btn-secondary）と同じ灰色の枠にする */
.room-log-item--latest {
	flex-direction: row;
	gap: 10px;
	aspect-ratio: auto;
	width: fit-content;
	padding: 9px 18px;
	border-radius: var(--radius-sm);
	border: 1.5px solid var(--color-border-hover);
	background: transparent;
	color: var(--color-text);
}
.room-log-item--latest:hover {
	border-color: var(--color-border-hover);
	background: var(--color-surface-hover);
}
.room-log-latest-slot {
	grid-column: 1 / -1;
}
/* 押すと話数ルームへ移ることを示す */
.room-log-latest-arrow {
	width: 16px;
	height: 16px;
}
.room-log-latest-label {
	font-size: var(--text-xs);
	font-weight: 700;
	line-height: 1;
	opacity: 0.85;
}
.room-log-ep {
	font-size: var(--text-md);
	font-weight: 750;
	line-height: 1.2;
	text-align: center;
}
.room-log-ep-compact {
	font-size: var(--text-base);
	font-weight: 750;
	line-height: 1;
	text-align: center;
}
.room-log-item.room-log-item--unaired .room-log-ep-compact {
	font-weight: 500;
}
/* 放送中の話は右上の赤い点で示す（小さいボタンに「LIVE」の文字は入らない） */
.room-log-live-dot {
	position: absolute;
	top: 4px;
	right: 4px;
	width: 7px;
	height: 7px;
	border-radius: 50%;
	corner-shape: round;
	background: #ef4444;
}
.room-log-live-badge {
	position: absolute;
	top: 6px;
	right: 6px;
	display: inline-flex;
	align-items: center;
	height: 18px;
	padding: 0 6px;
	border-radius: 999px;
	corner-shape: round;
	background: #ef4444;
	color: #fff;
	font-size: var(--text-2xs);
	font-weight: 800;
	line-height: 1;
}
.room-log-date {
	color: var(--text-muted);
	font-size: var(--text-2xs);
	line-height: 1;
}

/* Responsive */
@media (max-width: 768px) {
	/* 上だけ 左=表紙 / 右=スコアとボタン に分け、そこから下（話数ルーム・関連作品・作品情報）は全幅の1列にする。
	   作品情報まで左の列に入れると、その長さの分だけ話数ルームが押し下げられて最初の画面に入らない */
	.anime-layout {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		grid-template-rows: auto auto auto auto auto;
		grid-template-areas:
			"title title"
			"left remote"
			"main main"
			"info info"
			"rel rel";
		align-items: start;
		column-gap: 16px;
		row-gap: 16px;
	}
	/* 左の列の中身（表紙と作品情報）を別々の段に置く */
	.left-panel {
		display: contents;
	}
	.cover-col {
		grid-area: left;
		width: 100%;
	}
	.left-panel-info {
		grid-area: info;
		gap: 12px;
	}
	/* 作品情報は全幅になるので、左（作品の中身）と右（外への入口）の列を左右に並べる。
	   列ごとに縦に積むので、片方の段の高さがもう片方の間隔に響かない。
	   カードはやめ、話数ルーム・関連作品と同じく上の区切り線と段の見出しで分ける */
	.left-panel-info .prod-info {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		grid-auto-flow: dense;
		align-items: start;
		gap: 16px;
		padding: 0;
		border: 0;
		background: transparent;
	}
	/* 配信のロゴは半分の幅だと折り返すので、左右の列の下に全幅で置く（右の列は空いた右上へ詰める） */
	.prod-col--streaming {
		grid-column: 1 / -1;
	}
	.info-heading {
		display: block;
		margin: 0;
		font-size: var(--text-md);
		font-weight: 700;
	}
	.room-tabs-section,
	.left-panel-info,
	.relations-slot--mobile {
		padding-top: 16px;
		border-top: 1px solid var(--border);
	}
	.relations-slot--mobile {
		display: block;
		grid-area: rel;
		min-width: 0;
	}
	.relations-slot--desktop {
		display: none;
	}
	.anime-cover {
		max-width: none;
	}
	/* 右カラム: 純粋なアクションリモコン化（スコア＋リストを横並び→ボタン→管理者） */
	.remote {
		gap: 12px;
	}
	/* 表紙（列の半分）の横では、マイリストの下に残りの3つを縦に積み、アイコンと文字を横に並べる
	   （横に3つ並べると「コレクション」が入らない） */
	.remote .mylist-split {
		grid-column: 1 / -1;
	}
	.remote .mylist-split-main {
		padding: 7px 22px;
	}
	.remote .mylist-split-detail {
		padding: 7px 10px;
	}
	.remote .mylist-split-caret {
		right: 6px;
	}
	/* 細い列なので、スコアと登録者数は縦に積み、数字と説明を横に並べる */
	.remote .stats-line {
		flex-direction: column;
		align-items: flex-start;
		gap: 14px;
		padding-block: 4px;
	}
	.remote .stat {
		flex-direction: row;
		align-items: baseline;
		gap: 6px;
	}
	.remote .stat-value {
		font-size: var(--text-lg);
	}
	/* 縦に積むので、0件の1行は数のあるほうの下に左寄せで置く */
	.remote .stats-empty {
		align-self: auto;
	}
	/* 右の列の文字は少し小さくして、「リストに追加」などが切れないようにする */
	.remote .mylist-split-label {
		font-size: var(--text-xs);
	}
	.remote .mylist-label-long {
		display: none;
	}
	.count-full {
		display: none;
	}
	.count-compact {
		display: inline;
	}
	.remote .mylist-label-short {
		display: inline;
	}
	.remote .action-bar {
		grid-template-columns: minmax(0, 1fr);
		gap: 6px;
	}
	/* 縦に積んだ3つのボタンは左寄せにして、アイコンを縦一列にそろえる */
	.remote .action-bar-btn {
		justify-content: flex-start;
		gap: 8px;
		padding: 7px 14px;
		font-size: var(--text-xs);
		white-space: nowrap;
	}
	.remote-admin-btn {
		display: inline-block;
		align-self: flex-start;
		margin-top: 2px;
		padding: 4px 0;
		border: 0;
		background: none;
		color: var(--text-muted);
		font-size: var(--text-2xs);
		text-align: left;
		cursor: pointer;
	}
	.remote-admin-btn:hover {
		color: var(--text);
		text-decoration: underline;
	}
	/* スマホではカード内トグルを隠し、リモコン側ボタンで開閉。閉時はカードを畳む */
	.admin-edit-toggle {
		display: none;
	}
	.admin-edit-section:not(.admin-edit-section--open) {
		display: none;
	}
	.detail-page {
		padding-left: 14px;
		padding-right: 14px;
	}
	.recommend-form {
		grid-template-columns: 1fr;
		align-items: stretch;
	}
	.recommend-submit {
		width: 100%;
	}
	.room-log-live-badge {
		top: 3px;
		right: 3px;
		height: 14px;
		padding: 0 4px;
		font-size: var(--text-2xs);
	}
}

@media (max-width: 480px) {
	.anime-layout {
		column-gap: 16px;
	}
	.anime-title {
		font-size: var(--text-lg);
	}
	/* 左右の余白はスマホではどの画面も16px（docs/ux-guidelines.md「余白」） */
	.detail-page {
		padding-left: 16px;
		padding-right: 16px;
	}
}

/* 幅 320 前後の小さい端末では、「リストに追加」が切れないよう表紙を少し小さくする */
@media (max-width: 340px) {
	.anime-layout {
		grid-template-columns: minmax(0, 42%) minmax(0, 1fr);
	}
	.remote .mylist-split-main {
		padding-inline: 18px;
	}
}
/* 最新話のボタンの中の日付と LIVE（ほかの指定より後ろに置く） */
.room-log-item--latest .room-log-date {
	color: var(--color-text-muted);
}
.room-log-item--latest .room-log-live-badge {
	position: static;
}
</style>
