<script lang="ts" module>
/** 投稿欄の外（モーダルの見出し）に「投稿」ボタンと残り文字数を出すための、投稿欄のいまの状態 */
export interface ComposerStatus {
	canSubmit: boolean;
	submitting: boolean;
	/** 残り文字数 */
	remaining: number;
	/** 残り文字数の色（.char-count に足すクラス） */
	countClass: string;
	/** 書きかけ（本文・画像・引用）があるか */
	hasDraft: boolean;
}
</script>

<script lang="ts">
import { onDestroy, onMount } from "svelte";
import { autosize } from "#lib/actions/autosize.ts";
import { animeCardMeta } from "#lib/anime-labels.ts";
import { animePickMeta } from "#lib/anime-picker.ts";
import type { CollectionShare } from "#lib/collections.ts";
import {
	type ComposeDraft,
	type ComposeRoom,
	clearComposeContext,
	clearComposeDraft,
	getBrowserDraftStorage,
	isDraftEmpty,
	loadComposeContext,
	loadComposeDraft,
	saveComposeContext,
	saveComposeDraft,
} from "#lib/compose-draft.ts";
import { enhance } from "#lib/enhance.ts";
import { postImageMediaUrl } from "#lib/post-image-url.ts";
import type { AnimeExchangeShare, OpenBroadcastRoomSummary } from "#lib/types.ts";
import { chipAnimeTitle } from "#lib/utils/composer-chips.ts";
import { charCountClass } from "#lib/utils/format.ts";
import { applyMention, findMentionQuery, mentionOptionId, resolveMentionKey } from "#lib/utils/mention-suggest.ts";
import { createSearchGate } from "#lib/utils/search-gate.ts";
import type { SubmitFunction } from "$app/forms";
import { replaceState } from "$app/navigation";
import { page } from "$app/state";
import AnimeExchangeResult from "./AnimeExchangeResult.svelte";
import AnimeQuoteCard from "./AnimeQuoteCard.svelte";
import AnimeRow from "./AnimeRow.svelte";
import CollectionShareCard from "./CollectionShareCard.svelte";
import ComposerRoomPicker from "./ComposerRoomPicker.svelte";
import Modal from "./Modal.svelte";
import ModalHeader from "./ModalHeader.svelte";
import { classifyComposerSubmitResult } from "./post-composer-submit";
import UserAvatar from "./UserAvatar.svelte";

interface AnimeResult {
	id: string;
	title: string;
	title_en: string | null;
	cover_url: string | null;
	official_hashtag?: string[] | null;
	type?: string | null;
	aired_from?: string | null;
	/** 「2026-spring」。引用カードの「TV・2026年春」に使う */
	season?: string | null;
}

interface UserResult {
	id: string;
	username: string;
	display_name: string | null;
	avatar_url: string | null;
}

interface Props {
	username: string;
	/** アイコンの頭文字に使う（サイドバーなどと同じく表示名から出す）。無ければユーザー名 */
	displayName?: string | null;
	avatarUrl: string | null | undefined;
	initialAnime?: AnimeResult | null;
	initialContent?: string;
	initialExchangeId?: string | null;
	initialExchangeShare?: AnimeExchangeShare | null;
	/** コレクションのシェア（193）。?share_collection= で開いたとき */
	initialCollectionShare?: CollectionShare | null;
	/** シェアを外した・投稿した。親は同じ初期値を渡し直さない（モーダルを開き直すと作り直されるため） */
	oncollectionsharecleared?: (collectionId: string) => void;
	/** どちらかの投稿欄で外した（投稿した）コレクション。開いたままの投稿欄からも外す */
	clearedCollectionShareId?: string | null;
	watchingAnime?: AnimeResult[];
	onsubmitsuccess?: () => void;
	focusOnMount?: boolean;
	/**
	 * 下書き保存キー（通常はユーザー ID）。指定すると書きかけを localStorage に退避し、
	 * 次回マウント時に復元する（GitLab #2）。未指定なら従来どおり保存しない。
	 */
	draftKey?: string | null;
	/**
	 * 「投稿」ボタンと残り文字数を投稿欄の外（モーダルの見出し）に出すときの、フォームの id。
	 * 指定すると、投稿欄の中にはボタン・残り文字数・「下書きを破棄」を出さず、打つ場所を幅いっぱいに使う。
	 * 外のボタンは <button type="submit" form={formId}> にし、状態は bind:status で受け取る
	 */
	formId?: string | null;
	status?: ComposerStatus | undefined;
}

let {
	username,
	displayName = null,
	avatarUrl,
	initialAnime = null,
	initialContent = "",
	initialExchangeId = null,
	initialExchangeShare = null,
	initialCollectionShare = null,
	oncollectionsharecleared,
	clearedCollectionShareId = null,
	watchingAnime = [],
	onsubmitsuccess,
	focusOnMount = false,
	draftKey = null,
	formId = null,
	status = $bindable(),
}: Props = $props();

const MAX_LENGTH = 280;
const MAX_IMAGES = 4;

let content = $state("");
let submitting = $state(false);
let errorMessage = $state("");
let imageUrls = $state<string[]>([]);
let uploading = $state(false);
let fileInput = $state<HTMLInputElement | null>(null);
let selectedExchangeId = $state<string | null>(null);
let selectedExchangeShare = $state<AnimeExchangeShare | null>(null);
let selectedCollection = $state<CollectionShare | null>(null);

// アニメ引用
let animeSearchOpen = $state(false);
let animeQuery = $state("");
let animeResults = $state<AnimeResult[]>([]);
let animeSearching = $state(false);
let selectedAnime = $state<AnimeResult | null>(null);
let searchDebounce = $state<ReturnType<typeof setTimeout> | null>(null);

// CW（コンテンツ警告）
let cwSearchOpen = $state(false);
let cwQuery = $state("");
let cwResults = $state<AnimeResult[]>([]);
let cwSearching = $state(false);
let selectedCwAnime = $state<AnimeResult | null>(null);
let cwSearchDebounce: ReturnType<typeof setTimeout> | null = null;
let cwInputEl = $state<HTMLInputElement | null>(null);

// ルームリンク（放送中の話・話数ルーム・特番ルーム・作品ルーム）
let selectedRoom = $state<ComposeRoom | null>(null);
let roomModalOpen = $state(false);

// @メンション
let textareaEl = $state<HTMLTextAreaElement | null>(null);
let mentionResults = $state<UserResult[]>([]);
let mentionDropdownOpen = $state(false);
let mentionDebounce = $state<ReturnType<typeof setTimeout> | null>(null);
// 検索ごとの新旧の管理（#329）。古い応答が新しい結果を上書きしたり、閉じた候補を開き直したりしないようにする
const animeSearchGate = createSearchGate();
const cwSearchGate = createSearchGate();
const mentionSearchGate = createSearchGate();
// ルームの復元（受付中かの確認）の新旧。確認中に破棄・選び直しがあったら、後から届いた結果を反映しない
const roomRestoreGate = createSearchGate();
/** キーボードで選択中の候補 index。-1 は未選択 */
let mentionActiveIndex = $state(-1);
// 同じページに複数の PostComposer が乗る（デスクトップ用とモバイルモーダル）ので id は個別に振る
const uid = $props.id();
const mentionListId = `${uid}-mention-list`;
const mentionActiveId = $derived(
	mentionDropdownOpen && mentionActiveIndex >= 0 ? mentionOptionId(mentionListId, mentionActiveIndex) : undefined,
);
const mentionAnnouncement = $derived(
	mentionDropdownOpen && mentionResults.length > 0
		? `メンション候補 ${mentionResults.length}件。上下キーで選択、Enterで確定、Escapeで閉じます`
		: "",
);
let appliedInitialValuesKey = $state<string | null>(null);

const initialValuesKey = $derived(
	initialExchangeShare && initialExchangeId
		? `exchange:${initialExchangeId}`
		: initialCollectionShare
			? `collection:${initialCollectionShare.id}`
			: initialAnime
				? `anime:${initialAnime.id}`
				: initialContent || null,
);

$effect(() => {
	// 初期値が無くなったら、次に同じリンクで開いたときにまた入れられるよう覚えを消す
	if (!initialValuesKey) {
		appliedInitialValuesKey = null;
		return;
	}
	if (appliedInitialValuesKey === initialValuesKey) return;

	appliedInitialValuesKey = initialValuesKey;
	if (initialAnime && !selectedAnime) {
		selectedAnime = initialAnime;
	}
	if (initialContent && !content) {
		content = initialContent;
	}
	if (initialExchangeShare && !selectedExchangeShare) {
		selectedExchangeId = initialExchangeId;
		selectedExchangeShare = initialExchangeShare;
	}
	if (initialCollectionShare && !selectedCollection) {
		selectedCollection = initialCollectionShare;
	}
});

const remaining = $derived(MAX_LENGTH - content.length);
const countClass = $derived(charCountClass(content.length, MAX_LENGTH));
const canSubmit = $derived(
	(content.trim().length > 0 ||
		imageUrls.length > 0 ||
		selectedAnime !== null ||
		selectedExchangeShare !== null ||
		selectedCollection !== null) &&
		content.length <= MAX_LENGTH &&
		!submitting &&
		!uploading,
);

async function handleFileChange(e: Event) {
	const input = e.target as HTMLInputElement;
	const files = Array.from(input.files ?? []);
	if (files.length === 0) return;

	const remaining_slots = MAX_IMAGES - imageUrls.length;
	const toUpload = files.slice(0, remaining_slots);

	uploading = true;
	errorMessage = "";

	for (const file of toUpload) {
		const fd = new FormData();
		fd.append("file", file);
		try {
			const res = await fetch("/api/upload", { method: "POST", body: fd });
			if (!res.ok) {
				const msg = await res.text();
				errorMessage = msg || "アップロードに失敗しました";
				break;
			}
			const { url } = await res.json();
			imageUrls = [...imageUrls, url];
		} catch {
			errorMessage = "アップロードに失敗しました";
			break;
		}
	}

	uploading = false;
	input.value = "";
}

/**
 * 投稿に使わないと決まった画像を Storage から消す（#330）。画像は選んだ時点で保存されるため。
 * サーバーは投稿に使われている画像を消さない。失敗しても投稿欄の操作は止めない（放置分は定期の掃除で回収する）
 */
function deleteUploadedImages(urls: string[]) {
	for (const url of urls) {
		void fetch("/api/upload", {
			method: "DELETE",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ url }),
		}).catch(() => {});
	}
}

function removeImage(index: number) {
	const removed = imageUrls[index];
	imageUrls = imageUrls.filter((_, i) => i !== index);
	if (removed) deleteUploadedImages([removed]);
}

function cancelAnimeSearch() {
	if (searchDebounce) clearTimeout(searchDebounce);
	searchDebounce = null;
	animeSearchGate.cancel();
	animeSearching = false;
}

function openAnimeSearch() {
	cancelAnimeSearch();
	animeSearchOpen = true;
	animeQuery = "";
	animeResults = [];
}

function closeAnimeSearch() {
	cancelAnimeSearch();
	animeSearchOpen = false;
}

function selectAnime(anime: AnimeResult) {
	cancelAnimeSearch();
	selectedAnime = anime;
	animeSearchOpen = false;
	animeQuery = "";
	animeResults = [];
}

function clearAnime() {
	selectedAnime = null;
}

function cancelCwSearch() {
	if (cwSearchDebounce) clearTimeout(cwSearchDebounce);
	cwSearchDebounce = null;
	cwSearchGate.cancel();
	cwSearching = false;
}

function openCwSearch() {
	cancelCwSearch();
	cwSearchOpen = true;
	cwQuery = "";
	cwResults = [];
}
$effect(() => {
	if (cwSearchOpen && cwInputEl) setTimeout(() => cwInputEl?.focus(), 50);
});

// ---- 下書き保存（GitLab #2） ----
// モバイルモーダルは閉じるとこのコンポーネントごと破棄されるため、draftKey が指定されたときは
// 入力内容を localStorage に退避し、次回マウント時に復元する。保存形式・期限は compose-draft.ts を参照。
let draftRestored = $state(false);

function currentDraft(): ComposeDraft {
	return {
		content,
		imageUrls,
		anime: selectedAnime,
		cwAnime: selectedCwAnime,
		room: selectedRoom,
		collection: selectedCollection,
	};
}

const hasDraft = $derived(!isDraftEmpty(currentDraft()));

$effect(() => {
	status = { canSubmit, submitting, remaining, countClass, hasDraft };
});

function restoreDraft(key: string) {
	const draft = loadComposeDraft(getBrowserDraftStorage(), key);
	if (draft) {
		// 本文は利用者が書いたものを最優先する（共有リンク由来の定型文より価値が高い）。
		// 添付は引用リンク等で既に入っている値を優先し、空の項目だけ下書きで埋める。
		if (draft.content.trim()) content = draft.content;
		if (imageUrls.length === 0) imageUrls = draft.imageUrls;
		if (!selectedAnime) selectedAnime = draft.anime;
		if (!selectedCwAnime) selectedCwAnime = draft.cwAnime;
		if (!selectedRoom) selectedRoom = draft.room;
		// シェアのリンクは URL から消えるので、閉じて開き直したときはここから戻す
		if (!selectedCollection) selectedCollection = draft.collection;
	}
	draftRestored = true;
}

/** 明示的な破棄操作。フォームを空にして保存済みの下書きも消す。親（投稿画面を閉じるときの確認）からも呼ぶ */
export function discardDraft() {
	roomRestoreGate.cancel();
	deleteUploadedImages(imageUrls);
	content = "";
	imageUrls = [];
	selectedAnime = null;
	selectedCwAnime = null;
	selectedRoom = null;
	clearExchangeShare();
	clearCollectionShare();
	if (draftKey) {
		clearComposeDraft(getBrowserDraftStorage(), draftKey);
		clearComposeContext(getBrowserDraftStorage(), draftKey);
	}
	textareaEl?.focus();
}

/**
 * CW とルームの指定を「直前の投稿の文脈」として保存する（#331）。連投しやすいよう投稿後も引き継ぐが、
 * スマホは投稿のたびにモーダルごと閉じるので、次に開いたときに戻せるよう投稿欄の外に残す。
 */
function persistComposeContext() {
	if (!draftKey) return;
	saveComposeContext(getBrowserDraftStorage(), draftKey, { cwAnime: selectedCwAnime, room: selectedRoom });
}

/**
 * 期限内の CW と、まだ書けるルームだけを戻す（下書きや引用リンクで既に入っていれば上書きしない）。
 * 話数ルーム・特番ルームは期限なしで書けるのでそのまま戻し、放送枠は受付中かを確かめる
 */
async function restoreComposeContext(key: string) {
	const context = loadComposeContext(getBrowserDraftStorage(), key);
	if (!selectedCwAnime && context.cwAnime) selectedCwAnime = context.cwAnime;
	if (selectedRoom || !context.room) return;
	const saved = context.room;
	const roomId = saved.session_id;
	if (!roomId) {
		selectedRoom = saved;
		return;
	}
	const request = roomRestoreGate.start();
	try {
		const res = await fetch("/api/rooms/open", { signal: request.signal });
		const rooms = res.ok ? ((await res.json()) as OpenBroadcastRoomSummary[]) : [];
		const open = rooms.some((room) => room.id === roomId);
		// 確認中に破棄・ルームの選び直し・アンマウントがあれば反映しない
		if (open && !selectedRoom && request.isCurrent()) selectedRoom = saved;
	} catch {
		// 確かめられなければ戻さない（受付が終わったルームに投稿させない）
	}
}

// 復元が終わってから入力の変化を追って保存する（復元前に空の状態で上書きしないため）。
// 投稿成功でフォームが空になると saveComposeDraft が保存を消すので、投稿後に下書きは残らない。
$effect(() => {
	if (!draftKey || !draftRestored) return;
	saveComposeDraft(getBrowserDraftStorage(), draftKey, currentDraft());
});

// 閉じた投稿欄に、保留中の検索の応答を反映しない（#329）
onDestroy(() => {
	roomRestoreGate.cancel();
	cancelAnimeSearch();
	cancelCwSearch();
	cancelMentionSearch();
});

// 送信のキーの案内（「Ctrl + Enter で投稿」）。Mac は ⌘ なので、端末が分かってから出す（サーバーでは出さない）
let submitKeyName = $state<string | null>(null);

onMount(() => {
	submitKeyName = /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘" : "Ctrl";
	// 初期値の反映（上の $effect）より後に走る宣言順なので、引用リンクの値が先に入る
	if (draftKey) {
		restoreDraft(draftKey);
		void restoreComposeContext(draftKey);
	}
	if (focusOnMount) textareaEl?.focus();
});
function closeCwSearch() {
	cancelCwSearch();
	cwSearchOpen = false;
}
function selectCwAnime(anime: AnimeResult) {
	cancelCwSearch();
	selectedCwAnime = anime;
	cwSearchOpen = false;
	persistComposeContext();
}
function clearCwAnime() {
	selectedCwAnime = null;
	persistComposeContext();
}

function openRoomSearch() {
	roomModalOpen = true;
}
function closeRoomModal() {
	roomModalOpen = false;
}
function selectRoom(room: ComposeRoom) {
	roomRestoreGate.cancel();
	selectedRoom = room;
	roomModalOpen = false;
	persistComposeContext();
}
function clearRoom() {
	roomRestoreGate.cancel();
	selectedRoom = null;
	persistComposeContext();
}
function handleCwQueryInput() {
	cancelCwSearch();
	if (cwQuery.trim().length === 0) {
		cwResults = [];
		return;
	}
	cwSearchDebounce = setTimeout(async () => {
		const request = cwSearchGate.start();
		cwSearching = true;
		try {
			const res = await fetch(`/api/anime/search?q=${encodeURIComponent(cwQuery.trim())}`, {
				signal: request.signal,
			});
			const results = res.ok ? await res.json() : [];
			if (request.isCurrent()) cwResults = results;
		} catch {
			if (request.isCurrent()) cwResults = [];
		} finally {
			if (request.isCurrent()) cwSearching = false;
		}
	}, 300);
}

function clearExchangeShare() {
	selectedExchangeId = null;
	selectedExchangeShare = null;

	// いまのアドレスバーを見る（page.url は、replaceState で掃除したあとも元の URL のまま）
	const url = new URL(window.location.href);
	if (url.searchParams.has("share_exchange")) {
		url.searchParams.delete("share_exchange");
		replaceState(url, page.state);
	}
}

// 常設の投稿欄とモーダルの投稿欄は同時にあるので、片方で外した（投稿した）シェアをもう片方からも外す
$effect(() => {
	if (clearedCollectionShareId && selectedCollection?.id === clearedCollectionShareId) {
		selectedCollection = null;
	}
});

function clearCollectionShare() {
	if (selectedCollection) oncollectionsharecleared?.(selectedCollection.id);
	selectedCollection = null;

	// いまのアドレスバーを見る（page.url は、replaceState で掃除したあとも元の URL のまま）
	const url = new URL(window.location.href);
	if (url.searchParams.has("share_collection")) {
		url.searchParams.delete("share_collection");
		replaceState(url, page.state);
	}
}

function handleAnimeQueryInput() {
	cancelAnimeSearch();
	if (animeQuery.trim().length === 0) {
		animeResults = [];
		return;
	}
	searchDebounce = setTimeout(async () => {
		const request = animeSearchGate.start();
		animeSearching = true;
		try {
			const res = await fetch(`/api/anime/search?q=${encodeURIComponent(animeQuery.trim())}`, {
				signal: request.signal,
			});
			const results = res.ok ? await res.json() : [];
			if (request.isCurrent()) animeResults = results;
		} catch {
			if (request.isCurrent()) animeResults = [];
		} finally {
			if (request.isCurrent()) animeSearching = false;
		}
	}, 300);
}

function closeMentionDropdown() {
	mentionDropdownOpen = false;
	mentionActiveIndex = -1;
}

/** 保留中のメンション検索を止めて候補を閉じる。後から届いた応答で開き直さない（#329） */
function cancelMentionSearch() {
	if (mentionDebounce) clearTimeout(mentionDebounce);
	mentionDebounce = null;
	mentionSearchGate.cancel();
	closeMentionDropdown();
}

/** 今のカーソル位置のメンションの検索語（無ければ null） */
function currentMentionQuery(): string | null {
	if (!textareaEl) return null;
	const val = textareaEl.value;
	return findMentionQuery(val, textareaEl.selectionStart ?? val.length);
}

function handleContentInput() {
	const q = currentMentionQuery();
	if (q === null || q.length === 0) {
		cancelMentionSearch();
		return;
	}
	if (mentionDebounce) clearTimeout(mentionDebounce);
	mentionDebounce = setTimeout(async () => {
		const request = mentionSearchGate.start();
		try {
			const res = await fetch(`/api/users/search?q=${encodeURIComponent(q)}`, { signal: request.signal });
			const results = res.ok ? await res.json() : [];
			// 応答が届くまでに入力が変わっていたら（@ を消した・別の語にした）候補を開かない
			if (!request.isCurrent() || currentMentionQuery() !== q) return;
			mentionResults = results;
			mentionDropdownOpen = mentionResults.length > 0;
			// 候補が入れ替わったら先頭を選択状態にして、Enter/Tab ですぐ確定できるようにする
			mentionActiveIndex = mentionDropdownOpen ? 0 : -1;
		} catch {
			if (!request.isCurrent()) return;
			mentionResults = [];
			closeMentionDropdown();
		}
	}, 200);
}

/**
 * textarea 上のキー操作で候補を選ぶ（GitLab #4）。フォーカスは textarea に置いたまま
 * aria-activedescendant で選択中の候補を支援技術へ伝える。IME 変換中は何もしない。
 * Ctrl / ⌘ + Enter は候補が開いていても投稿する。
 */
function handleContentKeydown(e: KeyboardEvent) {
	// keyCode 229 は一部ブラウザーで isComposing が立たない IME 確定 Enter の互換判定
	const composing = e.isComposing || e.keyCode === 229;
	// Ctrl / ⌘ + Enter で送る（返信欄と同じ）。Enter だけは改行のまま。
	// requestSubmit() はボタンが押せない状態でも送ってしまうので、押せるときだけ呼ぶ
	if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !composing) {
		e.preventDefault();
		if (canSubmit) textareaEl?.form?.requestSubmit();
		return;
	}
	const action = resolveMentionKey(e.key, {
		open: mentionDropdownOpen,
		count: mentionResults.length,
		activeIndex: mentionActiveIndex,
		composing,
	});
	if (action.type === "none") return;
	e.preventDefault();
	if (action.type === "close") {
		// 外側のモーダルの Escape（閉じる）まで届かせない
		e.stopPropagation();
		cancelMentionSearch();
		return;
	}
	if (action.type === "move") {
		mentionActiveIndex = action.index;
		return;
	}
	const user = mentionResults[action.index];
	if (user) selectMention(user);
}

// 選択中の候補がリストのスクロール範囲外に出たら見える位置まで送る
$effect(() => {
	if (!mentionActiveId) return;
	const el = document.getElementById(mentionActiveId);
	if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
});

function selectMention(user: UserResult) {
	if (!textareaEl) return;
	const val = textareaEl.value;
	const cursor = textareaEl.selectionStart ?? val.length;
	const applied = applyMention(val, cursor, user.username);
	content = applied.text;
	cancelMentionSearch();
	mentionResults = [];
	setTimeout(() => {
		textareaEl?.focus();
		textareaEl?.setSelectionRange(applied.cursor, applied.cursor);
	}, 0);
}

const handleSubmit: SubmitFunction = ({ cancel }) => {
	if (!canSubmit) {
		cancel();
		return;
	}
	submitting = true;
	errorMessage = "";
	return async ({ result, update }) => {
		submitting = false;
		const outcome = classifyComposerSubmitResult(result);
		if (outcome.kind === "retry") {
			// failure / error では本文・画像・引用を消さず、理由を表示して再送できるようにする（GitLab #1）。
			// update() も呼ばない: error 結果の既定処理はエラーページ描画で、書きかけが失われる。
			errorMessage = outcome.message;
			return;
		}
		if (outcome.kind === "passthrough") {
			await update();
			return;
		}
		// CW とルームは連投しやすいよう残し、次に開いたときにも戻せるよう保存し直す（#331）
		persistComposeContext();
		content = "";
		imageUrls = [];
		selectedAnime = null;
		clearExchangeShare();
		clearCollectionShare();
		await update();
		onsubmitsuccess?.();
	};
};
</script>

<div class="composer compact-composer">
	<div class="composer-body">
		<UserAvatar src={avatarUrl} username={displayName || username} size="sm" />
		<form
			method="POST"
			action="?/createPost"
			use:enhance={handleSubmit}
			id={formId}
			class="composer-form"
			class:composer-form--external={formId !== null}
		>
			<div class="composer-input">
				<textarea
					bind:this={textareaEl}
					name="content"
					class="composer-textarea"
					placeholder="ひとこと…"
					rows="1"
					use:autosize={content}
					bind:value={content}
					maxlength={MAX_LENGTH + 10}
					oninput={handleContentInput}
					onkeydown={handleContentKeydown}
					aria-label="投稿内容"
					aria-autocomplete="list"
					aria-haspopup="listbox"
					aria-controls={mentionDropdownOpen && mentionResults.length > 0 ? mentionListId : undefined}
					aria-activedescendant={mentionActiveId}
				></textarea>
				<!-- 候補の出現と操作方法を読み上げ用に通知する（表示はしない） -->
				<span class="sr-only" aria-live="polite">{mentionAnnouncement}</span>

				{#if mentionDropdownOpen && mentionResults.length > 0}
					<div class="mention-dropdown" id={mentionListId} role="listbox" aria-label="メンション候補">
						{#each mentionResults as user, i (user.id)}
							<!--
								textarea にフォーカスを残したまま選べるよう mousedown は既定動作（フォーカス移動）だけ
								止め、確定は click に任せる。button 要素なので支援技術からの Enter/Space でも click が発火する。
							-->
							<button
								type="button"
								class="mention-dropdown-item"
								id={mentionOptionId(mentionListId, i)}
								role="option"
								aria-selected={i === mentionActiveIndex}
								tabindex="-1"
								onmousedown={(e) => e.preventDefault()}
								onclick={() => selectMention(user)}
								onmouseenter={() => {
									mentionActiveIndex = i;
								}}
							>
								<span class="mention-dropdown-username">@{user.username}</span>
								{#if user.display_name}
									<span class="mention-dropdown-displayname">{user.display_name}</span>
								{/if}
							</button>
						{/each}
					</div>
				{/if}
			</div>

			{#if selectedCwAnime || selectedRoom}
				<div class="flex flex-wrap gap-2 mt-2 mb-0.5">
					{#if selectedCwAnime}
						<span class="composer-chip">
							<span class="i-lucide-eye-off shrink-0" aria-hidden="true"></span>
							<span class="sr-only">ネタバレ:</span>
							<!-- 対象作品名を省略せずに表示する（狭い画面では折り返す）: GitLab #9 -->
							<span class="min-w-0 whitespace-normal [overflow-wrap:anywhere]"
								>{chipAnimeTitle(selectedCwAnime)}</span
							>
							<button
								type="button"
								class="composer-chip-remove"
								onclick={clearCwAnime}
								aria-label="CW解除"
							>
								✕
							</button>
						</span>
					{/if}

					{#if selectedRoom}
						<span class="composer-chip">
							<span class="i-lucide-messages-square shrink-0" aria-hidden="true"></span>
							<span class="sr-only">ルーム:</span>
							<span class="min-w-0 max-w-[28ch] truncate"
								>{[selectedRoom.anime?.title, selectedRoom.label].filter(Boolean).join(" ")}</span
							>
							<button
								type="button"
								class="composer-chip-remove"
								onclick={clearRoom}
								aria-label="ルームリンクを削除"
							>
								✕
							</button>
						</span>
					{/if}
				</div>
			{/if}

			<!-- 引用する作品は、タイムラインと同じカードで出す -->
			{#if selectedAnime}
				<div class="composer-anime-preview">
					<AnimeQuoteCard
						anime={{
							title: chipAnimeTitle(selectedAnime),
							cover_url: selectedAnime.cover_url,
							meta: animeCardMeta(selectedAnime),
						}}
					/>
					<button
						type="button"
						class="composer-anime-remove"
						onclick={clearAnime}
						aria-label="アニメ引用を削除"
					>
						✕
					</button>
				</div>
			{/if}

			{#if selectedAnime}
				<input type="hidden" name="anime_id" value={selectedAnime.id}>
			{:else if selectedRoom}
				<input type="hidden" name="anime_id" value={selectedRoom.anime_id}>
			{/if}

			{#if selectedCwAnime}
				<input type="hidden" name="cw_anime_id" value={selectedCwAnime.id}>
			{/if}

			{#if selectedRoom}
				<input type="hidden" name="room_anime_id" value={selectedRoom.anime_id}>
				{#if selectedRoom.session_id}
					<input type="hidden" name="broadcast_room_session_id" value={selectedRoom.session_id}>
				{:else if selectedRoom.special_key}
					<input type="hidden" name="room_special_key" value={selectedRoom.special_key}>
				{:else if selectedRoom.episode_number != null}
					<input type="hidden" name="room_episode" value={selectedRoom.episode_number}>
				{/if}
			{/if}

			{#if selectedExchangeShare}
				<div class="composer-exchange-preview">
					<AnimeExchangeResult
						offeredAnime={selectedExchangeShare.offered_anime}
						receivedAnime={selectedExchangeShare.received_anime}
						offeredComment={selectedExchangeShare.offered_comment}
						receivedComment={selectedExchangeShare.received_comment}
						offeredSubjectiveTags={selectedExchangeShare.offered_subjective_tags}
						receivedSubjectiveTags={selectedExchangeShare.received_subjective_tags}
						mode="timeline"
					/>
					<button
						type="button"
						class="composer-anime-remove"
						onclick={clearExchangeShare}
						aria-label="アニメボトルの結果の共有を削除"
					>
						✕
					</button>
				</div>
				{#if selectedExchangeId}
					<input type="hidden" name="exchange_id" value={selectedExchangeId}>
				{/if}
			{/if}

			{#if selectedCollection}
				<div class="composer-collection-preview">
					<CollectionShareCard share={selectedCollection} linked={false} />
					<button
						type="button"
						class="composer-anime-remove"
						onclick={clearCollectionShare}
						aria-label="コレクションのシェアを削除"
					>
						✕
					</button>
				</div>
				<input type="hidden" name="collection_id" value={selectedCollection.id}>
			{/if}

			<!-- 画像のプレビュー -->
			{#if imageUrls.length > 0}
				<div class="composer-image-previews">
					{#each imageUrls as url, i}
						<div class="composer-image-preview">
							<!-- 投稿画像は非公開なので、閲覧権限を確かめて転送する固定リンクで表示する（#316） -->
							<img src={postImageMediaUrl(url)} alt="添付画像 {i + 1}">
							<button
								type="button"
								class="composer-image-remove"
								onclick={() => removeImage(i)}
								aria-label="画像を削除"
							>
								✕
							</button>
						</div>
					{/each}
				</div>
			{/if}

			<!-- 追加機能（画像・アニメ引用・CW・実況ルーム）のタイル。添付した画像・作品の後ろ（投稿欄のいちばん下）に置き、本文と添付の間に挟まらないようにする -->
			<fieldset class="composer-tools fieldset-reset" aria-label="投稿の追加機能">
				<button
					type="button"
					class="composer-tool-tile"
					disabled={imageUrls.length >= MAX_IMAGES || uploading}
					onclick={() => fileInput?.click()}
					aria-label="画像を添付"
					title="画像を添付（最大{MAX_IMAGES}枚）"
				>
					<span class={uploading ? "i-lucide-loader-circle" : "i-lucide-image"} aria-hidden="true"></span>
					<span class="composer-tool-label">画像</span>
				</button>

				<input
					bind:this={fileInput}
					type="file"
					accept="image/jpeg,image/png,image/gif,image/webp"
					multiple
					style="display: none;"
					onchange={handleFileChange}
				>

				<button
					type="button"
					class="composer-tool-tile"
					class:active={selectedAnime !== null}
					disabled={selectedAnime !== null}
					onclick={openAnimeSearch}
					aria-label="アニメを引用"
					title="アニメを引用"
				>
					<span class="i-lucide-film" aria-hidden="true"></span>
					<span class="composer-tool-label">アニメ</span>
				</button>

				<button
					type="button"
					class="composer-tool-tile"
					class:active={selectedCwAnime !== null}
					onclick={openCwSearch}
					aria-label="ネタバレCWを設定"
					title="ネタバレCW（コンテンツ警告）を設定"
				>
					<span class="i-lucide-eye-off" aria-hidden="true"></span>
					<span class="composer-tool-label">ネタバレ</span>
				</button>

				<button
					type="button"
					class="composer-tool-tile"
					class:active={selectedRoom !== null}
					onclick={openRoomSearch}
					aria-label="ルームにリンク"
					title="ルームにリンク"
				>
					<span class="i-lucide-messages-square" aria-hidden="true"></span>
					<span class="composer-tool-label">ルーム</span>
				</button>
				<!-- 実況ルームの投稿欄は Enter で送るので、こちらは Enter が改行だと分かるように書く。キーボードのある端末だけ -->
				{#if submitKeyName}
					<span class="composer-key-hint">{submitKeyName} + Enter で投稿</span>
				{/if}
			</fieldset>

			<!-- 画像URLをフォームに含める -->
			<input type="hidden" name="image_urls" value={JSON.stringify(imageUrls)}>

			{#if errorMessage}
				<p class="flash-error" role="alert" style="margin-top: 8px;">{errorMessage}</p>
			{/if}

			<!-- formId があるときは、ボタンと残り文字数を親が見出しに出す（打つ場所を幅いっぱいに使う） -->
			{#if formId === null}
				<div class="composer-footer">
					{#if draftKey && hasDraft}
						<!-- 下書きの破棄は明示操作にする（閉じるだけでは消えない）: GitLab #2 -->
						<button type="button" class="composer-draft-discard" onclick={discardDraft}>
							下書きを破棄
						</button>
					{/if}
					{#if remaining <= 40}
						<span class="char-count {countClass}" role="status" aria-label="残り文字数">{remaining}</span>
					{/if}
					<button
						type="submit"
						class="btn btn-primary"
						disabled={!canSubmit}
						aria-keyshortcuts="Control+Enter Meta+Enter"
					>
						{submitting ? "投稿中…" : "投稿"}
					</button>
				</div>
			{/if}
		</form>
	</div>
</div>

<!-- アニメ検索モーダル。Esc は Modal がこのモーダルだけを閉じ、外側の投稿モーダルまで届かせない -->
{#if animeSearchOpen}
	<Modal onclose={closeAnimeSearch} labelledby="composer-anime-search-title">
		<div class="anime-search-modal mobile-full-sheet">
			<ModalHeader id="composer-anime-search-title" title="アニメを選択" onclose={closeAnimeSearch} />
			<input
				type="search"
				class="anime-search-input"
				placeholder="タイトルで検索…"
				bind:value={animeQuery}
				oninput={handleAnimeQueryInput}
				aria-label="アニメタイトルで検索"
			>
			<div class="anime-search-results" aria-live="polite" aria-busy={animeSearching}>
				{#if animeSearching}
					<p class="anime-search-empty">検索中…</p>
				{:else if animeQuery.trim().length > 0 && animeResults.length === 0}
					<p class="anime-search-empty">見つかりませんでした</p>
				{:else}
					{#each animeResults as anime}
						<AnimeRow
							coverUrl={anime.cover_url}
							title={anime.title}
							meta={animePickMeta(anime)}
							onclick={() => selectAnime(anime)}
						/>
					{/each}
				{/if}
			</div>
		</div>
	</Modal>
{/if}

<!-- CW（ネタバレ）作品検索モーダル -->
{#if cwSearchOpen}
	<Modal onclose={closeCwSearch} labelledby="composer-cw-search-title">
		<div class="anime-search-modal mobile-full-sheet">
			<ModalHeader id="composer-cw-search-title" title="ネタバレ作品を選択" onclose={closeCwSearch} />
			<input
				type="search"
				class="anime-search-input"
				placeholder="作品名で検索…"
				bind:this={cwInputEl}
				bind:value={cwQuery}
				oninput={handleCwQueryInput}
			>
			<div class="anime-search-results">
				{#if cwSearching}
					<p class="anime-search-empty">検索中…</p>
				{:else if cwQuery.trim().length > 0 && cwResults.length === 0}
					<p class="anime-search-empty">見つかりませんでした</p>
				{:else}
					{#each cwQuery.trim() ? cwResults : watchingAnime as anime}
						<AnimeRow
							coverUrl={anime.cover_url}
							title={anime.title}
							meta={animePickMeta(anime)}
							onclick={() => selectCwAnime(anime)}
						/>
					{/each}
				{/if}
			</div>
		</div>
	</Modal>
{/if}

<!-- ルーム選択（放送中の話・作品を探して話数・特番・作品ルーム） -->
{#if roomModalOpen}
	<ComposerRoomPicker onselect={selectRoom} onclose={closeRoomModal} />
{/if}

<style>
/* 付けた作品・ネタバレ・ルームのタグ。色では分けず、ボタンと同じ記号で見分ける */
.composer-chip {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	max-width: 100%;
	padding: 4px 12px;
	border: 1px solid var(--color-border);
	border-radius: 999px;
	corner-shape: round;
	color: var(--color-text);
	font-size: 14px;
	font-weight: 600;
	line-height: 1.25;
}
.composer-chip-remove {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 20px;
	height: 20px;
	margin-right: -4px;
	padding: 0;
	border: 0;
	border-radius: 999px;
	corner-shape: round;
	background: transparent;
	color: var(--color-text-muted);
	cursor: pointer;
}
.composer-chip-remove:hover {
	background: var(--color-surface-hover);
	color: var(--color-text);
}
.compact-composer {
	padding: 14px;
	margin: 0 0 12px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	background: var(--color-surface);
	box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
	transition:
		border-color 0.15s,
		box-shadow 0.15s;
}
.compact-composer .composer-body {
	align-items: flex-start;
	gap: 10px;
}
.compact-composer .composer-body :global(.avatar) {
	width: 28px;
	height: 28px;
	margin-top: 5px;
}
.compact-composer .composer-form {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	column-gap: 8px;
	align-items: start;
}
/* ボタンを外に出したときは、右の列を作らない */
.compact-composer .composer-form--external {
	grid-template-columns: minmax(0, 1fr);
}
.compact-composer .composer-form > :not(.composer-input):not(.composer-footer) {
	grid-column: 1 / -1;
}
.composer-input {
	position: relative;
	grid-column: 1;
	grid-row: 1;
}
.compact-composer .composer-textarea {
	display: block;
	min-height: 96px;
	max-height: 280px;
	padding: 6px 0;
	line-height: 26px;
	font-size: 16px;
	overflow-y: auto;
}
.compact-composer:focus-within {
	border-color: var(--color-accent);
	box-shadow: 0 2px 8px color-mix(in srgb, var(--color-accent) 18%, transparent);
}
.compact-composer .composer-footer {
	grid-column: 2;
	grid-row: 1;
	position: relative;
	border: 0;
	padding: 0;
	margin: 0;
	gap: 6px;
}
.compact-composer .composer-footer .btn {
	min-height: 36px;
	padding: 6px 14px;
	font-size: 13px;
}
.composer-tools {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin-top: 6px;
}
/* 送信のキーの案内。指で操作する端末（キーボードが無い）では出さない */
.composer-key-hint {
	display: none;
}
@media (hover: hover) and (pointer: fine) {
	.composer-key-hint {
		display: block;
		align-self: center;
		margin-left: auto;
		padding-right: 2px;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		white-space: nowrap;
	}
}
.composer-tool-tile {
	/* アイコンだけだと意味が伝わりにくい（スマホはホバーの説明も出ない）ので、短い文字を添える（#437） */
	display: inline-flex;
	align-items: center;
	gap: 4px;
	height: 32px;
	padding: 0 8px;
	font-size: 12px;
	font-weight: 600;
	border: 0;
	border-radius: var(--radius-sm);
	background: transparent;
	color: var(--color-text-muted);
	cursor: pointer;
	transition:
		background 0.15s,
		color 0.15s;
}
.composer-tool-tile > span:not(.composer-tool-label) {
	width: 18px;
	height: 18px;
	flex-shrink: 0;
}
.composer-tool-label {
	white-space: nowrap;
}
/* スマホ幅ではアバターの横の狭い幅に4つ並べるので、余白とアイコンを詰めて1行に収める */
@media (max-width: 480px) {
	.composer-tools {
		gap: 2px;
	}
	.composer-tool-tile {
		gap: 3px;
		padding: 0 4px;
	}
	.composer-tool-tile > span:not(.composer-tool-label) {
		width: 16px;
		height: 16px;
	}
}
.composer-tool-tile:hover:not(:disabled),
.composer-tool-tile:focus-visible {
	background: var(--accent-muted);
	color: var(--color-accent);
}
.composer-tool-tile.active {
	color: var(--color-accent);
}
.composer-tool-tile:disabled {
	opacity: 0.5;
	cursor: not-allowed;
}

.mention-dropdown {
	position: absolute;
	top: 100%;
	left: 0;
	right: 0;
	background: var(--color-surface);
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
	z-index: 50;
	max-height: 200px;
	overflow-y: auto;
}
.mention-dropdown-item {
	display: flex;
	align-items: center;
	gap: 8px;
	width: 100%;
	padding: 8px 12px;
	background: none;
	border: none;
	cursor: pointer;
	text-align: left;
	color: inherit;
}
.mention-dropdown-item:hover,
.mention-dropdown-item[aria-selected="true"] {
	background: var(--color-surface-hover);
}
.composer-draft-discard {
	background: none;
	border: none;
	padding: 4px 6px;
	font-size: 0.8rem;
	color: var(--color-text-muted);
	cursor: pointer;
	border-radius: var(--radius-sm);
}
.composer-draft-discard:hover {
	color: var(--color-text);
	background: var(--color-surface-hover);
}
.mention-dropdown-username {
	font-weight: 600;
	font-size: 0.9rem;
	color: var(--color-accent);
}
.mention-dropdown-displayname {
	font-size: 0.8rem;
	color: var(--color-text-muted);
}
.composer-exchange-preview {
	position: relative;
	margin-top: 10px;
	padding: 10px;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	background: var(--color-bg);
}
.composer-collection-preview,
.composer-anime-preview {
	position: relative;
}
/* ✕と題名が重ならないよう、カードの右に✕の分を空ける */
.composer-anime-preview :global(.anime-quote-card) {
	padding-right: 40px;
}
.composer-anime-preview .composer-anime-remove,
.composer-collection-preview .composer-anime-remove,
.composer-exchange-preview .composer-anime-remove {
	position: absolute;
	top: 8px;
	right: 8px;
	z-index: 1;
}
</style>
