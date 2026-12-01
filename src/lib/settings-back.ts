// 設定の各ページから戻るときの、設定メニューのカテゴリー（/settings?section=…）。
// 設定の一覧（src/routes/settings/+page.svelte）でページを置いたカテゴリーと同じにする。
// ページを足したらここにも足す（食い違うと別のカテゴリーに戻る。about-section.svelte.test.ts で確かめている）

const SECTION_BY_PATH: [prefix: string, section: string][] = [
	// /settings/account より先に見る
	["/settings/account/password", "login"],
	["/settings/passkeys", "login"],
	["/settings/security", "login"],
	["/settings/account", "account"],
	["/settings/invites", "account"],
	["/settings/mylist-data", "account"],
	["/settings/follow-requests", "visibility"],
	["/settings/mutes", "mute"],
	["/settings/blocks", "mute"],
	["/settings/rooms", "notify"],
];

/** 設定のページの URL から、戻り先（設定メニューのカテゴリー）を決める。当てはまらなければ公開範囲 */
export function settingsBackHref(pathname: string): string {
	const match = SECTION_BY_PATH.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`));
	return `/settings?section=${match?.[1] ?? "visibility"}`;
}
