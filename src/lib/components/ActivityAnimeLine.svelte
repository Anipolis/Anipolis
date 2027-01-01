<script lang="ts">
import { coverThumbFallback, coverThumbSrc } from "#lib/cover-image.ts";

/**
 * 出来事の行（アクティビティ・通知）の下に出す、作品の1行。60px の表紙・作品名・その下の1行。
 * 枠は付けない（投稿に付けた作品のカードとは別の形）。
 * リンクにするのは置く側（押せる範囲の決め方が場所ごとに違うため）
 */
let {
	title,
	coverUrl,
	note = "",
	score = null,
	scoreMine = false,
}: {
	title: string;
	coverUrl: string | null | undefined;
	/** 作品名の下に出す薄い文字（「を見終わった」「TV・2026年春」など） */
	note?: string;
	/** そのときのスコア（付けていなければ null） */
	score?: number | null;
	/** 自分のスコアなら青、他の人のスコアは黄色 */
	scoreMine?: boolean;
} = $props();
</script>

<span class="activity-anime-line">
	<span class="activity-anime-cover">
		{#if coverUrl}
			<img src={coverThumbSrc(coverUrl)} {@attach coverThumbFallback(coverUrl)} alt="" loading="lazy">
		{/if}
	</span>
	<span class="activity-anime-text">
		<span class="activity-anime-title">{title}</span>
		{#if note || score != null}
			<span class="activity-anime-sub">
				{#if note}
					<span class="activity-anime-note">{note}</span>
				{/if}
				{#if score != null}
					<span
						class="activity-score"
						class:activity-score--mine={scoreMine}
						role="img"
						aria-label="スコア {score}"
						>★ {score}</span
					>
				{/if}
			</span>
		{/if}
	</span>
</span>

<style>
.activity-anime-line {
	display: flex;
	flex: 1;
	align-items: center;
	gap: 10px;
	min-width: 0;
}
/* コレクションを共有したカードのカバーと同じ大きさ（60px） */
.activity-anime-cover {
	display: block;
	flex-shrink: 0;
	width: 60px;
	aspect-ratio: 400 / 566;
	overflow: hidden;
	border-radius: var(--radius-xs);
	background: var(--color-bg-card);
}
.activity-anime-cover img {
	display: block;
	width: 100%;
	height: 100%;
	object-fit: cover;
}
.activity-anime-text {
	display: flex;
	flex-direction: column;
	gap: 2px;
	min-width: 0;
}
.activity-anime-title {
	overflow: hidden;
	font-size: 13px;
	font-weight: 600;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.activity-anime-sub {
	display: flex;
	gap: 6px;
	align-items: baseline;
	min-width: 0;
	font-size: 12px;
}
.activity-anime-note {
	overflow: hidden;
	color: var(--color-text-muted);
	text-overflow: ellipsis;
	white-space: nowrap;
}
.activity-score {
	flex-shrink: 0;
	color: var(--status-score);
	font-weight: 700;
}
/* 自分のスコアは青（一覧カードと同じ「自分のもの」の色）。他の人のスコアは黄色 */
.activity-score--mine {
	color: var(--color-accent);
}
</style>
