<script lang="ts">
// 作品を表す記号（lucide の film と同じ形）。i-lucide-film と見た目をそろえる（docs/ux-guidelines.md「記号の意味」）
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
	<rect width="18" height="18" x="3" y="3" rx="2" />
	<path d="M7 3v18M3 7.5h4M3 12h18M3 16.5h4M17 3v18m0-13.5h4m-4 9h4" />
</svg>
