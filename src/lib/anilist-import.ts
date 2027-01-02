// AniList のマイリストを読み込む（ユーザー名だけで、公開している作品を取る）。
// AniList の API はどのサイトからも呼べるので、利用者のブラウザから直接取り、
// 作品の行（MAL の ID で突き合わせる）にして /api/mylist/import へ送る。
// トークンや OAuth は使わない（管理の手間を増やさない）。そのため非公開にした作品は取れない。

import type { AnimeStatus } from "#lib/types.ts";

export const ANILIST_ENDPOINT = "https://graphql.anilist.co";

/** 1 回の問い合わせで返してもらう件数（AniList の上限は 500） */
const PER_CHUNK = 500;
/** 取りに行く回数の上限（500 件 × 20 = 1 万件。読み込める件数の上限と同じ） */
const MAX_CHUNKS = 20;

/** AniList のユーザー名は英数字（2〜20 文字）。それ以外は問い合わせる前に弾く */
const USERNAME_PATTERN = /^[A-Za-z0-9_-]{2,20}$/;

const QUERY = `query ($userName: String, $chunk: Int, $perChunk: Int) {
  MediaListCollection(userName: $userName, type: ANIME, chunk: $chunk, perChunk: $perChunk, forceSingleCompletedList: true) {
    hasNextChunk
    lists {
      entries {
        status
        score(format: POINT_10)
        progress
        repeat
        startedAt { year month day }
        completedAt { year month day }
        media { id idMal title { native romaji } }
      }
    }
  }
}`;

interface FuzzyDate {
	year: number | null;
	month: number | null;
	day: number | null;
}

export interface AnilistEntry {
	status: string | null;
	score: number | null;
	progress: number | null;
	/** 見返した回数（初回は数えない） */
	repeat: number | null;
	startedAt: FuzzyDate | null;
	completedAt: FuzzyDate | null;
	media: { id: number; idMal: number | null; title: { native: string | null; romaji: string | null } | null };
}

/** /api/mylist/import に送る行。検証はサーバーで行う（MAL の ID が無い行は「読めなかった行」になる） */
export interface AnilistTransferRow {
	malId: number | null;
	title: string;
	status: AnimeStatus | null;
	score: number | null;
	progress: number;
	startedOn: string | null;
	finishedOn: string | null;
	rewatchCount: number | null;
}

// REPEATING（見返している）は Anipolis では「視聴中」
const ANILIST_STATUS: Record<string, AnimeStatus> = {
	CURRENT: "watching",
	REPEATING: "watching",
	COMPLETED: "completed",
	PAUSED: "on_hold",
	DROPPED: "dropped",
	PLANNING: "plan_to_watch",
};

/** username は入力したユーザー名が原因（欄の下に出す）、other は通信などそれ以外 */
export class AnilistImportError extends Error {
	constructor(
		message: string,
		readonly kind: "username" | "other" = "other",
	) {
		super(message);
	}
}

export function isValidAnilistUsername(value: string): boolean {
	return USERNAME_PATTERN.test(value);
}

const PROFILE_URL_PATTERN = /^(?:https?:\/\/)?(?:www\.)?anilist\.co\/user\/([^/?#\s]+)/i;

/**
 * 入力欄の値からユーザー名だけを取り出す。前後の空白、先頭の @、
 * プロフィールの URL（https://anilist.co/user/名前/animelist など）を貼られても名前にする
 */
export function normalizeAnilistUsername(value: string): string {
	const text = value.trim();
	const fromUrl = PROFILE_URL_PATTERN.exec(text)?.[1];
	if (fromUrl) {
		try {
			return decodeURIComponent(fromUrl);
		} catch {
			return fromUrl;
		}
	}
	return text.replace(/^@+/, "");
}

/** 年月日がそろっている日付だけを "YYYY-MM-DD" にする（年だけ・年月だけは捨てる） */
export function fuzzyDateToIso(date: FuzzyDate | null): string | null {
	if (!date?.year || !date.month || !date.day) return null;
	return `${String(date.year).padStart(4, "0")}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

export function anilistEntryToRow(entry: AnilistEntry): AnilistTransferRow {
	return {
		malId: entry.media.idMal ?? null,
		title: entry.media.title?.native ?? entry.media.title?.romaji ?? `AniList ${entry.media.id}`,
		status: ANILIST_STATUS[entry.status ?? ""] ?? null,
		// POINT_10 は 0〜10 の整数。0 は「付けていない」
		score: entry.score && entry.score > 0 ? entry.score : null,
		progress: entry.progress ?? 0,
		startedOn: fuzzyDateToIso(entry.startedAt),
		finishedOn: fuzzyDateToIso(entry.completedAt),
		rewatchCount: entry.repeat ?? null,
	};
}

interface CollectionResponse {
	data?: { MediaListCollection: { hasNextChunk: boolean; lists: { entries: AnilistEntry[] }[] } | null } | null;
	errors?: { message?: string; status?: number }[];
}

function toError(status: number, body: CollectionResponse | null): AnilistImportError {
	const first = body?.errors?.[0];
	const code = first?.status ?? status;
	if (code === 404) return new AnilistImportError("AniList にそのユーザー名が見つかりませんでした", "username");
	if (code === 429) {
		return new AnilistImportError("AniList が混み合っています。1分ほど待ってからもう一度お試しください");
	}
	if (/private/i.test(first?.message ?? "")) {
		return new AnilistImportError("このユーザーのリストは AniList で非公開になっています", "username");
	}
	return new AnilistImportError("AniList からリストを取得できませんでした");
}

/**
 * AniList から公開しているマイリストを取る。同じ作品がカスタムリストにも入っていることがあるので、
 * AniList の作品 ID で重ねない
 */
export async function fetchAnilistRows(userName: string, fetchFn: typeof fetch = fetch): Promise<AnilistTransferRow[]> {
	if (!isValidAnilistUsername(userName)) {
		throw new AnilistImportError("AniList のユーザー名を確かめてください", "username");
	}
	const byMediaId = new Map<number, AnilistTransferRow>();
	for (let chunk = 1; chunk <= MAX_CHUNKS; chunk++) {
		let response: Response;
		try {
			response = await fetchFn(ANILIST_ENDPOINT, {
				method: "POST",
				headers: { "Content-Type": "application/json", Accept: "application/json" },
				body: JSON.stringify({ query: QUERY, variables: { userName, chunk, perChunk: PER_CHUNK } }),
			});
		} catch {
			throw new AnilistImportError("AniList に接続できませんでした。もう一度お試しください");
		}
		const body = (await response.json().catch(() => null)) as CollectionResponse | null;
		const collection = body?.data?.MediaListCollection;
		if (!response.ok || body?.errors?.length || !collection) {
			throw toError(response.status, body);
		}
		for (const list of collection.lists) {
			for (const entry of list.entries) byMediaId.set(entry.media.id, anilistEntryToRow(entry));
		}
		if (!collection.hasNextChunk) break;
	}
	return [...byMediaId.values()];
}
