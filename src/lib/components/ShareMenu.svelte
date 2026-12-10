<script lang="ts">
import { canonicalUrl, shareText, toAbsoluteUrl, xIntentUrl } from "#lib/seo.ts";
import { page } from "$app/state";

/**
 * 共有の入口（#271）。スマホなど端末の共有シートが使えるときはそれを開き、
 * 使えないとき（PC）は「リンクをコピー」「X でポスト」のメニューを出す。
 *
 * - url: 共有するページ。省略時は今のページ（クエリと # を除く）
 * - title: 共有文の題名（「… - Anipolis」の形にそろえる）
 * - variant: "button" は枠つきのボタン、"icon" は "button" と同じ記号だけの丸いボタン、
 *   "quiet" は投稿の操作（返信・リポストなど）と同じ、枠のない記号だけのボタン（名前は aria-label で伝える）
 */
let {
	url = null,
	title,
	label = "共有",
	variant = "button",
	placement = "below",
}: {
	url?: string | null;
	title: string;
	label?: string;
	variant?: "quiet" | "button" | "icon";
	placement?: "below" | "above";
} = $props();

let open = $state(false);
let copied = $state(false);
let copyTimer: ReturnType<typeof setTimeout> | null = null;

const shareUrl = $derived(url ? toAbsoluteUrl(url, page.url.origin) : canonicalUrl(page.url));
const text = $derived(shareText(title));

function prefersNativeShare(): boolean {
	// PC の Chrome / Edge にも navigator.share はあるが、OS の共有画面は使いにくいので
	// 指で操作する端末だけ共有シートにする
	return (
		typeof navigator.share === "function" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia("(pointer: coarse)").matches
	);
}

async function handleClick() {
	if (prefersNativeShare()) {
		try {
			await navigator.share({ title: text, url: shareUrl });
			return;
		} catch (error) {
			// 共有シートを閉じただけ（AbortError）なら何もしない。それ以外はメニューで続ける
			if (error instanceof DOMException && error.name === "AbortError") return;
		}
	}
	open = !open;
}

async function copyLink() {
	try {
		await navigator.clipboard.writeText(shareUrl);
		copied = true;
		if (copyTimer) clearTimeout(copyTimer);
		copyTimer = setTimeout(() => {
			copied = false;
			open = false;
		}, 1200);
	} catch {
		// クリップボードが使えない環境（http や権限なし）では、選んでコピーしてもらう
		window.prompt("このリンクをコピーしてください", shareUrl);
		open = false;
	}
}

function close() {
	open = false;
}

function handleKeydown(event: KeyboardEvent) {
	if (open && event.key === "Escape") close();
}
</script>

<svelte:window onkeydown={handleKeydown} />

<span class="share-menu">
	<button
		type="button"
		class={variant === "quiet"
			? "share-menu-trigger--quiet"
			: variant === "icon"
				? "btn btn-secondary share-menu-trigger share-menu-trigger--icon"
				: "btn btn-secondary share-menu-trigger"}
		aria-haspopup="menu"
		aria-expanded={open}
		aria-label={variant === "button" ? undefined : label}
		title={variant === "button" ? undefined : label}
		onclick={handleClick}
	>
		<span class="i-lucide-share-2" aria-hidden="true"></span>
		{#if variant === "button"}
			{label}
		{/if}
	</button>

	{#if open}
		<button type="button" class="share-menu-backdrop" aria-label="共有メニューを閉じる" onclick={close}></button>
		<div class="share-menu-dropdown" class:share-menu-dropdown--above={placement === "above"} role="menu">
			<button type="button" class="share-menu-item" role="menuitem" onclick={copyLink}>
				<span class={copied ? "i-lucide-check" : "i-lucide-link"} aria-hidden="true"></span>
				{copied ? "コピーしました" : "リンクをコピー"}
			</button>
			<a
				class="share-menu-item"
				role="menuitem"
				href={xIntentUrl(text, shareUrl)}
				target="_blank"
				rel="noopener noreferrer"
				onclick={close}
			>
				<span class="i-lucide-send" aria-hidden="true"></span>
				X でポスト
			</a>
		</div>
	{/if}
</span>

<style>
.share-menu {
	position: relative;
	display: inline-flex;
}

.share-menu-trigger {
	display: inline-flex;
	align-items: center;
	gap: 6px;
}

/* 記号だけのボタンは円にし、指で押せる 40px 四方にする（ux-guidelines「ボタンとタグの形」「スマホの余白と大きさ」） */
.share-menu-trigger--icon {
	justify-content: center;
	width: 40px;
	height: 40px;
	padding: 0;
	border-radius: 50%;
	corner-shape: round;
}

.share-menu-trigger--icon [class^="i-lucide"] {
	width: 18px;
	height: 18px;
}

.share-menu-trigger--quiet {
	display: grid;
	place-items: center;
	width: 32px;
	height: 32px;
	padding: 0;
	border: 0;
	border-radius: var(--radius-sm);
	background: none;
	color: var(--color-text-muted);
	cursor: pointer;
}

.share-menu-trigger--quiet:hover {
	color: var(--color-accent);
	background: var(--accent-muted);
}

.share-menu-trigger--quiet [class^="i-lucide"] {
	width: 15px;
	height: 15px;
}

@media (max-width: 960px) {
	.share-menu-trigger--quiet {
		width: 40px;
		height: 40px;
	}
}

.share-menu-backdrop {
	position: fixed;
	inset: 0;
	z-index: 100;
	background: transparent;
	border: none;
	cursor: default;
}

.share-menu-dropdown {
	position: absolute;
	top: calc(100% + 6px);
	right: 0;
	z-index: 101;
	min-width: 180px;
	background: var(--color-bg-card);
	border: 1px solid var(--color-border);
	border-radius: var(--radius);
	box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
	overflow: hidden;
}

.share-menu-dropdown--above {
	top: auto;
	bottom: calc(100% + 6px);
}

.share-menu-item {
	display: flex;
	align-items: center;
	gap: 10px;
	width: 100%;
	padding: 11px 16px;
	background: none;
	border: none;
	color: var(--color-text);
	font-size: 14px;
	font-family: inherit;
	text-align: left;
	text-decoration: none;
	cursor: pointer;
}

.share-menu-item:hover,
.share-menu-item:focus-visible {
	background: var(--color-bg-hover);
}

.share-menu-item + .share-menu-item {
	border-top: 1px solid var(--color-border);
}
</style>
