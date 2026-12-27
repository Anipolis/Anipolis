<script lang="ts">
// アニメボトルを表す記号。lucide の bottle-wine を 45° 傾けた形（流れていくびん）。
// サイドバー・通知で同じ形にする（docs/ux-guidelines.md「アニメボトル」）
interface Props {
	size?: number;
}

let { size = 22 }: Props = $props();
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	<g transform="rotate(45 12 12)">
		<path
			d="M10 3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2a6 6 0 0 0 1.2 3.6l.6.8A6 6 0 0 1 17 13v8a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1v-8a6 6 0 0 1 1.2-3.6l.6-.8A6 6 0 0 0 10 5z"
		/>
		<path d="M17 13h-4a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h4" />
	</g>
</svg>
