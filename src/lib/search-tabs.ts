/**
 * 全体検索のタブ。投稿（関連度順・最新・画像）、アニメ、アカウントを別々のタブで出す。
 * 1つの画面に混ぜない（作品とアカウントを上に並べると、投稿が下に押し出されて見づらい）。
 * URL は /search?q=…&tab=…。最初のタブ（関連度順）は tab を付けない。
 * 画面とサーバーの両方で使うので #lib/server に置かない。
 */
export const SEARCH_TABS = ["top", "latest", "anime", "accounts", "images"] as const;
export type SearchTab = (typeof SEARCH_TABS)[number];
export const DEFAULT_SEARCH_TAB: SearchTab = "top";

export const SEARCH_TAB_LABELS: Record<SearchTab, string> = {
	top: "関連度順",
	latest: "最新",
	anime: "アニメ",
	accounts: "アカウント",
	images: "画像",
};

/** URL の tab を読む。無い・知らない値は最初のタブ */
export function parseSearchTab(value: string | null | undefined): SearchTab {
	return SEARCH_TABS.find((tab) => tab === value) ?? DEFAULT_SEARCH_TAB;
}

/** タブの URL。検索語は残し、続きの目印（before / before_id）は持ち越さない */
export function searchTabHref(query: string, tab: SearchTab): string {
	const params = new URLSearchParams({ q: query });
	if (tab !== DEFAULT_SEARCH_TAB) params.set("tab", tab);
	return `/search?${params.toString()}`;
}
