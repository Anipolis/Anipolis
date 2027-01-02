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

/** 投稿を探す期間。最初の選択肢（すべて）は URL に付けない */
export const SEARCH_PERIODS = ["all", "day", "week", "month", "year"] as const;
export type SearchPeriod = (typeof SEARCH_PERIODS)[number];

export const SEARCH_PERIOD_LABELS: Record<SearchPeriod, string> = {
	all: "全期間",
	day: "24時間以内",
	week: "1週間以内",
	month: "1か月以内",
	year: "1年以内",
};

const PERIOD_DAYS: Record<Exclude<SearchPeriod, "all">, number> = { day: 1, week: 7, month: 30, year: 365 };

/**
 * 投稿のタブ（関連度順・最新・画像）の絞り込み。URL の period と spoiler で持つ（共有・「戻る」でも同じ結果になる）。
 * アニメ・アカウントのタブには効かないが、投稿のタブへ戻ったときのために URL には残す
 */
export type SearchFilters = {
	period: SearchPeriod;
	/** ネタバレ指定（CW）付きの投稿も出す。本文は隠したまま出す */
	spoilers: boolean;
};

export const DEFAULT_SEARCH_FILTERS: SearchFilters = { period: "all", spoilers: false };

export function parseSearchFilters(params: URLSearchParams): SearchFilters {
	return {
		period: SEARCH_PERIODS.find((period) => period === params.get("period")) ?? "all",
		spoilers: params.get("spoiler") === "1",
	};
}

/** 絞り込みの URL の値。ふだんの値は入れない */
export function searchFilterParams(filters: SearchFilters): Record<string, string> {
	return {
		...(filters.period === "all" ? {} : { period: filters.period }),
		...(filters.spoilers ? { spoiler: "1" } : {}),
	};
}

/** その期間の始まり（ISO 形式）。すべての期間なら null */
export function searchPeriodStart(period: SearchPeriod, now: Date): string | null {
	if (period === "all") return null;
	return new Date(now.getTime() - PERIOD_DAYS[period] * 24 * 60 * 60 * 1000).toISOString();
}

/** タブの URL。検索語と絞り込みは残し、続きの目印（before / before_id）は持ち越さない */
export function searchTabHref(query: string, tab: SearchTab, filters: SearchFilters = DEFAULT_SEARCH_FILTERS): string {
	const params = new URLSearchParams({ q: query });
	if (tab !== DEFAULT_SEARCH_TAB) params.set("tab", tab);
	for (const [key, value] of Object.entries(searchFilterParams(filters))) params.set(key, value);
	return `/search?${params.toString()}`;
}
