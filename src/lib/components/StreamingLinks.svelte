<script lang="ts">
import abema from "#lib/assets/streaming/abema.webp";
import bandaiChannel from "#lib/assets/streaming/bandai-channel.webp";
import danime from "#lib/assets/streaming/danime.webp";
import netflix from "#lib/assets/streaming/netflix.webp";
import niconico from "#lib/assets/streaming/niconico.webp";
import primeVideo from "#lib/assets/streaming/prime-video.webp";
import type { StreamingLink, StreamingServiceKey } from "#lib/streaming-services.ts";

type Props = { links: StreamingLink[] };

let { links }: Props = $props();

// 各社のロゴは色も形も変えない。ロゴを使えなくなったサービスは null にすると、名前の文字リンクに戻る。
// inset は、余白なしで切り抜かれている記号だけの画像に付ける（枠に触れないように）
const LOGOS: Record<StreamingServiceKey, { src: string; inset?: boolean } | null> = {
	danime: { src: danime },
	abema: { src: abema },
	prime_video: { src: primeVideo },
	netflix: { src: netflix },
	bandai_channel: { src: bandaiChannel },
	niconico_channel: { src: niconico, inset: true },
};
</script>

<ul class="streaming-links">
	{#each links as link (link.service)}
		{@const logo = LOGOS[link.service]}
		<li>
			<a
				href={link.url}
				target="_blank"
				rel="noopener noreferrer"
				class={logo ? "streaming-logo" : "streaming-text"}
				title={link.label}
				aria-label="{link.label}（新しいタブで開く）"
			>
				{#if logo}
					<img src={logo.src} alt="" width="40" height="40" class:inset={logo.inset}>
				{:else}
					{link.label}
					<span class="i-lucide-arrow-up-right" aria-hidden="true"></span>
				{/if}
			</a>
		</li>
	{/each}
</ul>

<style>
.streaming-links {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
	margin: 0;
	padding: 0;
	list-style: none;
}
.streaming-logo {
	display: block;
	box-sizing: border-box;
	width: 40px;
	height: 40px;
	overflow: hidden;
	border: 1px solid var(--color-border);
	border-radius: var(--radius-sm);
	/* 背景が透明なロゴ（ニコニコ・Netflix）を変えずに見せるため、ダークテーマでも白い面に置く */
	background: #fff;
}
.streaming-logo:hover,
.streaming-logo:focus-visible {
	border-color: var(--color-border-hover);
}
.streaming-logo img {
	box-sizing: border-box;
	display: block;
	width: 100%;
	height: 100%;
	object-fit: contain;
}
.streaming-logo img.inset {
	padding: 5px;
}
.streaming-text {
	display: inline-flex;
	align-items: center;
	gap: 2px;
	min-height: 40px;
	color: var(--color-text-muted);
	font-size: var(--text-sm);
	text-underline-offset: 3px;
}
</style>
