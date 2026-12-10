/**
 * 相対時間を日本語で返す
 * 例: "2分前", "3時間前", "昨日", "4月10日"
 */
/**
 * 投稿からの経過（「3分前」「2時間前」「3日前」）。7 日以上前は日付（今年は「12月3日」、それより前は「2025年12月3日」）。
 * 日付は JST で出す（サーバーとブラウザで食い違わないように）
 */
export function formatRelativeTime(dateString: string, now: Date = new Date()): string {
	const date = new Date(dateString);
	const diffSeconds = Math.floor((now.getTime() - date.getTime()) / 1000);

	if (diffSeconds <= 0) return "たった今";
	if (diffSeconds < 60) return `${diffSeconds}秒前`;
	if (diffSeconds < 3600) return `${Math.floor(diffSeconds / 60)}分前`;
	if (diffSeconds < 86400) return `${Math.floor(diffSeconds / 3600)}時間前`;
	if (diffSeconds < 604800) return `${Math.floor(diffSeconds / 86400)}日前`;

	const post = jstParts(date);
	const monthDay = `${post.month}月${post.day}日`;
	return post.year === jstParts(now).year ? monthDay : `${post.year}年${monthDay}`;
}

export function formatBroadcastRelativeTime(commentCreatedAt: string | Date, broadcastStartAt: string | Date): string {
	const commentMs = new Date(commentCreatedAt).getTime();
	const broadcastMs = new Date(broadcastStartAt).getTime();
	const diffSeconds = Math.round((commentMs - broadcastMs) / 1000);
	const sign = diffSeconds < 0 ? "-" : "+";
	const abs = Math.abs(diffSeconds);
	const minutes = Math.floor(abs / 60);
	const seconds = abs % 60;
	return `${sign}${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * 投稿文字数のクラス名を返す（色変化用）
 */
export function charCountClass(length: number, max: number): string {
	if (max <= 0) throw new Error("max must be > 0");
	const ratio = length / max;
	if (ratio >= 1) return "danger";
	if (ratio >= 0.9) return "warning";
	return "";
}

const POST_TIME_JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** JST の年月日と時刻。サーバー（UTC）とブラウザで表示が食い違わないよう、TZ に依存せず計算する */
function jstParts(value: string | Date) {
	const date = new Date(new Date(value).getTime() + POST_TIME_JST_OFFSET_MS);
	return {
		year: date.getUTCFullYear(),
		month: date.getUTCMonth() + 1,
		day: date.getUTCDate(),
		clock: `${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}`,
		seconds: String(date.getUTCSeconds()).padStart(2, "0"),
	};
}

/** 投稿の日時（JST の「2026/10/21 21:03:05」）。時刻の title に出す */
export function formatPostDateTime(value: string | Date): string {
	const post = jstParts(value);
	return `${post.year}/${post.month}/${post.day} ${post.clock}:${post.seconds}`;
}

/** 人数などの数を「12,345」と区切って出す */
export function formatCount(value: number): string {
	return value.toLocaleString("ja-JP");
}

/** 狭い場所向けの短い表記。1万未満は「9,999」、それ以上は「1.2万」「345万」「1.2億」 */
export function formatCompactCount(value: number): string {
	if (value < 10_000) return formatCount(value);
	const [unit, label] = value < 100_000_000 ? [10_000, "万"] : [100_000_000, "億"];
	const scaled = value / unit;
	// 10未満は小数1桁まで（切り捨てて、実際より多く見せない）
	const text = scaled < 10 ? (Math.floor(scaled * 10) / 10).toString() : Math.floor(scaled).toString();
	return `${text}${label}`;
}
