import { createClient } from "@supabase/supabase-js";
import { isAnnictWorkInfoPage, parseAnnictStreamingLinks } from "../src/lib/annict-streaming.ts";
import type { StreamingLinkMap } from "../src/lib/streaming-services.ts";
import { fetchWithRetry } from "../src/lib/utils/http-retry.ts";

// 作品ページの「配信」に出すリンクを、Annict の作品の「情報」ページから集める（#692）。
//
// - 配信サービスへのリンクは Annict の API に無い。API 利用規約の第8条が、robots.txt とレート制限
//   （サイトは1分300回、直列）を守ってサイトから取ることを認めている。ここでは1分150回までにする。
// - 利用者の感想などが載らない /works/:id/info だけを読む。
// - 1作品の links を丸ごと置き換えるので、Annict から消えたリンクはこちらからも消える。
//   ページの作りが変わって全部消えるのを防ぐため、リンクのあった作品がまとめて空になったら書かずに止める。
//
// 対象は Annict の作品が分かっているもの（anime_source_records の source='annict'。import:annict が入れる）。
// LOCAL ONLY. 外部サイト巡回系と同じく GitHub Actions からは実行しない。

const REQUEST_INTERVAL_MS = 400;
const DATABASE_PAGE_SIZE = 1000;
const SAVE_BATCH_SIZE = 50;
/** この数以上の作品にリンクがあったのに、その全部が空になったら、ページの作りが変わったとみなす */
const SUSPICIOUS_LOSS_COUNT = 10;
/** 続けてこの数だけ読めなかったら、Annict が落ちているか断られているとみなして止める */
const MAX_CONSECUTIVE_FAILURES = 5;

type Options = { seasons: string[]; staleDays: number | null; limit: number | null; dryRun: boolean };
type Target = { animeId: number; title: string; annictIds: number[]; checkedAt: string | null; hadLinks: boolean };
type Result = { target: Target; links: StreamingLinkMap };

const USAGE =
	"Usage: pnpm import:streaming-links -- (--season 2026-fall ... | --stale-days 28) [--limit 3200] [--dry-run]";

function parseArgs(argv: string[]): Options {
	const options: Options = { seasons: [], staleDays: null, limit: null, dryRun: false };
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		const next = argv[index + 1];
		if (arg === "--") continue;
		if (arg === "--dry-run") {
			options.dryRun = true;
			continue;
		}
		if (arg === "--season" && next && /^\d{4}-(winter|spring|summer|fall)$/.test(next)) {
			options.seasons.push(next);
			index += 1;
			continue;
		}
		if ((arg === "--stale-days" || arg === "--limit") && next && /^\d+$/.test(next)) {
			options[arg === "--limit" ? "limit" : "staleDays"] = Number(next);
			index += 1;
			continue;
		}
		throw new Error(`Unknown or invalid argument: ${arg} ${next ?? ""}\n${USAGE}`);
	}
	if (options.seasons.length === 0 && options.staleDays === null) throw new Error(USAGE);
	return options;
}

function getSupabaseClient() {
	const supabaseUrl = process.env["PUBLIC_SUPABASE_URL"] ?? process.env["SUPABASE_URL"];
	const secretKey = process.env["SUPABASE_SECRET_KEY"] ?? process.env["SUPABASE_SERVICE_ROLE_KEY"];
	if (!supabaseUrl || !secretKey) {
		throw new Error(
			"Set PUBLIC_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY).",
		);
	}
	return createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

type Supabase = ReturnType<typeof getSupabaseClient>;

function sleep(ms: number) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readAll<Row>(
	label: string,
	page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<Row[]> {
	const rows: Row[] = [];
	for (let start = 0; ; start += DATABASE_PAGE_SIZE) {
		const { data, error } = await page(start, start + DATABASE_PAGE_SIZE - 1);
		if (error) throw new Error(`Could not read ${label}: ${error.message}`);
		const batch = (data ?? []) as Row[];
		rows.push(...batch);
		if (batch.length < DATABASE_PAGE_SIZE) return rows;
	}
}

async function fetchTargets(supabase: Supabase, options: Options): Promise<Target[]> {
	const [records, animeRows, checked] = await Promise.all([
		readAll<{ mal_id: number; annict_ids: unknown }>("Annict source records", (from, to) =>
			supabase
				.from("anime_source_records")
				.select("mal_id,annict_ids:normalized_data->annict_ids")
				.eq("source", "annict")
				.order("mal_id")
				.range(from, to),
		),
		readAll<{ id: number; mal_id: number | null; title: string }>("anime rows", (from, to) => {
			const query = supabase.from("anime").select("id,mal_id,title");
			return (options.seasons.length > 0 ? query.in("season", options.seasons) : query)
				.order("id")
				.range(from, to);
		}),
		readAll<{ anime_id: number; links: StreamingLinkMap; checked_at: string }>("streaming links", (from, to) =>
			supabase
				.from("anime_streaming_links")
				.select("anime_id,links,checked_at")
				.order("anime_id")
				.range(from, to),
		),
	]);
	const annictIdsByMalId = new Map(
		records.map((record) => [
			record.mal_id,
			Array.isArray(record.annict_ids)
				? record.annict_ids.filter((id): id is number => Number.isInteger(id))
				: [],
		]),
	);
	const checkedByAnimeId = new Map(checked.map((row) => [row.anime_id, row]));
	const staleBefore = options.staleDays === null ? null : Date.now() - options.staleDays * 24 * 60 * 60 * 1000;

	return (
		animeRows
			.flatMap((anime): Target[] => {
				const annictIds = anime.mal_id === null ? [] : (annictIdsByMalId.get(anime.mal_id) ?? []);
				if (annictIds.length === 0) return [];
				const previous = checkedByAnimeId.get(anime.id);
				if (previous && staleBefore !== null && Date.parse(previous.checked_at) >= staleBefore) return [];
				return [
					{
						animeId: anime.id,
						title: anime.title,
						annictIds,
						checkedAt: previous?.checked_at ?? null,
						hadLinks: Object.keys(previous?.links ?? {}).length > 0,
					},
				];
			})
			// まだ確かめていない作品、確かめた日が古い作品の順。--limit で区切っても順番に一巡する
			.sort((left, right) => (left.checkedAt ?? "").localeCompare(right.checkedAt ?? ""))
			.slice(0, options.limit ?? undefined)
	);
}

let nextRequestAt = 0;

/** 1つの Annict 作品のリンク。作品が統合・削除されていれば（404）リンクなしとして扱う */
async function fetchAnnictLinks(annictId: number): Promise<StreamingLinkMap> {
	await sleep(Math.max(0, nextRequestAt - Date.now()));
	nextRequestAt = Date.now() + REQUEST_INTERVAL_MS;
	const response = await fetchWithRetry(`https://annict.com/works/${annictId}/info`, {
		headers: { Accept: "text/html" },
	});
	if (response.status === 404 || response.status === 410) return {};
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const html = await response.text();
	if (!isAnnictWorkInfoPage(html, annictId))
		throw new Error("not a work info page (the page layout may have changed)");
	return parseAnnictStreamingLinks(html);
}

async function save(supabase: Supabase, results: Result[], dryRun: boolean): Promise<void> {
	const withLinksBefore = results.filter(({ target }) => target.hadLinks);
	if (
		withLinksBefore.length >= SUSPICIOUS_LOSS_COUNT &&
		withLinksBefore.every(({ links }) => Object.keys(links).length === 0)
	) {
		throw new Error(
			`All ${withLinksBefore.length} works that had links lost them; the Annict page layout may have changed. Nothing was saved for this batch.`,
		);
	}
	if (dryRun || results.length === 0) return;
	const checkedAt = new Date().toISOString();
	const { error } = await supabase
		.from("anime_streaming_links")
		.upsert(results.map(({ target, links }) => ({ anime_id: target.animeId, links, checked_at: checkedAt })));
	if (error) throw new Error(`Could not save streaming links: ${error.message}`);
}

async function main() {
	const options = parseArgs(process.argv.slice(2));
	const supabase = getSupabaseClient();
	const targets = await fetchTargets(supabase, options);
	console.log(`${targets.length} works to check${options.dryRun ? " (dry run)" : ""}`);

	const counts = new Map<string, number>();
	let withLinks = 0;
	let failed = 0;
	let consecutiveFailures = 0;
	let batch: Result[] = [];
	for (const [index, target] of targets.entries()) {
		try {
			const links: StreamingLinkMap = {};
			// 同じ MAL の作品に Annict の作品が複数あれば、先の作品のリンクを優先して合わせる
			for (const annictId of target.annictIds)
				Object.assign(links, { ...(await fetchAnnictLinks(annictId)), ...links });
			batch.push({ target, links });
			consecutiveFailures = 0;
			const services = Object.keys(links);
			if (services.length > 0) withLinks += 1;
			for (const service of services) counts.set(service, (counts.get(service) ?? 0) + 1);
		} catch (cause) {
			// 読めなかった作品は前のリンクを残し、次の回に確かめ直す
			failed += 1;
			consecutiveFailures += 1;
			console.warn(`skipped ${target.title} (anime ${target.animeId}): ${(cause as Error).message}`);
			if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
				await save(supabase, batch, options.dryRun);
				throw new Error(`${MAX_CONSECUTIVE_FAILURES} works in a row could not be read; stopping.`);
			}
		}
		if (batch.length >= SAVE_BATCH_SIZE) {
			await save(supabase, batch, options.dryRun);
			batch = [];
		}
		if ((index + 1) % 500 === 0) console.log(`${index + 1}/${targets.length}`);
	}
	await save(supabase, batch, options.dryRun);

	console.log(
		JSON.stringify({ checked: targets.length - failed, withLinks, failed, services: Object.fromEntries(counts) }),
	);
}

main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
