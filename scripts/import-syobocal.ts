import { createHash } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { XMLParser } from "fast-xml-parser";
import {
	ANIME_CATALOG_SEASON_SOURCES,
	type AnimeCatalogSeasonSource,
	collectAnimeCatalogSeasonMalIds,
} from "../src/lib/anime-catalog-season.ts";
import {
	findSyobocalOfficialSiteUrl,
	findSyobocalOfficialXUrl,
	findSyobocalWikipediaArticleLinks,
	findSyobocalWikipediaKeywordLinks,
	inferSyobocalOfficialSiteUrl,
	kanaFoldTitle,
	latinFoldTitle,
	matchSyobocalTitlesByReading,
	matchSyobocalTitlesExactly,
	normalizeSyobocalTitle,
	parseSyobocalLinks,
	type SyobocalWikipediaArticleLink,
} from "../src/lib/syobocal.ts";
import {
	confirmedFinalEpisodeCount,
	detectEpisodeAnomaliesByGroup,
	type EpisodeAnomaly,
	episodeAnomalyKey,
	isAppliedEpisodeAnomaly,
	parseEpisodeCount,
} from "../src/lib/syobocal-episodes.ts";
import { removeLobbyLeftoverSessions } from "../src/lib/syobocal-lobby-leftovers.ts";
import {
	jstBroadcastDate,
	jstBroadcastTimeLabel,
	jstDate,
	rollingSyobocalProgramRange,
	selectPrimarySyobocalPrograms,
} from "../src/lib/syobocal-schedule.ts";

type SeasonName = "winter" | "spring" | "summer" | "fall";
type SourceName = AnimeCatalogSeasonSource | "manual" | "wikidata" | "syobocal";
type MatchMethod =
	| "manual"
	| "wikidata_property"
	| "wikipedia_wikidata"
	| "normalized_title_exact"
	| "reading_title_exact";

type Options = {
	year: number;
	season: SeasonName;
	dryRun: boolean;
	syncPrograms: boolean;
	/**
	 * 放送予定を昨日より前から取り直す（--program-since 2026-10-01 --only-mal 64503,63667）。
	 * 対応表を後から直した作品の、過去の放送枠を埋めるための一回限りの指定。
	 * 範囲内の過去の枠は選び直されるので、ほかの作品を巻き込まないよう --only-mal と一緒にしか使えない
	 */
	programSince?: string;
	onlyMalIds?: number[];
};

type SourceRecord = {
	mal_id: number;
	source: SourceName;
	normalized_data: Record<string, unknown>;
};

type CatalogCandidate = {
	malId: number;
	title: string;
	titleBasis: "verified_source" | "odbl_title_candidate" | "odbl_synonym_candidate";
	firstYear: number | null;
	firstMonth: number | null;
	validFrom: string | null;
	validTo: string | null;
	mediaType: string | null;
};

type SyobocalTitle = {
	tid: number;
	lastUpdate: string | null;
	title: string;
	titleYomi: string | null;
	category: number | null;
	firstYear: number | null;
	firstMonth: number | null;
	firstEndYear: number | null;
	firstEndMonth: number | null;
	firstChannel: string | null;
	comment: string;
	links: { name: string; url: string }[];
	wikipediaLinks: SyobocalWikipediaArticleLink[];
	officialSiteUrl: string | null;
	/** 「公式」ラベルが無いときの推定（会社名ラベルの作品ページ）。officialSiteUrl があれば null */
	officialSiteUrlInferred: string | null;
	officialXUrl: string | null;
	raw: Record<string, unknown>;
};

type SyobocalChannel = {
	chid: number;
	lastUpdate: string | null;
	name: string;
	epgName: string | null;
	channelGroupId: number | null;
	channelNumber: number | null;
	siteUrl: string | null;
	epgUrl: string | null;
	raw: Record<string, unknown>;
};

type SyobocalProgram = {
	pid: number;
	tid: number;
	chid: number;
	lastUpdate: string | null;
	startsAt: string;
	endsAt: string;
	startOffsetSeconds: number;
	episodeNumber: number | null;
	subtitle: string | null;
	programComment: string | null;
	flags: number;
	deleted: boolean;
	warning: boolean;
	revision: number;
	raw: Record<string, unknown>;
};

type ManualMapping = {
	mal_id: number;
	tid: number;
	use_for_title?: boolean;
	valid_from?: string;
	valid_to?: string;
	note?: string;
};

type ExistingMapping = {
	external_key: string;
	mal_id: number;
	match_method: MatchMethod;
	match_status: "candidate" | "confirmed" | "rejected";
	is_primary: boolean;
	use_for_title: boolean;
	valid_from: string | null;
	valid_to: string | null;
	evidence: Record<string, unknown>;
	source_url: string;
	source_version: string | null;
};

type MappingProposal = {
	malId: number;
	tid: number;
	method: MatchMethod;
	selectionPriority: number;
	useForTitle: boolean;
	validFrom: string | null;
	validTo: string | null;
	evidence: Record<string, unknown>;
	sourceUrl: string;
	sourceVersion: string | null;
};

const VALID_SEASONS = new Set<SeasonName>(["winter", "spring", "summer", "fall"]);
const DATABASE_BATCH_SIZE = 100;
const WIKIDATA_BATCH_SIZE = 100;
// Catalog-wide program sync queries ~1,800 TIDs; large batches with a gentle
// interval keep the request count low enough for Syobocal's rate limit.
const PROGRAM_TID_BATCH_SIZE = 100;
const SYOBOCAL_ENDPOINT = "https://cal.syoboi.jp/db.php";
const JAPANESE_WIKIPEDIA_ENDPOINT = "https://ja.wikipedia.org/w/api.php";
const WIKIDATA_ENDPOINT = "https://query.wikidata.org/sparql";
const USER_AGENT = "Anipolis/1.0 (https://github.com/Anipolis/Anipolis)";
const CACHE_DIR = ".syobocal-import-cache";
const MANUAL_MAPPING_PATH = "scripts/data/syobocal-manual-mappings.json";
const xmlParser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: false });

function parseArgs(argv: string[]): Options {
	const options: Partial<Options> & Pick<Options, "dryRun" | "syncPrograms"> = {
		dryRun: false,
		syncPrograms: false,
	};
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		const next = argv[index + 1];
		if (arg === "--") continue;
		if (arg === "--dry-run") {
			options.dryRun = true;
			continue;
		}
		if (arg === "--sync-programs") {
			options.syncPrograms = true;
			continue;
		}
		if (arg === "--program-since" && next) {
			if (!/^\d{4}-\d{2}-\d{2}$/.test(next)) throw new Error(`Invalid --program-since: ${next}`);
			options.programSince = next;
			index += 1;
			continue;
		}
		if (arg === "--only-mal" && next) {
			options.onlyMalIds = next.split(",").map((value) => Number.parseInt(value, 10));
			if (options.onlyMalIds.some((value) => !Number.isInteger(value) || value < 1)) {
				throw new Error(`Invalid --only-mal: ${next}`);
			}
			index += 1;
			continue;
		}
		if (arg === "--year" && next) {
			options.year = Number.parseInt(next, 10);
			index += 1;
			continue;
		}
		if (arg === "--season" && next) {
			if (!VALID_SEASONS.has(next as SeasonName)) throw new Error(`Invalid season: ${next}`);
			options.season = next as SeasonName;
			index += 1;
			continue;
		}
		throw new Error(`Unknown argument: ${arg}`);
	}
	if (!Number.isInteger(options.year) || !options.year || options.year < 1900 || !options.season) {
		throw new Error(
			"Usage: pnpm import:syobocal -- --year 2023 --season winter [--dry-run]\n" +
				"   or: pnpm sync:syobocal-programs -- --year 2026 --season summer [--dry-run]",
		);
	}
	if (options.programSince && (!options.syncPrograms || !options.onlyMalIds?.length)) {
		throw new Error("--program-since needs --sync-programs and --only-mal.");
	}
	return {
		year: options.year,
		season: options.season,
		dryRun: options.dryRun,
		syncPrograms: options.syncPrograms,
		...(options.programSince ? { programSince: options.programSince } : {}),
		...(options.onlyMalIds ? { onlyMalIds: options.onlyMalIds } : {}),
	};
}

function getSupabaseClient() {
	const supabaseUrl = process.env["PUBLIC_SUPABASE_URL"] ?? process.env["SUPABASE_URL"];
	const secretKey = process.env["SUPABASE_SECRET_KEY"] ?? process.env["SUPABASE_SERVICE_ROLE_KEY"];
	if (!supabaseUrl || !secretKey) {
		throw new Error(
			"Set PUBLIC_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY).",
		);
	}
	return createClient(supabaseUrl, secretKey, {
		auth: { persistSession: false, autoRefreshToken: false },
	});
}

function sleep(milliseconds: number) {
	return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function asRecord(value: unknown): Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function asArray(value: unknown): unknown[] {
	if (value === undefined || value === null) return [];
	return Array.isArray(value) ? value : [value];
}

function textValue(record: Record<string, unknown>, key: string): string | null {
	const value = record[key];
	if (typeof value === "string") return value.trim() || null;
	if (typeof value === "number") return String(value);
	return null;
}

function integerValue(record: Record<string, unknown>, key: string): number | null {
	const value = textValue(record, key);
	if (!value || !/^-?\d+$/.test(value)) return null;
	const result = Number.parseInt(value, 10);
	return Number.isSafeInteger(result) ? result : null;
}

function booleanIntegerValue(record: Record<string, unknown>, key: string): boolean {
	return (integerValue(record, key) ?? 0) !== 0;
}

function containsJapaneseScript(value: string): boolean {
	return /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(value);
}

function toJstTimestamp(value: string | null): string | null {
	if (!value) return null;
	const parsed = new Date(`${value.replace(" ", "T")}+09:00`);
	return Number.isNaN(parsed.valueOf()) ? null : parsed.toISOString();
}

function dateOnly(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const match = value.match(/^\d{4}-\d{2}-\d{2}/);
	return match?.[0] ?? null;
}

function seasonRange(year: number, season: SeasonName) {
	const startMonths: Record<SeasonName, number> = { winter: 1, spring: 4, summer: 7, fall: 10 };
	const startMonth = startMonths[season];
	const endYear = season === "fall" ? year + 1 : year;
	const endMonth = season === "fall" ? 1 : startMonth + 3;
	return {
		startMonth,
		startDate: `${year}-${String(startMonth).padStart(2, "0")}-01`,
		endDate: `${endYear}-${String(endMonth).padStart(2, "0")}-01`,
	};
}

function monthIndex(year: number, month: number) {
	return year * 12 + month;
}

async function fetchWithRetry(url: URL, accept: string): Promise<Response> {
	let lastError: unknown;
	for (let attempt = 1; attempt <= 4; attempt += 1) {
		try {
			// 応答が返らないままプロセスが無限に待つとリトライにもキャッシュ
			// フォールバックにも到達しないため、1試行ごとに打ち切る
			const response = await fetch(url, {
				headers: { Accept: accept, "User-Agent": USER_AGENT },
				signal: AbortSignal.timeout(60_000),
			});
			if (response.ok) return response;
			if (response.status < 500 && response.status !== 429) {
				// 恒久エラー（400/404等）はリトライしても無駄なので即座に失敗させる。
				// try内でthrowするとcatchに拾われてリトライ対象になってしまう。
				lastError = new Error(`${response.status} ${response.statusText}`);
				break;
			}
			lastError = new Error(`${response.status} ${response.statusText}`);
			// Rate limiting needs a real cool-down, not a sub-second retry.
			if (response.status === 429 && attempt < 4) {
				await sleep(30_000 * attempt);
				continue;
			}
		} catch (error) {
			lastError = error;
		}
		if (attempt < 4) await sleep(500 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250));
	}
	throw lastError instanceof Error ? lastError : new Error("Request failed.");
}

async function readCachedXml(command: string, params: Record<string, string>, cacheName: string): Promise<unknown> {
	const url = new URL(SYOBOCAL_ENDPOINT);
	url.searchParams.set("Command", command);
	for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
	const cachePath = join(CACHE_DIR, cacheName);
	try {
		const response = await fetchWithRetry(url, "application/xml,text/xml");
		const xml = await response.text();
		await mkdir(dirname(cachePath), { recursive: true });
		const temporaryPath = `${cachePath}.tmp`;
		await writeFile(temporaryPath, xml, "utf8");
		await unlink(cachePath).catch(() => undefined);
		await rename(temporaryPath, cachePath);
		return xmlParser.parse(xml);
	} catch (error) {
		try {
			const xml = await readFile(cachePath, "utf8");
			console.warn(`Syobocal request failed; using cache ${cachePath}: ${String(error)}`);
			return xmlParser.parse(xml);
		} catch {
			throw new Error(`Syobocal ${command} failed and no cache is available: ${String(error)}`);
		}
	}
}

function responseItems(payload: unknown, responseKey: string, itemsKey: string, itemKey: string) {
	const response = asRecord(asRecord(payload)[responseKey]);
	// しょぼいはエラーでも HTTP 200 を返す（#596）。応答の形そのものが違う（HTML のエラーページ、
	// 空の本文など）ときは、空の結果として黙って進まず失敗にする。
	if (Object.keys(response).length === 0) {
		throw new Error(`Syobocal response has no <${responseKey}> element.`);
	}
	const result = asRecord(response["Result"]);
	const code = textValue(result, "Code");
	// 404 means "no rows matched" (e.g. a program lookup for titles with no
	// slots in the range), which is a normal empty result, not a failure.
	if (code === "404") return [];
	if (code && code !== "200") throw new Error(`Syobocal returned ${code}: ${textValue(result, "Message") ?? ""}`);
	return asArray(asRecord(response[itemsKey])[itemKey]).map(asRecord);
}

function parseTitle(raw: Record<string, unknown>): SyobocalTitle | null {
	const tid = integerValue(raw, "TID");
	const title = textValue(raw, "Title");
	if (!tid || !title) return null;
	const comment = textValue(raw, "Comment") ?? "";
	const keywords = textValue(raw, "Keywords") ?? "";
	const links = parseSyobocalLinks(comment);
	const officialSiteUrl = findSyobocalOfficialSiteUrl(links);
	const wikipediaLinks = [
		...findSyobocalWikipediaKeywordLinks(keywords),
		...findSyobocalWikipediaArticleLinks(comment),
	].filter(
		(link, index, values) =>
			values.findIndex(
				(candidate) =>
					candidate.articleTitle.normalize("NFKC").toLocaleLowerCase() ===
					link.articleTitle.normalize("NFKC").toLocaleLowerCase(),
			) === index,
	);
	return {
		tid,
		lastUpdate: textValue(raw, "LastUpdate"),
		title,
		titleYomi: textValue(raw, "TitleYomi"),
		category: integerValue(raw, "Cat"),
		firstYear: integerValue(raw, "FirstYear"),
		firstMonth: integerValue(raw, "FirstMonth"),
		firstEndYear: integerValue(raw, "FirstEndYear"),
		firstEndMonth: integerValue(raw, "FirstEndMonth"),
		firstChannel: textValue(raw, "FirstCh"),
		comment,
		links,
		wikipediaLinks,
		officialSiteUrl,
		officialSiteUrlInferred: officialSiteUrl ? null : inferSyobocalOfficialSiteUrl(comment),
		officialXUrl: findSyobocalOfficialXUrl(links),
		raw,
	};
}

function parseChannel(raw: Record<string, unknown>): SyobocalChannel | null {
	const chid = integerValue(raw, "ChID");
	const name = textValue(raw, "ChName");
	if (!chid || !name) return null;
	return {
		chid,
		lastUpdate: textValue(raw, "LastUpdate"),
		name,
		epgName: textValue(raw, "ChiEPGName"),
		channelGroupId: integerValue(raw, "ChGID"),
		channelNumber: integerValue(raw, "ChNumber"),
		siteUrl: textValue(raw, "ChURL"),
		epgUrl: textValue(raw, "ChEPGURL"),
		raw,
	};
}

function parseProgram(raw: Record<string, unknown>): SyobocalProgram | null {
	const pid = integerValue(raw, "PID");
	const tid = integerValue(raw, "TID");
	const chid = integerValue(raw, "ChID");
	const startsAt = toJstTimestamp(textValue(raw, "StTime"));
	const endsAt = toJstTimestamp(textValue(raw, "EdTime"));
	if (!pid || !tid || !chid || !startsAt || !endsAt) return null;
	return {
		pid,
		tid,
		chid,
		lastUpdate: textValue(raw, "LastUpdate"),
		startsAt,
		endsAt,
		startOffsetSeconds: integerValue(raw, "StOffset") ?? 0,
		episodeNumber: integerValue(raw, "Count"),
		subtitle: textValue(raw, "STSubTitle") ?? textValue(raw, "SubTitle"),
		programComment: textValue(raw, "ProgComment"),
		flags: integerValue(raw, "Flag") ?? 0,
		deleted: booleanIntegerValue(raw, "Deleted"),
		warning: booleanIntegerValue(raw, "Warn"),
		revision: integerValue(raw, "Revision") ?? 0,
		raw,
	};
}

const TITLE_DETAIL_FIELDS =
	"TID,LastUpdate,Title,TitleYomi,Comment,Keywords,Cat,FirstYear,FirstMonth,FirstEndYear,FirstEndMonth,FirstCh";
// TitleLookup に並べられる TID は100件まで
const TITLE_DETAIL_BATCH_SIZE = 100;
const TITLE_DETAIL_CACHE_NAME = "title-details.json";

/**
 * 全作品の情報。2026-10-22 から TID=* のまとめ取りでは TID・LastUpdate・Title しか指定できなくなった
 * （ほかの項目を足すと 400）。一覧で更新日時だけ取り、詳しい項目は TID を100件ずつ並べて取る。
 * 取った詳細は手元に控え、更新日時が変わっていない作品は取り直さない（初回だけ全件で80回ほど問い合わせる）
 */
async function fetchTitles(): Promise<SyobocalTitle[]> {
	const payload = await readCachedXml("TitleLookup", { TID: "*", Fields: "TID,LastUpdate,Title" }, "titles.xml");
	const index = responseItems(payload, "TitleLookupResponse", "TitleItems", "TitleItem").flatMap((row) => {
		const tid = integerValue(row, "TID");
		return tid ? [{ tid, lastUpdate: textValue(row, "LastUpdate") }] : [];
	});
	if (index.length < 1_000) {
		throw new Error(`Syobocal title snapshot is unexpectedly small (${index.length} rows).`);
	}

	const cachePath = join(CACHE_DIR, TITLE_DETAIL_CACHE_NAME);
	const details: Record<string, Record<string, unknown>> = await readFile(cachePath, "utf8")
		.then((text) => asRecord(JSON.parse(text)) as Record<string, Record<string, unknown>>)
		.catch(() => ({}));
	const stale = index
		.filter((entry) => {
			const cached = details[String(entry.tid)];
			return !cached || textValue(cached, "LastUpdate") !== entry.lastUpdate;
		})
		.map((entry) => entry.tid);
	if (stale.length > 0) console.log(`Syobocal title details: fetching ${stale.length} new or updated titles.`);
	for (let start = 0; start < stale.length; start += TITLE_DETAIL_BATCH_SIZE) {
		const url = new URL(SYOBOCAL_ENDPOINT);
		url.searchParams.set("Command", "TitleLookup");
		url.searchParams.set("TID", stale.slice(start, start + TITLE_DETAIL_BATCH_SIZE).join(","));
		url.searchParams.set("Fields", TITLE_DETAIL_FIELDS);
		const response = await fetchWithRetry(url, "application/xml,text/xml");
		const rows = responseItems(
			xmlParser.parse(await response.text()),
			"TitleLookupResponse",
			"TitleItems",
			"TitleItem",
		);
		for (const row of rows) {
			const tid = integerValue(row, "TID");
			if (tid) details[String(tid)] = row;
		}
		if (start + TITLE_DETAIL_BATCH_SIZE < stale.length) await sleep(1_000);
	}
	if (stale.length > 0) {
		await mkdir(dirname(cachePath), { recursive: true });
		const temporaryPath = `${cachePath}.tmp`;
		await writeFile(temporaryPath, JSON.stringify(details), "utf8");
		await unlink(cachePath).catch(() => undefined);
		await rename(temporaryPath, cachePath);
	}

	return index.flatMap((entry) => {
		const raw = details[String(entry.tid)];
		const parsed = raw ? parseTitle(raw) : null;
		return parsed ? [parsed] : [];
	});
}

async function fetchChannels(): Promise<SyobocalChannel[]> {
	const payload = await readCachedXml("ChLookup", { ChID: "*" }, "channels.xml");
	const channels = responseItems(payload, "ChLookupResponse", "ChItems", "ChItem").flatMap((row) => {
		const parsed = parseChannel(row);
		return parsed ? [parsed] : [];
	});
	if (channels.length < 10) {
		throw new Error(`Syobocal channel snapshot is unexpectedly small (${channels.length} rows).`);
	}
	// ChGID欠損のチャンネルはtier判定でnullになり、その局の枠は黙って除外される。
	// しょぼい側のデータ欠けや新規グループID追加に気づけるよう件数を出しておく。
	const missingGroup = channels.filter((channel) => channel.channelGroupId === null);
	if (missingGroup.length > 0) {
		console.warn(
			`${missingGroup.length} Syobocal channels have no ChGID and will be excluded from scheduling: ${missingGroup
				.slice(0, 5)
				.map((channel) => channel.name)
				.join(", ")}${missingGroup.length > 5 ? ", ..." : ""}`,
		);
	}
	return channels;
}

async function fetchPrograms(tids: number[], range: string): Promise<SyobocalProgram[]> {
	const programs: SyobocalProgram[] = [];
	for (let start = 0; start < tids.length; start += PROGRAM_TID_BATCH_SIZE) {
		const batch = tids.slice(start, start + PROGRAM_TID_BATCH_SIZE);
		// A joined TID list exceeds Windows path limits at this batch size; hash it.
		const batchKey = createHash("sha256").update(batch.join(",")).digest("hex").slice(0, 16);
		const cacheName = `programs/${range}-${batchKey}.xml`;
		const payload = await readCachedXml(
			"ProgLookup",
			{ TID: batch.join(","), Range: range, JOIN: "SubTitles" },
			cacheName,
		);
		const rows = responseItems(payload, "ProgLookupResponse", "ProgItems", "ProgItem");
		if (rows.length >= 5_000) {
			throw new Error(`Syobocal program query reached the 5,000 row limit for TIDs ${batch.join(",")}.`);
		}
		programs.push(
			...rows.flatMap((row) => {
				const parsed = parseProgram(row);
				return parsed ? [parsed] : [];
			}),
		);
		console.log(
			`Syobocal programs fetched for ${Math.min(start + batch.length, tids.length)}/${tids.length} TIDs.`,
		);
		await sleep(1000);
	}
	return [...new Map(programs.map((program) => [program.pid, program])).values()];
}

async function fetchSeasonRows(supabase: ReturnType<typeof getSupabaseClient>, season: string) {
	const rows: { mal_id: number; source: AnimeCatalogSeasonSource }[] = [];
	for (let start = 0; ; start += DATABASE_BATCH_SIZE) {
		const { data, error } = await supabase
			.from("anime_source_records")
			.select("mal_id,source")
			.in("source", [...ANIME_CATALOG_SEASON_SOURCES])
			.filter("normalized_data->>season", "eq", season)
			.order("mal_id", { ascending: true })
			.order("source", { ascending: true })
			.range(start, start + DATABASE_BATCH_SIZE - 1);
		if (error) throw new Error(`Could not read ODbL/Jikan season records: ${error.message}`);
		rows.push(...((data ?? []) as typeof rows));
		if (!data || data.length < DATABASE_BATCH_SIZE) break;
	}
	return rows;
}

async function fetchSourceRecords(supabase: ReturnType<typeof getSupabaseClient>, malIds: number[]) {
	const rows: SourceRecord[] = [];
	for (let start = 0; start < malIds.length; start += DATABASE_BATCH_SIZE) {
		const { data, error } = await supabase
			.from("anime_source_records")
			.select("mal_id,source,normalized_data")
			.in("mal_id", malIds.slice(start, start + DATABASE_BATCH_SIZE))
			.in("source", ["manual", "wikidata", "mal", "jikan", "anime_offline_database"]);
		if (error) throw new Error(`Could not read anime source records: ${error.message}`);
		rows.push(...((data ?? []) as SourceRecord[]));
	}
	return rows;
}

function stringValue(data: Record<string, unknown>, key: string): string | null {
	const value = data[key];
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

function stringArrayValue(data: Record<string, unknown>, key: string): string[] {
	const value = data[key];
	if (!Array.isArray(value)) return [];
	return [
		...new Set(
			value
				.filter((item): item is string => typeof item === "string")
				.map((item) => item.trim())
				.filter(Boolean),
		),
	];
}

function catalogCandidates(records: SourceRecord[], malIds: number[], fallbackYear: number) {
	const byMal = new Map<number, Map<SourceName, Record<string, unknown>>>();
	for (const record of records) {
		const sources = byMal.get(record.mal_id) ?? new Map();
		sources.set(record.source, record.normalized_data);
		byMal.set(record.mal_id, sources);
	}
	return malIds.flatMap((malId): CatalogCandidate[] => {
		const sources = byMal.get(malId) ?? new Map();
		const manual = sources.get("manual") ?? {};
		const wikidata = sources.get("wikidata") ?? {};
		const mal = sources.get("mal") ?? {};
		const jikan = sources.get("jikan") ?? {};
		const offline = sources.get("anime_offline_database") ?? {};
		const jikanTitle =
			stringValue(jikan, "title_ja") ??
			(containsJapaneseScript(stringValue(jikan, "title") ?? "") ? stringValue(jikan, "title") : null);
		const offlineTitle = stringValue(offline, "title");
		const verifiedTitle =
			stringValue(manual, "title") ??
			stringValue(wikidata, "title_ja") ??
			stringValue(mal, "title_ja") ??
			jikanTitle;
		const airedFrom =
			stringValue(manual, "aired_from") ??
			stringValue(mal, "aired_from") ??
			stringValue(jikan, "aired_from") ??
			stringValue(offline, "aired_from");
		const airedTo =
			stringValue(manual, "aired_to") ??
			stringValue(mal, "aired_to") ??
			stringValue(jikan, "aired_to") ??
			stringValue(offline, "aired_to");
		const date = airedFrom?.match(/^(\d{4})-(\d{2})/);
		const base = {
			malId,
			firstYear: date ? Number.parseInt(date[1] ?? "", 10) : fallbackYear,
			firstMonth: date ? Number.parseInt(date[2] ?? "", 10) : null,
			validFrom: dateOnly(airedFrom),
			validTo: dateOnly(airedTo),
			mediaType: stringValue(mal, "type") ?? stringValue(jikan, "type") ?? null,
		};
		if (verifiedTitle && containsJapaneseScript(verifiedTitle)) {
			return [{ ...base, title: verifiedTitle, titleBasis: "verified_source" as const }];
		}
		const offlineCandidates = [
			...(offlineTitle && containsJapaneseScript(offlineTitle)
				? [{ title: offlineTitle, titleBasis: "odbl_title_candidate" as const }]
				: []),
			...stringArrayValue(offline, "title_ja_candidates")
				.filter(containsJapaneseScript)
				.map((title) => ({ title, titleBasis: "odbl_synonym_candidate" as const })),
		];
		return [...new Map(offlineCandidates.map((candidate) => [candidate.title, candidate])).values()].map(
			(candidate) => ({
				...base,
				...candidate,
			}),
		);
	});
}

async function readManualMappings(): Promise<ManualMapping[]> {
	const parsed = JSON.parse(await readFile(MANUAL_MAPPING_PATH, "utf8")) as unknown;
	if (!Array.isArray(parsed)) throw new Error(`${MANUAL_MAPPING_PATH} must contain a JSON array.`);
	const seen = new Set<number>();
	return parsed.map((value, index) => {
		const row = asRecord(value);
		const malId = row["mal_id"];
		const tid = row["tid"];
		if (!Number.isSafeInteger(malId) || Number(malId) <= 0 || !Number.isSafeInteger(tid) || Number(tid) <= 0) {
			throw new Error(`Invalid manual Syobocal mapping at index ${index}.`);
		}
		if (seen.has(Number(malId))) throw new Error(`Duplicate manual mapping for MAL ${malId}.`);
		seen.add(Number(malId));
		return {
			mal_id: Number(malId),
			tid: Number(tid),
			use_for_title: typeof row["use_for_title"] === "boolean" ? row["use_for_title"] : undefined,
			valid_from: typeof row["valid_from"] === "string" ? row["valid_from"] : undefined,
			valid_to: typeof row["valid_to"] === "string" ? row["valid_to"] : undefined,
			note: typeof row["note"] === "string" ? row["note"] : undefined,
		};
	});
}

type ProgramSyncMapping = {
	malId: number;
	tid: number;
	validFrom: string | null;
	validTo: string | null;
};

// Every confirmed primary Syobocal mapping in the catalog, regardless of
// season: the program sync follows these so the calendar and rooms are driven
// by Syobocal alone.
async function fetchAllPrimaryMappings(
	supabase: ReturnType<typeof getSupabaseClient>,
	dryRun: boolean,
): Promise<ProgramSyncMapping[]> {
	const rows: ProgramSyncMapping[] = [];
	for (let start = 0; ; start += DATABASE_BATCH_SIZE) {
		const { data, error } = await supabase
			.from("anime_external_mappings")
			.select("mal_id,external_key,valid_from,valid_to")
			.eq("external_source", "syobocal")
			.eq("is_primary", true)
			.eq("match_status", "confirmed")
			.order("mal_id", { ascending: true })
			.range(start, start + DATABASE_BATCH_SIZE - 1);
		if (error) {
			if (dryRun && (error.code === "42P01" || error.code === "PGRST205")) return [];
			throw new Error(`Could not read catalog-wide Syobocal mappings: ${error.message}`);
		}
		for (const row of data ?? []) {
			const record = row as Record<string, unknown>;
			const tid = Number.parseInt(String(record["external_key"] ?? ""), 10);
			if (!Number.isSafeInteger(tid) || tid <= 0) continue;
			rows.push({
				malId: Number(record["mal_id"]),
				tid,
				validFrom: (record["valid_from"] as string | null) ?? null,
				validTo: (record["valid_to"] as string | null) ?? null,
			});
		}
		if (!data || data.length < DATABASE_BATCH_SIZE) break;
	}
	return rows;
}

function mergeProgramSyncMappings(
	selected: readonly ProgramSyncMapping[],
	catalogWide: readonly ProgramSyncMapping[],
): ProgramSyncMapping[] {
	const byMal = new Map<number, ProgramSyncMapping>();
	for (const mapping of catalogWide) byMal.set(mapping.malId, mapping);
	// This run's freshly selected mappings supersede stored rows for their MAL ids.
	for (const mapping of selected) byMal.set(mapping.malId, mapping);
	return [...byMal.values()];
}

async function fetchExistingMappings(
	supabase: ReturnType<typeof getSupabaseClient>,
	malIds: number[],
	dryRun: boolean,
): Promise<ExistingMapping[]> {
	const rows: ExistingMapping[] = [];
	for (let start = 0; start < malIds.length; start += DATABASE_BATCH_SIZE) {
		const { data, error } = await supabase
			.from("anime_external_mappings")
			.select(
				"external_key,mal_id,match_method,match_status,is_primary,use_for_title,valid_from,valid_to,evidence,source_url,source_version",
			)
			.eq("external_source", "syobocal")
			.in("mal_id", malIds.slice(start, start + DATABASE_BATCH_SIZE));
		if (error) {
			if (dryRun && (error.code === "42P01" || error.code === "PGRST205")) {
				console.warn("Migration 103 is not applied; existing mappings are omitted from this dry run.");
				return [];
			}
			throw new Error(`Could not read Syobocal mappings (apply migration 103 first): ${error.message}`);
		}
		rows.push(...((data ?? []) as ExistingMapping[]));
	}
	return rows;
}

type WikidataBinding = {
	item?: { value?: string };
	mal?: { value?: string };
	tid?: { value?: string };
};

async function fetchWikidataProposals(malIds: number[], candidates: Map<number, CatalogCandidate>) {
	const rawByItem = new Map<string, { mals: Set<number>; tids: Set<number> }>();
	for (let start = 0; start < malIds.length; start += WIKIDATA_BATCH_SIZE) {
		const batch = malIds.slice(start, start + WIKIDATA_BATCH_SIZE);
		const query = `SELECT ?item ?mal ?tid WHERE {
			VALUES ?mal { ${batch.map((malId) => `"${malId}"`).join(" ")} }
			?item wdt:P4086 ?mal; wdt:P11648 ?tid.
		}`;
		const url = new URL(WIKIDATA_ENDPOINT);
		url.searchParams.set("query", query);
		url.searchParams.set("format", "json");
		const response = await fetchWithRetry(url, "application/sparql-results+json");
		const payload = (await response.json()) as { results?: { bindings?: WikidataBinding[] } };
		for (const binding of payload.results?.bindings ?? []) {
			const item = binding.item?.value;
			const malId = Number.parseInt(binding.mal?.value ?? "", 10);
			const tid = Number.parseInt(binding.tid?.value ?? "", 10);
			if (!item || !Number.isSafeInteger(malId) || !Number.isSafeInteger(tid)) continue;
			const group = rawByItem.get(item) ?? { mals: new Set<number>(), tids: new Set<number>() };
			group.mals.add(malId);
			group.tids.add(tid);
			rawByItem.set(item, group);
		}
		console.log(
			`Wikidata Syobocal IDs queried for ${Math.min(start + batch.length, malIds.length)}/${malIds.length} MAL IDs.`,
		);
		await sleep(250);
	}

	const byMal = new Map<number, { tid: number; item: string }[]>();
	for (const [item, group] of rawByItem) {
		if (group.mals.size !== 1 || group.tids.size !== 1) continue;
		const malId = [...group.mals][0];
		const tid = [...group.tids][0];
		if (!malId || !tid) continue;
		const values = byMal.get(malId) ?? [];
		values.push({ tid, item });
		byMal.set(malId, values);
	}
	return [...byMal.entries()].flatMap(([malId, values]): MappingProposal[] => {
		const tids = [...new Set(values.map((value) => value.tid))];
		if (tids.length !== 1) return [];
		const candidate = candidates.get(malId);
		return [
			{
				malId,
				tid: tids[0] as number,
				method: "wikidata_property",
				selectionPriority: 2,
				useForTitle: false,
				validFrom: candidate?.validFrom ?? null,
				validTo: candidate?.validTo ?? null,
				evidence: { wikidata_items: values.map((value) => value.item) },
				sourceUrl: values[0]?.item ?? "https://www.wikidata.org/wiki/Property:P11648",
				sourceVersion: new Date().toISOString().slice(0, 10),
			},
		];
	});
}

function wikipediaTitleKey(value: string): string {
	return value.normalize("NFKC").replaceAll("_", " ").trim().toLocaleLowerCase();
}

function wikidataItemId(value: unknown): string | null {
	return typeof value === "string" && /^Q[1-9]\d*$/.test(value) ? value : null;
}

async function fetchWikipediaWikidataItems(articleTitles: string[]): Promise<Map<string, string>> {
	const result = new Map<string, string>();
	const uniqueTitles = [...new Map(articleTitles.map((title) => [wikipediaTitleKey(title), title])).values()];
	for (let start = 0; start < uniqueTitles.length; start += 40) {
		const batch = uniqueTitles.slice(start, start + 40);
		const url = new URL(JAPANESE_WIKIPEDIA_ENDPOINT);
		url.searchParams.set("action", "query");
		url.searchParams.set("format", "json");
		url.searchParams.set("formatversion", "2");
		url.searchParams.set("redirects", "1");
		url.searchParams.set("prop", "pageprops");
		url.searchParams.set("ppprop", "wikibase_item");
		url.searchParams.set("titles", batch.join("|"));
		const response = await fetchWithRetry(url, "application/json");
		const payload = asRecord(await response.json());
		const query = asRecord(payload["query"]);
		const aliases = new Map<string, string>();
		for (const entry of [...asArray(query["normalized"]), ...asArray(query["redirects"])]) {
			const row = asRecord(entry);
			const from = textValue(row, "from");
			const to = textValue(row, "to");
			if (from && to) aliases.set(wikipediaTitleKey(from), to);
		}
		const itemByTitle = new Map<string, string>();
		for (const entry of asArray(query["pages"])) {
			const page = asRecord(entry);
			const title = textValue(page, "title");
			const item = wikidataItemId(asRecord(page["pageprops"])["wikibase_item"]);
			if (title && item) itemByTitle.set(wikipediaTitleKey(title), item);
		}
		for (const requestedTitle of batch) {
			let resolvedTitle = requestedTitle;
			const visited = new Set<string>();
			for (;;) {
				const key = wikipediaTitleKey(resolvedTitle);
				if (visited.has(key)) break;
				visited.add(key);
				const next = aliases.get(key);
				if (!next) break;
				resolvedTitle = next;
			}
			const item = itemByTitle.get(wikipediaTitleKey(resolvedTitle));
			if (item) result.set(wikipediaTitleKey(requestedTitle), item);
		}
		console.log(
			`Wikipedia articles resolved for ${Math.min(start + batch.length, uniqueTitles.length)}/${uniqueTitles.length} keywords.`,
		);
		await sleep(250);
	}
	return result;
}

type WikidataMalBinding = {
	item?: { value?: string };
	mal?: { value?: string };
};

async function fetchWikidataMalIds(itemIds: string[]): Promise<Map<string, Set<number>>> {
	const result = new Map<string, Set<number>>();
	for (let start = 0; start < itemIds.length; start += WIKIDATA_BATCH_SIZE) {
		const batch = itemIds.slice(start, start + WIKIDATA_BATCH_SIZE);
		const query = `SELECT ?item ?mal WHERE {
			VALUES ?item { ${batch.map((item) => `wd:${item}`).join(" ")} }
			?item wdt:P4086 ?mal.
		}`;
		const url = new URL(WIKIDATA_ENDPOINT);
		url.searchParams.set("query", query);
		url.searchParams.set("format", "json");
		const response = await fetchWithRetry(url, "application/sparql-results+json");
		const payload = (await response.json()) as { results?: { bindings?: WikidataMalBinding[] } };
		for (const binding of payload.results?.bindings ?? []) {
			const item = binding.item?.value?.match(/\/(Q[1-9]\d*)$/)?.[1];
			const malId = Number.parseInt(binding.mal?.value ?? "", 10);
			if (!item || !Number.isSafeInteger(malId)) continue;
			const values = result.get(item) ?? new Set<number>();
			values.add(malId);
			result.set(item, values);
		}
		await sleep(250);
	}
	return result;
}

async function fetchWikipediaProposals(
	targetMalIds: readonly number[],
	candidates: readonly CatalogCandidate[],
	titles: readonly SyobocalTitle[],
): Promise<MappingProposal[]> {
	const linkedTitles = titles.flatMap((title) => title.wikipediaLinks.map((link) => ({ title, link })));
	if (linkedTitles.length === 0) return [];
	const itemByArticle = await fetchWikipediaWikidataItems(linkedTitles.map(({ link }) => link.articleTitle));
	const malIdsByItem = await fetchWikidataMalIds([...new Set(itemByArticle.values())]);
	const targetMalIdSet = new Set(targetMalIds);
	const evidenceByTid = new Map<
		number,
		{ malId: number; title: SyobocalTitle; link: SyobocalWikipediaArticleLink; item: string }[]
	>();
	for (const { title, link } of linkedTitles) {
		const item = itemByArticle.get(wikipediaTitleKey(link.articleTitle));
		if (!item) continue;
		const malIds = [...(malIdsByItem.get(item) ?? [])];
		if (malIds.length !== 1 || !targetMalIdSet.has(malIds[0] as number)) continue;
		const rows = evidenceByTid.get(title.tid) ?? [];
		rows.push({ malId: malIds[0] as number, title, link, item });
		evidenceByTid.set(title.tid, rows);
	}

	const unambiguous = [...evidenceByTid.entries()].flatMap(([tid, rows]) => {
		const malIds = [...new Set(rows.map((row) => row.malId))];
		return malIds.length === 1 ? rows.map((row) => ({ ...row, tid })) : [];
	});
	const byMal = new Map<number, typeof unambiguous>();
	for (const row of unambiguous) {
		const rows = byMal.get(row.malId) ?? [];
		rows.push(row);
		byMal.set(row.malId, rows);
	}
	const candidatesByMal = new Map<number, CatalogCandidate[]>();
	for (const candidate of candidates) {
		const values = candidatesByMal.get(candidate.malId) ?? [];
		values.push(candidate);
		candidatesByMal.set(candidate.malId, values);
	}
	const proposals = [...byMal.entries()].flatMap(([malId, rows]): MappingProposal[] => {
		const tids = [...new Set(rows.map((row) => row.tid))];
		if (tids.length !== 1) return [];
		const title = rows[0]?.title;
		if (!title) return [];
		const catalogCandidates = candidatesByMal.get(malId) ?? [];
		return [
			{
				malId,
				tid: tids[0] as number,
				method: "wikipedia_wikidata",
				selectionPriority: 1.5,
				useForTitle: catalogCandidates.some(
					(candidate) => normalizeSyobocalTitle(candidate.title) === normalizeSyobocalTitle(title.title),
				),
				validFrom: catalogCandidates[0]?.validFrom ?? null,
				validTo: catalogCandidates[0]?.validTo ?? null,
				evidence: {
					wikipedia_links: rows.map((row) => ({
						url: row.link.url,
						article_title: row.link.articleTitle,
						basis: row.link.basis,
						wikidata_item: `https://www.wikidata.org/wiki/${row.item}`,
					})),
					wikidata_mal_id: malId,
					catalog_titles: catalogCandidates.map((candidate) => ({
						title: candidate.title,
						basis: candidate.titleBasis,
					})),
					syobocal_title: title.title,
				},
				sourceUrl: rows[0]?.link.url ?? `https://cal.syoboi.jp/tid/${title.tid}`,
				sourceVersion: title.lastUpdate,
			},
		];
	});
	console.log(
		`Wikipedia/Wikidata mapping: ${linkedTitles.length} links, ${itemByArticle.size} QIDs, ${proposals.length} unambiguous MAL mappings.`,
	);
	return proposals;
}

function buildMappings(
	targetMalIds: readonly number[],
	candidates: CatalogCandidate[],
	matchingTitles: SyobocalTitle[],
	allTitles: SyobocalTitle[],
	manualMappings: ManualMapping[],
	existingMappings: ExistingMapping[],
	wikidataProposals: MappingProposal[],
	wikipediaProposals: MappingProposal[],
) {
	const targetMalIdSet = new Set(targetMalIds);
	const candidatesByMal = new Map(candidates.map((candidate) => [candidate.malId, candidate]));
	const titlesByTid = new Map(allTitles.map((title) => [title.tid, title]));
	const exactProposals: MappingProposal[] = matchSyobocalTitlesExactly(candidates, matchingTitles).map((match) => {
		const candidate =
			candidates.find(
				(value) => value.malId === match.malId && normalizeSyobocalTitle(value.title) === match.normalizedTitle,
			) ?? candidatesByMal.get(match.malId);
		const title = titlesByTid.get(match.tid);
		return {
			malId: match.malId,
			tid: match.tid,
			method: "normalized_title_exact",
			selectionPriority: 1,
			useForTitle: true,
			validFrom: candidate?.validFrom ?? null,
			validTo: candidate?.validTo ?? null,
			evidence: {
				normalized_title: match.normalizedTitle,
				catalog_title: candidate?.title,
				catalog_title_basis: candidate?.titleBasis,
				syobocal_title: title?.title,
			},
			sourceUrl: `https://cal.syoboi.jp/tid/${match.tid}`,
			sourceVersion: title?.lastUpdate ?? null,
		};
	});
	for (const proposal of wikidataProposals) {
		const title = titlesByTid.get(proposal.tid);
		const matchingCandidates = candidates.filter((candidate) => candidate.malId === proposal.malId);
		proposal.useForTitle = Boolean(
			title &&
				matchingCandidates.some(
					(candidate) => normalizeSyobocalTitle(title.title) === normalizeSyobocalTitle(candidate.title),
				),
		);
		proposal.evidence = {
			...proposal.evidence,
			catalog_titles: matchingCandidates.map((candidate) => ({
				title: candidate.title,
				basis: candidate.titleBasis,
			})),
			syobocal_title: title?.title,
		};
		proposal.sourceVersion = title?.lastUpdate ?? proposal.sourceVersion;
	}
	const existingManual: MappingProposal[] = existingMappings.flatMap((mapping) =>
		mapping.is_primary && mapping.match_status === "confirmed" && mapping.match_method === "manual"
			? [
					{
						malId: mapping.mal_id,
						tid: Number.parseInt(mapping.external_key, 10),
						method: "manual" as const,
						selectionPriority: 3,
						useForTitle: mapping.use_for_title,
						validFrom: mapping.valid_from,
						validTo: mapping.valid_to,
						evidence: mapping.evidence,
						sourceUrl: mapping.source_url,
						sourceVersion: mapping.source_version,
					},
				]
			: [],
	);
	const fileManual: MappingProposal[] = manualMappings.flatMap((mapping) => {
		const candidate = candidatesByMal.get(mapping.mal_id);
		const title = titlesByTid.get(mapping.tid);
		if (!targetMalIdSet.has(mapping.mal_id) || !title) return [];
		return [
			{
				malId: mapping.mal_id,
				tid: mapping.tid,
				method: "manual",
				selectionPriority: 4,
				useForTitle: mapping.use_for_title ?? true,
				validFrom: mapping.valid_from ?? candidate?.validFrom ?? null,
				validTo: mapping.valid_to ?? candidate?.validTo ?? null,
				evidence: {
					catalog_title: candidate?.title,
					catalog_title_basis: candidate?.titleBasis,
					syobocal_title: title.title,
					note: mapping.note,
					mapping_file: MANUAL_MAPPING_PATH,
				},
				sourceUrl: `https://cal.syoboi.jp/tid/${mapping.tid}`,
				sourceVersion: title.lastUpdate,
			},
		];
	});

	// Reading/Latin second-tier matches: only for MAL entries and TIDs that no
	// higher-confidence proposal already claims. Proposals whose TID is missing
	// from the title snapshot never reach `selected`, so they must not block a
	// reading match for the same MAL entry.
	const effectiveSeeds = [
		...exactProposals,
		...wikipediaProposals,
		...wikidataProposals,
		...existingManual,
		...fileManual,
	].filter((proposal) => titlesByTid.has(proposal.tid));
	const claimedMalIds = new Set(effectiveSeeds.map((proposal) => proposal.malId));
	const claimedTids = new Set(effectiveSeeds.map((proposal) => proposal.tid));
	// The evidence must name the candidate title that actually matched; a MAL id
	// can carry several title candidates (ODbL synonyms), so resolve via the
	// match key instead of the last-one-wins candidatesByMal map.
	const candidateMatchKeys = (candidate: CatalogCandidate): Set<string> => {
		const keys = new Set<string>();
		const kana = kanaFoldTitle(candidate.title);
		if (kana.length >= 3) keys.add(`kana:${kana}`);
		const latin = latinFoldTitle(candidate.title);
		if (latin) keys.add(`latin:${latin}`);
		return keys;
	};
	const readingProposals: MappingProposal[] = matchSyobocalTitlesByReading(candidates, matchingTitles).flatMap(
		(match) => {
			if (claimedMalIds.has(match.malId) || claimedTids.has(match.tid)) return [];
			const candidate =
				candidates.find(
					(value) => value.malId === match.malId && candidateMatchKeys(value).has(match.matchKey),
				) ?? candidatesByMal.get(match.malId);
			const title = titlesByTid.get(match.tid);
			return [
				{
					malId: match.malId,
					tid: match.tid,
					method: "reading_title_exact" as const,
					selectionPriority: 0.9,
					useForTitle: true,
					validFrom: candidate?.validFrom ?? null,
					validTo: candidate?.validTo ?? null,
					evidence: {
						match_key: match.matchKey,
						catalog_title: candidate?.title,
						catalog_title_basis: candidate?.titleBasis,
						syobocal_title: title?.title,
						syobocal_title_yomi: title?.titleYomi,
					},
					sourceUrl: `https://cal.syoboi.jp/tid/${match.tid}`,
					sourceVersion: title?.lastUpdate ?? null,
				},
			];
		},
	);
	if (readingProposals.length > 0) {
		console.log(`Reading/Latin title matching added ${readingProposals.length} proposals.`);
	}

	const proposals = [
		...exactProposals,
		...readingProposals,
		...wikipediaProposals,
		...wikidataProposals,
		...existingManual,
		...fileManual,
	];
	const selected = new Map<number, MappingProposal>();
	// 同一優先度の衝突で selected.delete した後、後続の候補が「未選択」と見なされて
	// 再選択されるのを防ぐ。衝突が起きた優先度以下の候補は以降すべて無視する
	// （より高優先度の照合は引き続き採用できる）。
	const conflictedPriorityByMalId = new Map<number, number>();
	const review: string[] = [];
	for (const proposal of proposals) {
		if (!titlesByTid.has(proposal.tid)) {
			review.push(`MAL ${proposal.malId}: TID ${proposal.tid} was not found in the Syobocal title snapshot.`);
			continue;
		}
		const conflictedPriority = conflictedPriorityByMalId.get(proposal.malId);
		if (conflictedPriority !== undefined && proposal.selectionPriority <= conflictedPriority) {
			continue;
		}
		const current = selected.get(proposal.malId);
		if (!current || proposal.selectionPriority > current.selectionPriority) {
			selected.set(proposal.malId, proposal);
			continue;
		}
		if (proposal.selectionPriority === current.selectionPriority && proposal.tid !== current.tid) {
			review.push(
				`MAL ${proposal.malId}: conflicting ${proposal.method} mappings TID ${current.tid} / ${proposal.tid}.`,
			);
			selected.delete(proposal.malId);
			conflictedPriorityByMalId.set(
				proposal.malId,
				Math.max(conflictedPriority ?? Number.NEGATIVE_INFINITY, proposal.selectionPriority),
			);
		}
	}
	return { proposals, selected: [...selected.values()], review };
}

async function upsertBatches(
	supabase: ReturnType<typeof getSupabaseClient>,
	table: string,
	rows: Record<string, unknown>[],
	onConflict: string,
) {
	for (let start = 0; start < rows.length; start += DATABASE_BATCH_SIZE) {
		const { error } = await supabase
			.from(table)
			.upsert(rows.slice(start, start + DATABASE_BATCH_SIZE), { onConflict });
		if (error) throw new Error(`Could not save ${table}: ${error.message}`);
	}
}

async function writeReviewReport(
	season: string,
	targetMalIds: readonly number[],
	candidates: CatalogCandidate[],
	titles: SyobocalTitle[],
	selected: MappingProposal[],
	review: string[],
	programCount: number,
	episodeAnomalies: readonly ProgramEpisodeAnomaly[] = [],
) {
	const selectedMalIds = new Set(selected.map((mapping) => mapping.malId));
	const candidatesByMal = new Map<number, CatalogCandidate[]>();
	for (const candidate of candidates) {
		const values = candidatesByMal.get(candidate.malId) ?? [];
		values.push(candidate);
		candidatesByMal.set(candidate.malId, values);
	}
	const titlesByTid = new Map(titles.map((title) => [title.tid, title]));
	const unresolvedMalIds = [...candidatesByMal.keys()].filter((malId) => !selectedMalIds.has(malId));
	const report = {
		season,
		generated_at: new Date().toISOString(),
		summary: {
			target_mal_ids: targetMalIds.length,
			mal_ids_with_japanese_title_candidates: candidatesByMal.size,
			mal_ids_without_japanese_title_candidates: targetMalIds.length - candidatesByMal.size,
			confirmed_mappings: selected.length,
			unresolved_mappings_with_title_candidates: unresolvedMalIds.length,
			program_slots: programCount,
			episode_anomalies: episodeAnomalies.length,
		},
		confirmed: selected
			.map((mapping) => ({
				mal_id: mapping.malId,
				mal_titles: (candidatesByMal.get(mapping.malId) ?? []).map((candidate) => ({
					title: candidate.title,
					basis: candidate.titleBasis,
				})),
				tid: mapping.tid,
				syobocal_title: titlesByTid.get(mapping.tid)?.title ?? null,
				match_method: mapping.method,
				use_for_title: mapping.useForTitle,
				source_url: `https://cal.syoboi.jp/tid/${mapping.tid}`,
			}))
			.sort((left, right) => left.mal_id - right.mal_id),
		unresolved: unresolvedMalIds
			.map((malId) => ({
				mal_id: malId,
				titles: (candidatesByMal.get(malId) ?? []).map((candidate) => ({
					title: candidate.title,
					basis: candidate.titleBasis,
				})),
				first_year: candidatesByMal.get(malId)?.[0]?.firstYear ?? null,
				first_month: candidatesByMal.get(malId)?.[0]?.firstMonth ?? null,
			}))
			.sort((left, right) => left.mal_id - right.mal_id),
		conflicts: review,
		// 話数が疑わしい枠（番号なしでセッション化済み）。TID の有効期間や手動マッピングで直す
		episode_anomalies: [...episodeAnomalies]
			.sort((left, right) => left.malId - right.malId || Date.parse(left.startsAt) - Date.parse(right.startsAt))
			.map((anomaly) => ({
				mal_id: anomaly.malId,
				tid: anomaly.tid,
				pid: anomaly.pid,
				starts_at: anomaly.startsAt,
				syobocal_count: anomaly.episodeNumber,
				kind: anomaly.kind,
				applied: isAppliedEpisodeAnomaly(anomaly.kind),
				detail: anomaly.detail,
				source_url: `https://cal.syoboi.jp/tid/${anomaly.tid}`,
			})),
	};
	const reportPath = join(CACHE_DIR, "reviews", `${season}.json`);
	await mkdir(dirname(reportPath), { recursive: true });
	const temporaryPath = `${reportPath}.tmp`;
	await writeFile(temporaryPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
	await unlink(reportPath).catch(() => undefined);
	await rename(temporaryPath, reportPath);
	console.log(`Review report: ${reportPath}`);
}

async function saveMappings(
	supabase: ReturnType<typeof getSupabaseClient>,
	proposals: MappingProposal[],
	selected: MappingProposal[],
) {
	const selectedKeys = new Set(selected.map((mapping) => `${mapping.malId}:${mapping.tid}`));
	const selectedMalIds = [...new Set(selected.map((mapping) => mapping.malId))];
	for (let start = 0; start < selectedMalIds.length; start += DATABASE_BATCH_SIZE) {
		const { error } = await supabase
			.from("anime_external_mappings")
			.update({ is_primary: false })
			.eq("external_source", "syobocal")
			.in("mal_id", selectedMalIds.slice(start, start + DATABASE_BATCH_SIZE));
		if (error) throw new Error(`Could not demote old Syobocal mappings: ${error.message}`);
	}
	const byKey = new Map<string, MappingProposal>();
	for (const proposal of proposals) {
		const key = `${proposal.malId}:${proposal.tid}`;
		const current = byKey.get(key);
		if (!current || proposal.selectionPriority > current.selectionPriority) byKey.set(key, proposal);
	}
	const importedAt = new Date().toISOString();
	await upsertBatches(
		supabase,
		"anime_external_mappings",
		[...byKey.values()].map((proposal) => {
			const primary = selectedKeys.has(`${proposal.malId}:${proposal.tid}`);
			return {
				external_source: "syobocal",
				external_key: String(proposal.tid),
				mal_id: proposal.malId,
				match_method: proposal.method,
				match_status: primary ? "confirmed" : "candidate",
				is_primary: primary,
				use_for_title: primary && proposal.useForTitle,
				valid_from: proposal.validFrom,
				valid_to: proposal.validTo,
				evidence: proposal.evidence,
				source_url: proposal.sourceUrl,
				source_version: proposal.sourceVersion,
				imported_at: importedAt,
				reviewed_at: proposal.method === "manual" && primary ? importedAt : null,
			};
		}),
		"external_source,external_key,mal_id",
	);
}

type AnimeRoomRow = {
	id: number;
	mal_id: number;
	room_type: string | null;
	metadata_ready: boolean;
	hidden_by_admin: boolean;
	broadcast_room_pre_open_minutes: number | null;
	broadcast_room_post_close_minutes: number | null;
	/** MAL 由来の総話数（"12" / "Unknown" / null）。話数の上限検査に使う */
	episode_count: string | null;
};

type BroadcastRoomSessionRow = {
	id: string;
	anime_id: number;
	room_key: string;
	schedule_source: string | null;
	source_program_id: number | null;
	schedule_frozen_at: string | null;
	scheduled_at: string;
	posting_opens_at: string;
};

/**
 * 放送が終わった作品の確定総話数（MAL ID → 話数）。しょぼい由来の話数付きセッションが
 * 第1話から欠けなく揃い、終了月（または有効期間の終わり）を過ぎた作品だけを返す。
 * 判定は confirmedFinalEpisodeCount を参照。
 */
async function deriveFinalEpisodeCounts(
	supabase: ReturnType<typeof getSupabaseClient>,
	animeRows: readonly AnimeRoomRow[],
	mappings: readonly ProgramSyncMapping[],
	titleByTid: ReadonlyMap<number, SyobocalTitle>,
	now: Date,
): Promise<Map<number, number>> {
	const sessionsByAnime = new Map<number, { scheduledAt: string; episodeNumber: number | null }[]>();
	for (let page = 0; ; page += 1000) {
		const { data, error } = await supabase
			.from("broadcast_room_sessions")
			.select("anime_id,scheduled_at,episode_number")
			.eq("room_kind", "episode")
			.eq("schedule_source", "syobocal")
			.order("id", { ascending: true })
			.range(page, page + 999);
		if (error) throw new Error(`Could not read Syobocal sessions for final episode counts: ${error.message}`);
		for (const row of (data ?? []) as { anime_id: number; scheduled_at: string; episode_number: number | null }[]) {
			const sessions = sessionsByAnime.get(row.anime_id) ?? [];
			sessions.push({ scheduledAt: row.scheduled_at, episodeNumber: row.episode_number });
			sessionsByAnime.set(row.anime_id, sessions);
		}
		if (!data || data.length < 1000) break;
	}
	const mappingByMal = new Map(mappings.map((mapping) => [mapping.malId, mapping]));
	const result = new Map<number, number>();
	for (const anime of animeRows) {
		const mapping = mappingByMal.get(anime.mal_id);
		const sessions = sessionsByAnime.get(anime.id);
		if (!mapping || !sessions) continue;
		const title = titleByTid.get(mapping.tid);
		const count = confirmedFinalEpisodeCount(
			sessions,
			{
				endYear: title?.firstEndYear ?? null,
				endMonth: title?.firstEndMonth ?? null,
				validTo: mapping.validTo,
			},
			now,
		);
		if (count !== null) result.set(anime.mal_id, count);
	}
	return result;
}

async function fetchAnimeRoomRows(supabase: ReturnType<typeof getSupabaseClient>, malIds: number[]) {
	const rows: AnimeRoomRow[] = [];
	for (let start = 0; start < malIds.length; start += DATABASE_BATCH_SIZE) {
		const { data, error } = await supabase
			.from("anime")
			.select(
				"id,mal_id,room_type,metadata_ready,hidden_by_admin,broadcast_room_pre_open_minutes,broadcast_room_post_close_minutes,episode_count",
			)
			.in("mal_id", malIds.slice(start, start + DATABASE_BATCH_SIZE));
		if (error) throw new Error(`Could not read anime room settings: ${error.message}`);
		rows.push(...((data ?? []) as AnimeRoomRow[]));
	}
	return rows;
}

/**
 * 主局番組から放送情報（曜日・時刻・局名）を導出する。最速局ロック後の
 * 選定結果なので局は一貫しており、最新の枠が現在の放送体制を表す。
 * MAL由来の broadcast_day/time が AT-X 等の先行放送を指す問題への根本対策
 * （リゾルバが manual > syobocal > mal の順で参照する）。
 */
function deriveBroadcastFieldsByMal(primaryPrograms: ReturnType<typeof selectPrimarySyobocalPrograms>) {
	const byMal = new Map<
		number,
		{
			broadcast_day: number;
			broadcast_time: string | null;
			broadcast_station: string;
			broadcast_duration_minutes: number | null;
		}
	>();
	const latestByMal = new Map<number, (typeof primaryPrograms)[number]>();
	for (const program of primaryPrograms) {
		const current = latestByMal.get(program.malId);
		if (!current || Date.parse(program.startsAt) > Date.parse(current.startsAt)) {
			latestByMal.set(program.malId, program);
		}
	}
	for (const [malId, program] of latestByMal) {
		const roomDate = jstBroadcastDate(program.startsAt);
		const slotMinutes = Math.round((Date.parse(program.endsAt) - Date.parse(program.startsAt)) / 60_000);
		byMal.set(malId, {
			broadcast_day: new Date(`${roomDate}T00:00:00`).getDay(),
			broadcast_time: jstBroadcastTimeLabel(program.startsAt),
			broadcast_station: program.channelName,
			// 主局の実枠長（分）。セッション行と同じ1分〜24時間の妥当性ゲート
			broadcast_duration_minutes: slotMinutes >= 1 && slotMinutes <= 1_440 ? slotMinutes : null,
		});
	}
	return byMal;
}

export type ProgramEpisodeAnomaly = EpisodeAnomaly & {
	malId: number;
	tid: number;
	startsAt: string;
};

/**
 * 主局番組の話数（Count）を作品ごとに検査する（#246）。
 * 総話数超過・急な飛び・重複・巻き戻りは、番号を付けずにセッションを作り（ルームは開く）、
 * レビュー報告に載せる。単純な clamp で隠さない。
 */
function collectEpisodeAnomalies(
	animeRows: AnimeRoomRow[],
	primaryPrograms: ReturnType<typeof selectPrimarySyobocalPrograms>,
): Map<string, ProgramEpisodeAnomaly> {
	const animeByMal = new Map(animeRows.map((anime) => [anime.mal_id, anime]));
	const checked = primaryPrograms.filter((program) => animeByMal.has(program.malId));
	const detected = detectEpisodeAnomaliesByGroup(
		checked,
		(program) => program.malId,
		(malId) => parseEpisodeCount(animeByMal.get(malId)?.episode_count),
	);
	// キーは "malId:pid"。共有 TID では同じ pid を複数の作品が選ぶため pid 単独では衝突する
	const programByKey = new Map(checked.map((program) => [episodeAnomalyKey(program.malId, program.pid), program]));
	const result = new Map<string, ProgramEpisodeAnomaly>();
	for (const [key, anomaly] of detected) {
		const program = programByKey.get(key);
		if (!program) continue;
		result.set(key, {
			pid: anomaly.pid,
			kind: anomaly.kind,
			episodeNumber: anomaly.episodeNumber,
			detail: anomaly.detail,
			malId: program.malId,
			tid: program.tid,
			startsAt: program.startsAt,
		});
	}
	return result;
}

function buildBroadcastRoomSessionRows(
	animeRows: AnimeRoomRow[],
	primaryPrograms: ReturnType<typeof selectPrimarySyobocalPrograms>,
	importedAt: string,
	episodeAnomalies: ReadonlyMap<string, ProgramEpisodeAnomaly> = new Map(),
) {
	const animeByMal = new Map(animeRows.map((anime) => [anime.mal_id, anime]));
	const rows = primaryPrograms.flatMap((program) => {
		const anime = animeByMal.get(program.malId);
		if (!anime || anime.room_type === "global" || !anime.metadata_ready || anime.hidden_by_admin) return [];
		// 話数が疑わしい枠は番号なしで開く。カレンダーと実況履歴に誤った回を出さないため
		// count_mismatch は報告のみで番号を活かす
		const anomaly = episodeAnomalies.get(episodeAnomalyKey(program.malId, program.pid));
		const episodeNumber = anomaly && isAppliedEpisodeAnomaly(anomaly.kind) ? null : program.episodeNumber;
		const startsAt = Date.parse(program.startsAt);
		const endsAt = Date.parse(program.endsAt);
		const durationMinutes = Math.round((endsAt - startsAt) / 60_000);
		if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || durationMinutes < 1 || durationMinutes > 1_440) {
			return [];
		}
		const preOpenMinutes = anime.broadcast_room_pre_open_minutes ?? 5;
		const postCloseMinutes = anime.broadcast_room_post_close_minutes ?? 30;
		const postingOpensAt = startsAt - preOpenMinutes * 60_000;
		// 開場済みの枠もここでは除外しない: ローリング窓の先頭（昨日）に落ちた
		// 「昨夜開催されたばかりのルーム」も現在の選定の一部であり、除外すると
		// 陳腐化クリーンアップが正当な開催済みセッションを削除してしまう。
		// 開場済み行の扱い（既存は更新しない・新規は遡及作成）は保存側で行う。
		// 深夜アニメ慣習: 4時前の枠は前日の放送日として room_date を振る
		// （overrides / ensure_broadcast_room_session と同じ基準）
		const roomDate = jstBroadcastDate(program.startsAt);
		return [
			{
				anime_id: anime.id,
				room_date: roomDate,
				room_kind: "episode",
				room_key: roomDate,
				scheduled_at: program.startsAt,
				duration_minutes: durationMinutes,
				posting_opens_at: new Date(postingOpensAt).toISOString(),
				posting_closes_at: new Date(endsAt + postCloseMinutes * 60_000).toISOString(),
				schedule_source: "syobocal",
				source_program_id: program.pid,
				source_title_id: program.tid,
				source_channel_id: program.chid,
				source_channel_name: program.channelName,
				episode_number: episodeNumber,
				episode_title: program.subtitle,
				source_snapshot: {
					syobocal_pid: program.pid,
					syobocal_tid: program.tid,
					syobocal_chid: program.chid,
					channel_name: program.channelName,
					episode_number: episodeNumber,
					episode_title: program.subtitle,
					scheduled_at: program.startsAt,
					ends_at: program.endsAt,
					source_url: `https://cal.syoboi.jp/tid/${program.tid}`,
					captured_at: importedAt,
					// 元の Count と却下理由を残す（人がレビューして手動マッピングで直すための手がかり）
					...(anomaly
						? {
								episode_anomaly: {
									kind: anomaly.kind,
									applied: isAppliedEpisodeAnomaly(anomaly.kind),
									syobocal_count: anomaly.episodeNumber,
									detail: anomaly.detail,
								},
							}
						: {}),
				},
			},
		];
	});

	const byAnimeDate = new Map<string, (typeof rows)[number]>();
	for (const row of rows) {
		const key = `${row.anime_id}:${row.room_date}`;
		const current = byAnimeDate.get(key);
		if (!current || Date.parse(row.scheduled_at) < Date.parse(current.scheduled_at)) byAnimeDate.set(key, row);
	}
	return [...byAnimeDate.values()].sort(
		(left, right) => Date.parse(left.scheduled_at) - Date.parse(right.scheduled_at),
	);
}

async function saveBroadcastRoomSessions(
	supabase: ReturnType<typeof getSupabaseClient>,
	rows: ReturnType<typeof buildBroadcastRoomSessionRows>,
	window: { startDate: string; endDate: string },
	targetAnimeIds: readonly number[],
) {
	const animeIds = [...new Set(targetAnimeIds)];
	if (animeIds.length === 0) return;
	const existing: BroadcastRoomSessionRow[] = [];
	for (let start = 0; start < animeIds.length; start += DATABASE_BATCH_SIZE) {
		// PostgRESTのmax_rows(1000)対策: 1バッチ内でもページングして全件読む。
		// 取りこぼすと既存セッションがnewRows扱いになり、一意制約経由のupsertで
		// 凍結・開場済みガードを迂回した更新や、誤った陳腐化削除につながる。
		for (let page = 0; ; page += 1000) {
			const { data, error } = await supabase
				.from("broadcast_room_sessions")
				.select(
					"id,anime_id,room_key,schedule_source,source_program_id,schedule_frozen_at,scheduled_at,posting_opens_at",
				)
				.eq("room_kind", "episode")
				.in("anime_id", animeIds.slice(start, start + DATABASE_BATCH_SIZE))
				.order("id")
				.range(page, page + 999);
			if (error)
				throw new Error(`Could not read broadcast room sessions (apply migration 104 first): ${error.message}`);
			existing.push(...((data ?? []) as BroadcastRoomSessionRow[]));
			if (!data || data.length < 1000) break;
		}
	}
	const byPid = new Map(
		existing.flatMap((session) =>
			session.source_program_id === null ? [] : ([[session.source_program_id, session]] as const),
		),
	);
	const byAnimeDate = new Map(existing.map((session) => [`${session.anime_id}:${session.room_key}`, session]));
	const now = Date.now();
	type PlannedUpdate = { current: BroadcastRoomSessionRow; row: (typeof rows)[number] };
	const plannedUpdates: PlannedUpdate[] = [];
	const newRows: Record<string, unknown>[] = [];
	const usedExistingIds = new Set<string>();
	for (const row of rows) {
		const current = byPid.get(row.source_program_id) ?? byAnimeDate.get(`${row.anime_id}:${row.room_key}`);
		if (current) {
			// 開場済み・凍結済みでも「現在の選定に含まれる」ことに変わりはないので
			// used に数える（下の陳腐化削除の対象から外す）。更新はしない。
			usedExistingIds.add(current.id);
			if (current.schedule_frozen_at || Date.parse(current.posting_opens_at) <= now) continue;
			plannedUpdates.push({ current, row });
		} else {
			newRows.push(row);
		}
	}
	const staleCandidates = existing.filter(
		(session) =>
			session.schedule_source === "syobocal" &&
			!usedExistingIds.has(session.id) &&
			!session.schedule_frozen_at &&
			jstDate(session.scheduled_at) >= window.startDate &&
			jstDate(session.scheduled_at) < window.endDate,
	);
	const futureStaleIds = staleCandidates
		.filter((session) => Date.parse(session.posting_opens_at) > now)
		.map((session) => session.id);
	// 開場済み（過去）でも、同期ウィンドウ内で現在の選定に含まれないしょぼい由来
	// セッションは原則削除する: 最速局ロック導入前に作られた遅れネット局の枠が
	// 過去日付になって残存し、ルームログの最新話が別局の旧話にズレるのを防ぐ
	// （例: 猫と竜の読売テレビ8話が本来のTOKYO MX 8/22枠を差し置いて最新化）。
	// ただし投稿が付いたルームは履歴保全のため残し、件数だけ知らせる。
	const pastCandidates = staleCandidates.filter((session) => Date.parse(session.posting_opens_at) <= now);
	const sessionIdsWithPosts = new Set<string>();
	for (let start = 0; start < pastCandidates.length; start += DATABASE_BATCH_SIZE) {
		const ids = pastCandidates.slice(start, start + DATABASE_BATCH_SIZE).map((session) => session.id);
		const { data, error } = await supabase
			.from("posts")
			.select("broadcast_room_session_id")
			.in("broadcast_room_session_id", ids);
		if (error) throw new Error(`Could not check posts on stale held sessions: ${error.message}`);
		for (const row of (data ?? []) as { broadcast_room_session_id: string | null }[]) {
			if (row.broadcast_room_session_id) sessionIdsWithPosts.add(row.broadcast_room_session_id);
		}
	}
	const pastStaleIds = pastCandidates
		.filter((session) => !sessionIdsWithPosts.has(session.id))
		.map((session) => session.id);
	const keptHeldCount = pastCandidates.length - pastStaleIds.length;
	const staleIds = [...futureStaleIds, ...pastStaleIds];
	// 陳腐化行の削除は更新より先に行う: 番組が別日へ移動した先に、選定から外れた
	// 古い行が居座っていると (anime_id, room_date) の一意制約に当たる。
	for (let start = 0; start < staleIds.length; start += DATABASE_BATCH_SIZE) {
		const { error } = await supabase
			.from("broadcast_room_sessions")
			.delete()
			.in("id", staleIds.slice(start, start + DATABASE_BATCH_SIZE));
		if (error) throw new Error(`Could not remove stale room sessions: ${error.message}`);
	}
	// 日付が動かない更新は従来どおり一括。日付が動く更新は「移動先がいま空いている
	// 行」から 1 行ずつ適用する。休止で全話が 1 週後ろへずれると、9/20→9/27 の行を
	// 先に更新した時点でまだ 9/27 にいる次話の行と衝突する（正反対な君と僕 2 期で
	// 発生）。方向で並べ替えるだけでは、同じ作品で後ろへ動く行と前へ動く行が混在
	// したときに空いていない先へ書きに行けるため、実際の占有状況で判断する。
	// 相互入れ替えのように誰の移動先も空かない循環は、1 行を仮日付へ退避して解く。
	const toUpdateRow = (planned: PlannedUpdate) => ({ id: planned.current.id, ...planned.row });
	const unchangedDate = plannedUpdates.filter((planned) => planned.row.room_key === planned.current.room_key);
	await upsertBatches(supabase, "broadcast_room_sessions", unchangedDate.map(toUpdateRow), "id");
	const moveRow = async (planned: PlannedUpdate, row: Record<string, unknown>) => {
		const { error } = await supabase.from("broadcast_room_sessions").upsert(row, { onConflict: "id" });
		if (error) {
			throw new Error(
				`Could not move room session for anime ${planned.row.anime_id} from ${planned.current.room_key} to ${planned.row.room_key}: ${error.message}`,
			);
		}
	};
	const pending = plannedUpdates.filter((planned) => planned.row.room_key !== planned.current.room_key);
	// 実セッションが今どの日付を占めているか（selected 外の陳腐化行は上で削除済み）
	const staleIdSet = new Set(staleIds);
	const occupied = new Set(
		existing
			.filter((session) => !staleIdSet.has(session.id))
			.map((session) => `${session.anime_id}:${session.room_key}`),
	);
	const PARKING_ROOM_KEY = "1900-01-01";
	let movedCount = 0;
	while (pending.length > 0) {
		const index = pending.findIndex((planned) => !occupied.has(`${planned.row.anime_id}:${planned.row.room_key}`));
		if (index >= 0) {
			const planned = pending.splice(index, 1)[0] as PlannedUpdate;
			await moveRow(planned, toUpdateRow(planned));
			occupied.delete(`${planned.current.anime_id}:${planned.current.room_key}`);
			occupied.add(`${planned.row.anime_id}:${planned.row.room_key}`);
			movedCount += 1;
			continue;
		}
		// どの行も移動先が空いていない。真の循環（自分の元日付を別の pending 行が
		// 狙っている）なら 1 行を仮日付へ退避して席を空け、次の周回で本来の日付へ動かす。
		// 移動先を占めているのが pending 外の行（凍結済み・開場済み・投稿付きで保持等）
		// なら退避しても解けないので、無限ループにせず内容を添えて止める。
		const parkIndex = pending.findIndex(
			(candidate) =>
				candidate.current.room_key !== PARKING_ROOM_KEY &&
				!occupied.has(`${candidate.current.anime_id}:${PARKING_ROOM_KEY}`) &&
				pending.some(
					(other) =>
						other !== candidate &&
						other.row.anime_id === candidate.current.anime_id &&
						other.row.room_key === candidate.current.room_key,
				),
		);
		if (parkIndex < 0) {
			const blocked = pending
				.map(
					(planned) =>
						`anime ${planned.row.anime_id}: ${planned.current.room_key} -> ${planned.row.room_key}`,
				)
				.join(", ");
			throw new Error(
				`Could not move room sessions: destination dates are held by sessions outside this sync (${blocked})`,
			);
		}
		const parked = pending[parkIndex] as PlannedUpdate;
		// 退避は既存行の部分更新で行う。upsert だと必須列(anime_id 等)を欠いた挿入行として
		// 扱われ NOT NULL 制約に当たる。
		const { error: parkError } = await supabase
			.from("broadcast_room_sessions")
			.update({ room_key: PARKING_ROOM_KEY, room_date: PARKING_ROOM_KEY })
			.eq("id", parked.current.id);
		if (parkError) {
			throw new Error(
				`Could not park room session for anime ${parked.row.anime_id} from ${parked.current.room_key}: ${parkError.message}`,
			);
		}
		occupied.delete(`${parked.current.anime_id}:${parked.current.room_key}`);
		occupied.add(`${parked.current.anime_id}:${PARKING_ROOM_KEY}`);
		parked.current = { ...parked.current, room_key: PARKING_ROOM_KEY };
	}
	await upsertBatches(supabase, "broadcast_room_sessions", newRows, "anime_id,room_kind,room_key");
	console.log(
		`Saved ${plannedUpdates.length + newRows.length} future room snapshots${movedCount > 0 ? ` (${movedCount} moved to a new date)` : ""}; removed ${futureStaleIds.length} stale future and ${pastStaleIds.length} stale held sessions${keptHeldCount > 0 ? ` (kept ${keptHeldCount} with posts)` : ""}.`,
	);
}

async function pruneExpiredSyobocalPrograms(supabase: ReturnType<typeof getSupabaseClient>) {
	const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1_000).toISOString();
	const { error, count } = await supabase.from("syobocal_programs").delete({ count: "exact" }).lt("ends_at", cutoff);
	if (error) throw new Error(`Could not prune expired Syobocal program rows: ${error.message}`);
	console.log(`Pruned ${count ?? 0} Syobocal program rows older than seven days.`);
}

async function main() {
	const options = parseArgs(process.argv.slice(2));
	const season = `${options.year}-${options.season}`;
	const range = seasonRange(options.year, options.season);
	const importedAt = new Date().toISOString();
	const supabase = getSupabaseClient();
	const seasonRows = await fetchSeasonRows(supabase, season);
	const malIds = collectAnimeCatalogSeasonMalIds(seasonRows);
	if (malIds.length === 0) throw new Error(`No ODbL, Jikan or MAL source records found for ${season}.`);
	const records = await fetchSourceRecords(supabase, malIds);
	const candidates = catalogCandidates(records, malIds, options.year);
	const candidatesByMal = new Map(candidates.map((candidate) => [candidate.malId, candidate]));
	const candidateMalIds = new Set(candidates.map((candidate) => candidate.malId));
	const verifiedCandidateMalIds = new Set(
		candidates
			.filter((candidate) => candidate.titleBasis === "verified_source")
			.map((candidate) => candidate.malId),
	);
	console.log(
		`${season}: ${malIds.length} source identities, ${candidateMalIds.size} with Japanese title match candidates (${verifiedCandidateMalIds.size} from verified sources).`,
	);

	const [titles, manualMappings, existingMappings] = await Promise.all([
		fetchTitles(),
		readManualMappings(),
		fetchExistingMappings(supabase, malIds, options.dryRun),
	]);
	const windowStart = monthIndex(options.year, range.startMonth) - 1;
	const endDate = new Date(`${range.endDate}T00:00:00Z`);
	const windowEnd = monthIndex(endDate.getUTCFullYear(), endDate.getUTCMonth() + 1) + 1;
	const seasonalTitles = titles.filter((title) => {
		if (title.firstYear === null || title.firstMonth === null) return false;
		const index = monthIndex(title.firstYear, title.firstMonth);
		return index >= windowStart && index <= windowEnd;
	});
	const wikidata = await fetchWikidataProposals(malIds, candidatesByMal).catch((error) => {
		console.warn(
			`Wikidata mapping lookup failed; continuing with manual and exact-title matching: ${String(error)}`,
		);
		return [];
	});
	const wikipedia = await fetchWikipediaProposals(malIds, candidates, seasonalTitles).catch((error) => {
		console.warn(
			`Wikipedia/Wikidata mapping lookup failed; continuing without Wikipedia keyword mappings: ${String(error)}`,
		);
		return [];
	});
	const mapping = buildMappings(
		malIds,
		candidates,
		seasonalTitles,
		titles,
		manualMappings,
		existingMappings,
		wikidata,
		wikipedia,
	);
	console.log(
		`Syobocal: ${titles.length} titles fetched, ${seasonalTitles.length} near season, ${mapping.selected.length} confirmed mappings.`,
	);
	for (const line of mapping.review) console.warn(`REVIEW: ${line}`);

	const titleByTid = new Map(titles.map((title) => [title.tid, title] as const));
	const selectedTitleByTid = new Map(
		mapping.selected.flatMap((proposal) => {
			const title = titleByTid.get(proposal.tid);
			return title ? [[proposal.tid, title] as const] : [];
		}),
	);
	// Syobocal is the source of truth for the calendar and rooms: program slots
	// are synced for every confirmed primary mapping in the catalog, not just
	// the imported season, so continuing shows keep their schedule and shows
	// without current Syobocal programs disappear naturally.
	const onlyMalIds = options.onlyMalIds ? new Set(options.onlyMalIds) : null;
	const programMappings: ProgramSyncMapping[] = (
		options.syncPrograms
			? mergeProgramSyncMappings(mapping.selected, await fetchAllPrimaryMappings(supabase, options.dryRun))
			: mapping.selected
	).filter((entry) => !onlyMalIds || onlyMalIds.has(entry.malId));
	// Sorted for stable batch composition, so the per-batch response cache hits
	// across reruns of the same day.
	const programTids = [...new Set(programMappings.map((entry) => entry.tid))]
		.filter((tid) => titleByTid.has(tid))
		.sort((left, right) => left - right);
	const titlesToStore = [
		...new Map(
			[
				...seasonalTitles,
				...selectedTitleByTid.values(),
				...programTids.flatMap((tid) => {
					const title = titleByTid.get(tid);
					return title ? [title] : [];
				}),
			].map((title) => [title.tid, title]),
		).values(),
	];
	let programs: SyobocalProgram[] = [];
	let channels: SyobocalChannel[] = [];
	// The program window is purely rolling (yesterday through +91 days): with
	// catalog-wide mappings the season clamp would wrongly cut continuing shows.
	const rollingRange = options.syncPrograms ? rollingSyobocalProgramRange("1900-01-01", "2999-12-31") : null;
	const programRange =
		rollingRange && options.programSince && options.programSince < rollingRange.startDate
			? {
					startDate: options.programSince,
					endDate: rollingRange.endDate,
					apiRange: `${options.programSince.replaceAll("-", "")}_000000-${rollingRange.apiRange.split("-")[1]}`,
				}
			: rollingRange;
	if (programRange && programMappings.length > 0) {
		console.log(
			`Program sync range: ${programRange.startDate} through ${programRange.endDate} (end exclusive) for ${programTids.length} mapped titles.`,
		);
		programs = await fetchPrograms(programTids, programRange.apiRange);
		const allChannels = await fetchChannels();
		const usedChids = new Set(programs.map((program) => program.chid));
		channels = allChannels.filter((channel) => usedChids.has(channel.chid));
		const missingChids = [...usedChids].filter((chid) => !channels.some((channel) => channel.chid === chid));
		if (missingChids.length > 0) throw new Error(`Missing Syobocal channels: ${missingChids.join(", ")}`);
	}
	const animeRoomRows = programRange
		? await fetchAnimeRoomRows(supabase, [...new Set(programMappings.map((proposal) => proposal.malId))])
		: [];
	const primaryPrograms = selectPrimarySyobocalPrograms(
		programMappings,
		programTids.flatMap((tid) => {
			const title = titleByTid.get(tid);
			return title ? [title] : [];
		}),
		channels,
		programs,
	);
	const episodeAnomalies = collectEpisodeAnomalies(animeRoomRows, primaryPrograms);
	const roomSessionRows = buildBroadcastRoomSessionRows(animeRoomRows, primaryPrograms, importedAt, episodeAnomalies);
	const broadcastFieldsByMal = deriveBroadcastFieldsByMal(primaryPrograms);

	const selectedMalIdsForReview = new Set(mapping.selected.map((row) => row.malId));
	const unresolvedMalIds = [...candidateMalIds].filter((malId) => !selectedMalIdsForReview.has(malId));
	console.log(
		`Result: ${programs.length} rolling program slots, ${channels.length} channels, ${roomSessionRows.length} future room snapshots, ${unresolvedMalIds.length} unmapped entries with title candidates.`,
	);
	if (unresolvedMalIds.length > 0) {
		console.log("Unresolved MAL IDs:");
		for (const malId of unresolvedMalIds.slice(0, 25)) {
			const titleCandidates = candidates.filter((candidate) => candidate.malId === malId);
			console.log(`  ${malId}\t${titleCandidates.map((candidate) => candidate.title).join(" / ")}`);
		}
		if (unresolvedMalIds.length > 25) {
			console.log(`  ... ${unresolvedMalIds.length - 25} more; see the review report.`);
		}
	}
	if (episodeAnomalies.size > 0) {
		const byKind = new Map<string, number>();
		for (const anomaly of episodeAnomalies.values()) byKind.set(anomaly.kind, (byKind.get(anomaly.kind) ?? 0) + 1);
		const applied = [...episodeAnomalies.values()].filter((anomaly) =>
			isAppliedEpisodeAnomaly(anomaly.kind),
		).length;
		console.log(
			`Episode anomalies: ${episodeAnomalies.size} programs flagged for review, ${applied} left unnumbered (${[
				...byKind,
			]
				.map(([kind, count]) => `${kind} ${count}`)
				.join(", ")}).`,
		);
		for (const anomaly of [...episodeAnomalies.values()].slice(0, 15)) {
			console.log(
				`  mal ${anomaly.malId}\ttid ${anomaly.tid}\tpid ${anomaly.pid}\t${jstDate(anomaly.startsAt)}\tCount ${anomaly.episodeNumber}\t${anomaly.kind}: ${anomaly.detail}`,
			);
		}
		if (episodeAnomalies.size > 15) console.log(`  ... ${episodeAnomalies.size - 15} more; see the review report.`);
	}
	await writeReviewReport(season, malIds, candidates, titles, mapping.selected, mapping.review, programs.length, [
		...episodeAnomalies.values(),
	]);
	if (options.dryRun) {
		console.log("Dry run: no database rows were written.");
		return;
	}

	await upsertBatches(
		supabase,
		"syobocal_titles",
		titlesToStore.map((title) => ({
			tid: title.tid,
			source_url: `https://cal.syoboi.jp/tid/${title.tid}`,
			title: title.title,
			title_yomi: title.titleYomi,
			category: title.category,
			first_year: title.firstYear,
			first_month: title.firstMonth,
			first_channel: title.firstChannel,
			official_site_url: title.officialSiteUrl,
			official_x_url: title.officialXUrl,
			links: title.links,
			raw_data: title.raw,
			source_updated_at: toJstTimestamp(title.lastUpdate),
			imported_at: importedAt,
		})),
		"tid",
	);
	await saveMappings(supabase, mapping.proposals, mapping.selected);
	if (channels.length > 0) {
		await upsertBatches(
			supabase,
			"syobocal_channels",
			channels.map((channel) => ({
				chid: channel.chid,
				name: channel.name,
				epg_name: channel.epgName,
				channel_group_id: channel.channelGroupId,
				channel_number: channel.channelNumber,
				site_url: channel.siteUrl,
				epg_url: channel.epgUrl,
				raw_data: channel.raw,
				source_updated_at: toJstTimestamp(channel.lastUpdate),
				imported_at: importedAt,
			})),
			"chid",
		);
	}
	if (programs.length > 0) {
		await upsertBatches(
			supabase,
			"syobocal_programs",
			programs.map((program) => ({
				pid: program.pid,
				tid: program.tid,
				chid: program.chid,
				starts_at: program.startsAt,
				ends_at: program.endsAt,
				start_offset_seconds: program.startOffsetSeconds,
				episode_number: program.episodeNumber,
				subtitle: program.subtitle,
				program_comment: program.programComment,
				flags: program.flags,
				deleted: program.deleted,
				warning: program.warning,
				revision: program.revision,
				raw_data: program.raw,
				source_updated_at: toJstTimestamp(program.lastUpdate),
				imported_at: importedAt,
			})),
			"pid",
		);
	}
	let finalEpisodeCountByMal = new Map<number, number>();
	if (programRange) {
		await saveBroadcastRoomSessions(
			supabase,
			roomSessionRows,
			programRange,
			animeRoomRows.map((anime) => anime.id),
		);
		// 作品ルームに切り替わった作品に残った、投稿のない話数の枠を片づける（確定済みでも。理由は関数の説明）
		const leftovers = await removeLobbyLeftoverSessions(
			supabase,
			animeRoomRows.filter((anime) => anime.room_type === "global").map((anime) => anime.id),
		);
		if (leftovers.sessionIds.length > 0) {
			console.log(
				`Removed ${leftovers.sessionIds.length} leftover episode sessions and ${leftovers.roomIds.length} empty episode rooms of lobby anime.`,
			);
		}
		await pruneExpiredSyobocalPrograms(supabase);
		finalEpisodeCountByMal = await deriveFinalEpisodeCounts(
			supabase,
			animeRoomRows,
			programMappings,
			titleByTid,
			new Date(),
		);
		console.log(`Confirmed final episode counts from Syobocal sessions: ${finalEpisodeCountByMal.size} titles.`);
	}
	// 番組データを取得しない実行（シーズン照合のみ）では放送情報を導出できない。
	// normalized_data は丸ごと置き換わるので、既存レコードの放送情報を温存する。
	const existingBroadcastByMal = new Map<number, Record<string, unknown>>();
	const existingFinalEpisodeCountByMal = new Map<number, Record<string, unknown>>();
	{
		const selectedIds = mapping.selected.map((proposal) => proposal.malId);
		for (let start = 0; start < selectedIds.length; start += DATABASE_BATCH_SIZE) {
			const { data, error } = await supabase
				.from("anime_source_records")
				.select("mal_id,normalized_data")
				.eq("source", "syobocal")
				.in("mal_id", selectedIds.slice(start, start + DATABASE_BATCH_SIZE));
			if (error) throw new Error(`Could not read existing Syobocal source records: ${error.message}`);
			for (const row of (data ?? []) as { mal_id: number; normalized_data: Record<string, unknown> }[]) {
				const normalized = row.normalized_data;
				// 確定話数は番組同期（--sync-programs）だけが導出するので、シーズン照合だけの実行でも温存する
				if (normalized?.["episode_count_basis"] === "final") {
					existingFinalEpisodeCountByMal.set(row.mal_id, {
						episode_count: normalized["episode_count"],
						episode_count_basis: "final",
					});
				}
				if (normalized?.["broadcast_day"] === undefined) continue;
				existingBroadcastByMal.set(row.mal_id, {
					broadcast_day: normalized["broadcast_day"],
					broadcast_time: normalized["broadcast_time"] ?? null,
					broadcast_station: normalized["broadcast_station"] ?? null,
					broadcast_duration_minutes: normalized["broadcast_duration_minutes"] ?? null,
				});
			}
		}
	}
	const sourceRows = mapping.selected.flatMap((proposal) => {
		const title = selectedTitleByTid.get(proposal.tid);
		if (!title) return [];
		const verifiedWikipedia = wikipedia.find(
			(candidate) => candidate.malId === proposal.malId && candidate.tid === proposal.tid,
		);
		const resources = verifiedWikipedia ? [{ name: "Wikipedia", url: verifiedWikipedia.sourceUrl }] : [];
		return [
			{
				mal_id: proposal.malId,
				source: "syobocal",
				source_version: title.lastUpdate ?? importedAt.slice(0, 10),
				source_url: `https://cal.syoboi.jp/tid/${title.tid}`,
				source_updated_at: dateOnly(title.lastUpdate),
				normalized_data: {
					syobocal_tid: title.tid,
					season,
					title: proposal.useForTitle ? title.title : null,
					title_ja: proposal.useForTitle ? title.title : null,
					// 読みは表示題の採用判定(useForTitle)と無関係に正しい
					// （同一作品の読みであることはマッピング確定で保証される）ため
					// 常に保存する。かな検索のカバレッジに直結する。
					title_yomi: title.titleYomi,
					official_site_url: title.officialSiteUrl,
					official_site_url_inferred: title.officialSiteUrlInferred,
					official_x_url: title.officialXUrl,
					wikipedia_url: verifiedWikipedia?.sourceUrl ?? null,
					resources,
					// 地上波最速主局の放送情報（曜日・時刻・局名）。導出できない実行では既存値
					...(broadcastFieldsByMal.get(proposal.malId) ?? existingBroadcastByMal.get(proposal.malId) ?? {}),
					...(finalEpisodeCountByMal.has(proposal.malId)
						? {
								episode_count: String(finalEpisodeCountByMal.get(proposal.malId)),
								episode_count_basis: "final",
							}
						: (existingFinalEpisodeCountByMal.get(proposal.malId) ?? {})),
				},
				imported_at: importedAt,
			},
		];
	});
	await upsertBatches(supabase, "anime_source_records", sourceRows, "mal_id,source");
	// 継続作品（今季シーズン外の確定マッピング）のしょぼいソースレコードにも
	// 主局の放送情報（曜日・時刻・局名）を反映する。今季分は sourceRows が
	// 丸ごと書き換えるので、ここでは放送フィールドだけを既存レコードへ
	// マージし、タイトル等の他フィールドは温存する。
	const seasonSourceMalIds = new Set(sourceRows.map((row) => row.mal_id));
	const continuingMalIds = [...broadcastFieldsByMal.keys()].filter((malId) => !seasonSourceMalIds.has(malId));
	let continuingUpdated = 0;
	for (let start = 0; start < continuingMalIds.length; start += DATABASE_BATCH_SIZE) {
		const { data, error } = await supabase
			.from("anime_source_records")
			.select("mal_id,normalized_data")
			.eq("source", "syobocal")
			.in("mal_id", continuingMalIds.slice(start, start + DATABASE_BATCH_SIZE));
		if (error) throw new Error(`Could not read continuing Syobocal source records: ${error.message}`);
		for (const row of (data ?? []) as { mal_id: number; normalized_data: Record<string, unknown> | null }[]) {
			const fields = broadcastFieldsByMal.get(row.mal_id);
			if (!fields) continue;
			const normalized = row.normalized_data ?? {};
			if (
				normalized["broadcast_day"] === fields.broadcast_day &&
				normalized["broadcast_time"] === fields.broadcast_time &&
				normalized["broadcast_station"] === fields.broadcast_station &&
				normalized["broadcast_duration_minutes"] === fields.broadcast_duration_minutes
			) {
				continue;
			}
			const { error: updateError } = await supabase
				.from("anime_source_records")
				.update({ normalized_data: { ...normalized, ...fields }, imported_at: importedAt })
				.eq("source", "syobocal")
				.eq("mal_id", row.mal_id);
			if (updateError) {
				throw new Error(`Could not update continuing Syobocal broadcast fields: ${updateError.message}`);
			}
			continuingUpdated += 1;
		}
	}
	if (continuingUpdated > 0) {
		console.log(`Updated broadcast fields on ${continuingUpdated} continuing Syobocal source records.`);
	}
	// 今季シーズン外（放送を終えた前クール作品等）の確定話数も既存レコードへマージする
	const finalCountMalIds = [...finalEpisodeCountByMal.keys()].filter((malId) => !seasonSourceMalIds.has(malId));
	let finalCountUpdated = 0;
	for (let start = 0; start < finalCountMalIds.length; start += DATABASE_BATCH_SIZE) {
		const { data, error } = await supabase
			.from("anime_source_records")
			.select("mal_id,normalized_data")
			.eq("source", "syobocal")
			.in("mal_id", finalCountMalIds.slice(start, start + DATABASE_BATCH_SIZE));
		if (error) throw new Error(`Could not read Syobocal source records for final episode counts: ${error.message}`);
		for (const row of (data ?? []) as { mal_id: number; normalized_data: Record<string, unknown> | null }[]) {
			const episodeCount = String(finalEpisodeCountByMal.get(row.mal_id));
			const normalized = row.normalized_data ?? {};
			if (normalized["episode_count"] === episodeCount && normalized["episode_count_basis"] === "final") continue;
			const { error: updateError } = await supabase
				.from("anime_source_records")
				.update({
					normalized_data: { ...normalized, episode_count: episodeCount, episode_count_basis: "final" },
					imported_at: importedAt,
				})
				.eq("source", "syobocal")
				.eq("mal_id", row.mal_id);
			if (updateError) {
				throw new Error(`Could not update Syobocal final episode count: ${updateError.message}`);
			}
			finalCountUpdated += 1;
		}
	}
	if (finalCountUpdated > 0) {
		console.log(`Recorded final episode counts on ${finalCountUpdated} Syobocal source records.`);
	}
	const selectedMalIds = new Set(mapping.selected.map((proposal) => proposal.malId));
	const staleMalIds = malIds.filter((malId) => !selectedMalIds.has(malId));
	for (let start = 0; start < staleMalIds.length; start += DATABASE_BATCH_SIZE) {
		const { error } = await supabase
			.from("anime_source_records")
			.delete()
			.eq("source", "syobocal")
			.in("mal_id", staleMalIds.slice(start, start + DATABASE_BATCH_SIZE));
		if (error) throw new Error(`Could not remove stale Syobocal source records: ${error.message}`);
	}
	console.log(`Saved Syobocal snapshots and ${mapping.selected.length} resolved source records.`);
}

main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
