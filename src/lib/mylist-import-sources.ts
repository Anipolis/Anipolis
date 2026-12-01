// マイリストを読み込む元（#358）。/settings/mylist-data で選び、/settings/mylist-data/{id} で読み込む

export type MylistImportSource = "mal" | "anilist" | "csv";

export const MYLIST_IMPORT_SOURCES: { id: MylistImportSource; title: string }[] = [
	{ id: "mal", title: "MyAnimeList から読み込む" },
	{ id: "anilist", title: "AniList から読み込む" },
	{ id: "csv", title: "Anipolis の CSV から読み込む" },
];

export function findMylistImportSource(id: string) {
	return MYLIST_IMPORT_SOURCES.find((source) => source.id === id) ?? null;
}
