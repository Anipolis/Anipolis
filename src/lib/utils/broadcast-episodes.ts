import type { BroadcastRoomOverride } from "#lib/types.ts";

export type BroadcastOverrideKind = BroadcastRoomOverride["override_kind"];

export interface BroadcastEpisodeSlot {
	date: string;
	start: number | null;
	end: number | null;
	label: string | null;
}

interface BroadcastEpisodeInput {
	airedFrom: string;
	airedTo: string | null;
	broadcastDay: number | null;
	broadcastTime: string | null;
	episodeCount: string | null;
	overrides?: BroadcastRoomOverride[];
	today?: Date;
}

interface ResolveBroadcastEpisodeInput extends BroadcastEpisodeInput {
	date: string;
}

function toDateStr(date: Date): string {
	const y = date.getFullYear();
	const m = String(date.getMonth() + 1).padStart(2, "0");
	const d = String(date.getDate()).padStart(2, "0");
	return `${y}-${m}-${d}`;
}

function parseDate(value: string): Date {
	return new Date(`${value.slice(0, 10)}T00:00:00`);
}

function broadcastHour(value: string | null): number {
	const match = value?.match(/^(\d{1,2}):([0-5]\d)/);
	return match ? Number(match[1]) : 0;
}

function actualBroadcastDate(roomDate: Date, broadcastTime: string | null): Date {
	const actual = new Date(roomDate);
	if (broadcastHour(broadcastTime) >= 24) actual.setDate(actual.getDate() + 1);
	return actual;
}

export function inferBroadcastOverrideKind(override: BroadcastRoomOverride): BroadcastOverrideKind {
	if (override.override_kind) return override.override_kind;
	if (override.is_cancelled) return "cancelled";
	if (
		override.episode_start != null &&
		override.episode_end != null &&
		override.episode_end > override.episode_start
	) {
		return "marathon";
	}
	if (override.episode_label || override.episode_count_increment === 0) return "recap";
	if (
		override.broadcast_time ||
		override.duration_minutes != null ||
		override.pre_open_minutes != null ||
		override.post_close_minutes != null
	) {
		return "time_change";
	}
	return "custom";
}

export function formatBroadcastOverrideKindLabel(override: BroadcastRoomOverride): string {
	switch (inferBroadcastOverrideKind(override)) {
		case "cancelled":
			return "放送休止";
		case "recap":
			return "総集編/特別編";
		case "time_change":
			return "放送時間変更";
		case "marathon":
			return "一挙放送";
		default:
			return "詳細設定";
	}
}

export function formatBroadcastOverrideAnnouncement(override: BroadcastRoomOverride): string {
	const customLabel = override.announcement_label?.trim();
	if (customLabel) return customLabel;

	switch (inferBroadcastOverrideKind(override)) {
		case "cancelled":
			return "今週は放送休止";
		case "recap":
			return normalizedBroadcastEpisodeLabel(override) ?? "総集編/特別編";
		case "time_change":
			return override.broadcast_time ? `放送時間変更：${override.broadcast_time}〜` : "放送時間変更";
		case "marathon":
			return formatBroadcastOverrideEpisodeSummary(override) ?? "一挙放送";
		default:
			return override.note?.trim() || "イレギュラー放送";
	}
}

export function normalizedBroadcastEpisodeLabel(override: BroadcastRoomOverride | undefined): string | null {
	const label = override?.episode_label?.trim();
	if (label) return label;
	if (!override) return null;
	if (inferBroadcastOverrideKind(override) === "recap" || override.episode_count_increment === 0) return "総集編";
	return null;
}

function episodeIncrement(override: BroadcastRoomOverride | undefined): number {
	if (!override) return 1;
	if (override.episode_count_increment != null) return override.episode_count_increment;
	return normalizedBroadcastEpisodeLabel(override) ? 0 : 1;
}

/** 話数の書き方（「第3話」「第1話〜第3話」）。ルームのログ・管理画面・カレンダーでそろえる */
export function formatEpisodeRange(start: number, end: number): string {
	return start === end ? `第${start}話` : `第${start}話〜第${end}話`;
}

export function formatBroadcastOverrideEpisodeSummary(override: BroadcastRoomOverride): string | null {
	const label = normalizedBroadcastEpisodeLabel(override);
	if (override.episode_start != null && override.episode_end != null) {
		const episode = formatEpisodeRange(override.episode_start, override.episode_end);
		const suffix = inferBroadcastOverrideKind(override) === "marathon" ? " 一挙放送" : "";
		return label ? `${episode}${suffix} ${label}` : `${episode}${suffix}`;
	}
	return label;
}

export function isMarathonEpisodeSlot(slot: BroadcastEpisodeSlot): boolean {
	return slot.start != null && slot.end != null && slot.end !== slot.start;
}

export function formatMarathonBadge(_slot: BroadcastEpisodeSlot): string {
	return "一挙放送";
}

export interface EpisodeSlotDisplay {
	/** 「第10話」「第1話〜第3話」。番号が無い枠（総集編など）は null */
	episode: string | null;
	/** 「全20話」。1話だけの枠で、総話数が分かり、番号が総話数を超えないときだけ */
	total: string | null;
	/** 「一挙放送」。話数の範囲を放送する枠だけ */
	marathon: string | null;
	/** 総集編・特別編などのラベル。話数の範囲と一緒に入っていても出す */
	label: string | null;
}

/**
 * カレンダーの1行に出す話数。「10/20」は日付に読めるので使わず、総話数が分からない作品も
 * 同じ「第N話」にそろえる。一挙放送は「一挙放送」と範囲（「第1話〜第3話」）を別に返し、総話数は付けない
 */
export function formatEpisodeSlotDisplay(slot: BroadcastEpisodeSlot, totalEpisodes: string | null): EpisodeSlotDisplay {
	const label = slot.label?.trim() || null;
	if (slot.start == null || slot.end == null) return { episode: null, total: null, marathon: null, label };
	const marathon = isMarathonEpisodeSlot(slot) ? formatMarathonBadge(slot) : null;
	// 総話数を超える番号（通し番号や古い総話数）に総話数を添えると「第22話（全13話）」のような矛盾になる（#246）
	const totalCount = totalEpisodes ? Number.parseInt(totalEpisodes, 10) : Number.NaN;
	const total =
		marathon === null && Number.isInteger(totalCount) && totalCount > 0 && slot.end <= totalCount
			? `全${totalCount}話`
			: null;
	return { episode: formatEpisodeRange(slot.start, slot.end), total, marathon, label };
}

export function generateBroadcastEpisodeSlots({
	airedFrom,
	airedTo,
	broadcastDay,
	broadcastTime,
	episodeCount,
	overrides = [],
	today = new Date(),
}: BroadcastEpisodeInput): BroadcastEpisodeSlot[] {
	const start = parseDate(airedFrom);
	const end = airedTo ? parseDate(airedTo) : today;
	const cutoff = end < today ? end : today;
	const cutoffKey = toDateStr(cutoff);
	const startKey = toDateStr(start);

	const slotDates = new Set<string>();
	if (broadcastDay != null) {
		const first = new Date(start);
		if (broadcastHour(broadcastTime) >= 24) first.setDate(first.getDate() - 1);

		while (
			first.getDay() !== broadcastDay ||
			actualBroadcastDate(first, broadcastTime).getTime() < start.getTime()
		) {
			first.setDate(first.getDate() + 1);
		}

		const cur = new Date(first);
		while (cur <= cutoff) {
			slotDates.add(toDateStr(cur));
			cur.setDate(cur.getDate() + 7);
		}
	}

	for (const override of overrides) {
		const date = override.room_date.slice(0, 10);
		if (date >= startKey && date <= cutoffKey) slotDates.add(date);
	}

	const overrideByDate = new Map(overrides.map((override) => [override.room_date.slice(0, 10), override]));
	const maxEp = episodeCount ? parseInt(episodeCount, 10) : null;
	const cap = (n: number) => (maxEp != null && !Number.isNaN(maxEp) && n > maxEp ? maxEp : n);

	let episodeCounter = 1;
	return [...slotDates]
		.sort()
		.map((date): BroadcastEpisodeSlot | null => {
			const override = overrideByDate.get(date);
			if (override?.is_cancelled) return null;
			const label = normalizedBroadcastEpisodeLabel(override);

			if (override?.episode_start != null && override.episode_end != null) {
				episodeCounter = override.episode_end + 1;
				return { date, start: cap(override.episode_start), end: cap(override.episode_end), label };
			}

			const increment = episodeIncrement(override);
			const slot = label
				? { date, start: null, end: null, label }
				: { date, start: cap(episodeCounter), end: cap(episodeCounter), label: null };
			episodeCounter += increment;
			return slot;
		})
		.filter((slot): slot is BroadcastEpisodeSlot => slot !== null);
}

export type AnchoredNumberingMismatch = { kind: "underflow"; date: string } | { kind: "leftover"; firstNumber: number };

/**
 * しょぼい由来の話数（アンカー）から過去方向へ週次逆算して、同期開始前の
 * 日付に話数を振る。オーバーライドを尊重する:
 * - episode_start/end 明示 → その値を採用し、そこから再逆算
 * - 総集編等（話数進行なしのラベル） → 番号を振らず、カウントも消費しない
 * 前方カウントと違い、誤差が出るとしても最古側に寄る。整合しない場合は
 * mismatch を返す（underflow=第1話より前に到達 / leftover=最古が第1話にならない）。
 * slots は日付昇順で渡すこと。渡した slots の要素の start/end は破壊的に更新される
 * （返り値は mismatch のみで、番号は slots 側に書き込まれる）。
 */
export function inferEpisodeNumbersBackward(
	slots: BroadcastEpisodeSlot[],
	overrides: ReadonlyMap<string, BroadcastRoomOverride>,
): AnchoredNumberingMismatch | null {
	const anchorIndex = slots.findIndex((slot) => slot.start != null);
	if (anchorIndex <= 0) {
		// アンカー無し、またはアンカーより前の日付が無い
		// （anchorIndex === 0 なら findIndex の条件から slots[0].start は必ず非 null）
		const first = anchorIndex === 0 ? slots[0]?.start : null;
		if (first != null && first > 1) return { kind: "leftover", firstNumber: first };
		return null;
	}
	let mismatch: AnchoredNumberingMismatch | null = null;
	let current = slots[anchorIndex]?.start ?? 1;
	for (let index = anchorIndex - 1; index >= 0; index -= 1) {
		const slot = slots[index];
		if (!slot) continue;
		const override = overrides.get(slot.date);
		if (slot.start != null) {
			// 既に番号を持つ（別の実セッション等）→ 再アンカー
			current = slot.start;
			continue;
		}
		if (override?.episode_start != null && override.episode_end != null) {
			slot.start = override.episode_start;
			slot.end = override.episode_end;
			current = override.episode_start;
			continue;
		}
		if (slot.label != null || (override && normalizedBroadcastEpisodeLabel(override) !== null)) {
			// 総集編・特番等: 番号なし・カウント消費なし。slot.label はオーバーライド
			// 由来のほか、しょぼいが話数を付けずサブタイトルだけ付けた枠（「特番」等）
			// も含む — しょぼい絶対の原則では話数なし枠は通常話ではない。
			continue;
		}
		const candidate = current - 1;
		if (candidate < 1) {
			// 数えられる話数より掲載日が多い: 未登録の総集編・特番が疑われる
			mismatch = mismatch ?? { kind: "underflow", date: slot.date };
			continue;
		}
		slot.start = candidate;
		slot.end = candidate;
		current = candidate;
	}
	if (!mismatch) {
		const firstNumbered = slots.find((slot) => slot.start != null);
		if (firstNumbered && (firstNumbered.start ?? 1) > 1) {
			// 最古の掲載日が第1話にならない: 休止週の未登録などが疑われる
			mismatch = { kind: "leftover", firstNumber: firstNumbered.start ?? 1 };
		}
	}
	return mismatch;
}

/**
 * アンカー（しょぼい話数）が1件も無い作品向けの前進カウント。同期開始前に
 * 放送を終えた作品はしょぼいが過去に遡れず永遠に番号が付かないため、
 * 第1話からの週次カウントで補う（ユーザー承認済みの例外運用）。
 * オーバーライドの扱いは逆算と同じ:
 * - episode_start/end 明示 → その値を採用し、続きから再カウント
 * - ラベル持ち（総集編・特番等） → 番号を振らず、カウントも消費しない
 * slots は日付昇順で渡すこと。渡した slots の要素の start/end は破壊的に更新される。
 * 返り値は最後に割り当てた話数（検証用）。
 */
export function inferEpisodeNumbersForward(
	slots: BroadcastEpisodeSlot[],
	overrides: ReadonlyMap<string, BroadcastRoomOverride>,
): number | null {
	let current = 1;
	let lastAssigned: number | null = null;
	for (const slot of slots) {
		if (slot.start != null) {
			// 既に番号を持つ（実セッション等）→ 続きから再カウント
			current = (slot.end ?? slot.start) + 1;
			lastAssigned = slot.end ?? slot.start;
			continue;
		}
		const override = overrides.get(slot.date);
		if (override?.episode_start != null && override.episode_end != null) {
			slot.start = override.episode_start;
			slot.end = override.episode_end;
			current = override.episode_end + 1;
			lastAssigned = override.episode_end;
			continue;
		}
		if (slot.label != null || (override && normalizedBroadcastEpisodeLabel(override) !== null)) continue;
		slot.start = current;
		slot.end = current;
		lastAssigned = current;
		current += 1;
	}
	return lastAssigned;
}

export function resolveBroadcastEpisodeSlot(input: ResolveBroadcastEpisodeInput): BroadcastEpisodeSlot | null {
	const target = parseDate(input.date);
	const slots = generateBroadcastEpisodeSlots({ ...input, today: target });
	return slots.find((slot) => slot.date === input.date) ?? null;
}

/**
 * しょぼい由来の話数がある枠の話数。話数はしょぼいが第一で、オーバーライドからはラベル（総集編など）を添える。
 * しょぼい同期は同じ日の番組を1本しか残さないので、一挙放送の日も話数は1話分になる。オーバーライドに
 * 複数話の範囲があり、しょぼいの話数がその範囲に入るときだけ、範囲を出す（#748）。範囲の外の話数は
 * オーバーライドの日付か話数の入れ違いが疑われるので、しょぼいの話数のままにする
 */
export function sessionEpisodeSlot(
	date: string,
	sessionEpisode: number,
	override: BroadcastRoomOverride | undefined,
): BroadcastEpisodeSlot {
	const label = normalizedBroadcastEpisodeLabel(override);
	const start = override?.episode_start ?? null;
	const end = override?.episode_end ?? null;
	if (start != null && end != null && end > start && sessionEpisode >= start && sessionEpisode <= end) {
		return { date, start, end, label };
	}
	return { date, start: sessionEpisode, end: sessionEpisode, label };
}
