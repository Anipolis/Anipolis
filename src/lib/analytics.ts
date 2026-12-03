import type { CaptureResult, PostHog } from "posthog-js";

/**
 * 利用状況の計測（PostHog）。画面のコードは track() を呼ぶだけにして、送り先・送り方はここに閉じ込める。
 * 実験（A/B）は featureVariant()、アンケートの出し分けは PostHog 側の設定（イベントを条件に出す）で行う。
 *
 * - 鍵（PUBLIC_POSTHOG_KEY）が無い環境（開発・ステージング・テスト）では何もしない
 * - 送り先は自前のドメインの ANALYTICS_PROXY_PATH（hooks.server.ts が PostHog へ中継する）
 * - クリックの自動記録と画面の録画は使わない（投稿の本文などが記録に混ざらないように）
 * - 利用者は Supabase のユーザー ID だけで結び付ける（メールアドレスや名前は送らない）
 * - 送る前に URL を削る（sanitizeAnalyticsEvent）。? 以降と # 以降（招待コード・認証のコード・検索語）、
 *   プロフィールのユーザー名、ページのタイトル（表示名が入る）は送らない
 */

/** 送るイベントと、その中身。名前と中身はここで決め、画面ごとに違う書き方をしない */
export type AnalyticsEvents = {
	/** ルームに入った */
	room_entered: RoomEventProperties;
	/** ルームで投稿した */
	room_posted: RoomEventProperties;
	/** ルームを出た（別のページへ移った・タブを閉じた）。アンケートはこのイベントを条件に出す */
	room_left: RoomEventProperties & { stayed_seconds: number; post_count: number };
};

export type RoomEventProperties = {
	room_kind: "episode_room" | "episode" | "event" | "global";
	room_id: string | null;
	anime_id: string | null;
	episode_number: number | null;
	/** 放送中の放送枠があるときに入ったか（話数ルームだけ意味がある） */
	on_air: boolean;
};

export const ANALYTICS_PROXY_PATH = "/relay";

export type AnalyticsRegion = "us" | "eu";

export function analyticsRegion(value: string | undefined): AnalyticsRegion {
	return value === "eu" ? "eu" : "us";
}

let client: PostHog | null = null;
let loading: Promise<PostHog | null> | null = null;
/** 計測しないと決まった（鍵が無い・読み込めなかった）。以後の操作は捨てる */
let disabled = false;
/** 読み込みが終わる前（initAnalytics の前も含む）に呼ばれた操作。読み込んだら順に流す */
let pending: ((posthog: PostHog) => void)[] = [];
/** 最後に照合した利用者。undefined はまだ照合していない（PostHog に残った前回の結び付きを確かめる） */
let reconciledUserId: string | null | undefined;
/** 読み込みが終わる前に決まった利用者。読み込んだら、ほかの操作より先に照合する */
let pendingUserId: string | null | undefined;

function run(action: (posthog: PostHog) => void) {
	if (client) {
		action(client);
		return;
	}
	if (!disabled) pending.push(action);
}

/** 読み込みが終わった（または計測しないと決まった）ときに解決する。featureVariant() が待つ */
function createReady() {
	let resolve: (posthog: PostHog | null) => void = () => {};
	const promise = new Promise<PostHog | null>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}
let ready = createReady();

function disable() {
	disabled = true;
	pending = [];
	pendingUserId = undefined;
	ready.resolve(null);
}

/** 計測を始める。鍵が無ければ何もしない。ブラウザで一度だけ呼ぶ（2回目以降は無視する） */
/** プロフィールのユーザー名などを伏せたパス。? 以降と # 以降は落とす */
export function sanitizeAnalyticsPath(path: string): string {
	const bare = path.split(/[?#]/, 1)[0] ?? "";
	return bare.replace(/^\/profile\/[^/]+/, "/profile/:username");
}

/** URL（絶対・パスだけのどちらでも）を送ってよい形にする。他のサイトの URL も ? 以降と # 以降は落とす */
export function sanitizeAnalyticsUrl(value: string): string {
	if (value.startsWith("/")) return sanitizeAnalyticsPath(value);
	try {
		const url = new URL(value);
		return `${url.origin}${sanitizeAnalyticsPath(url.pathname)}`;
	} catch {
		return value;
	}
}

/** キーの名前が URL・参照元・パスを表すもの（$current_url・$referrer・$pathname・$initial_current_url など） */
const URL_PROPERTY_PATTERN = /(url|referrer|pathname)$/i;

function sanitizeProperties(properties: Record<string, unknown> | undefined): void {
	if (!properties) return;
	// ページのタイトルには表示名やユーザー名が入る
	delete properties["title"];
	delete properties["$title"];
	for (const [key, value] of Object.entries(properties)) {
		if (typeof value === "string" && URL_PROPERTY_PATTERN.test(key)) {
			properties[key] = sanitizeAnalyticsUrl(value);
		} else if (key === "$initial_person_info" && value && typeof value === "object") {
			// 最初に訪れたときの URL（u）と参照元（r）
			const info = value as { u?: unknown; r?: unknown };
			if (typeof info.u === "string") info.u = sanitizeAnalyticsUrl(info.u);
			if (typeof info.r === "string") info.r = sanitizeAnalyticsUrl(info.r);
		}
	}
}

/** 送る直前に URL・タイトルを削る（PostHog の before_send） */
export function sanitizeAnalyticsEvent(event: CaptureResult | null): CaptureResult | null {
	if (!event) return event;
	sanitizeProperties(event.properties);
	sanitizeProperties(event.$set);
	sanitizeProperties(event.$set_once);
	return event;
}

/** PostHog に残っている結び付きと、いまのログイン状態を合わせる */
function reconcileUser(posthog: PostHog, userId: string | null) {
	// 前回の訪問で結び付けたまま（タブを閉じている間にログインが切れた等）でも、ここで外す
	const identified = posthog._isIdentified();
	if (userId) {
		if (identified && posthog.get_distinct_id() === userId) return;
		if (identified) posthog.reset();
		posthog.identify(userId);
	} else if (identified) {
		posthog.reset();
	}
}

export function initAnalytics(options: { key: string | undefined; region: AnalyticsRegion }): void {
	if (loading || disabled || typeof window === "undefined") return;
	if (!options.key) {
		disable();
		return;
	}
	const key = options.key;
	// 全ページの読み込みを重くしないよう、ライブラリは後から読む
	loading = import("posthog-js")
		.then(({ posthog }) => {
			posthog.init(key, {
				api_host: ANALYTICS_PROXY_PATH,
				ui_host: options.region === "eu" ? "https://eu.posthog.com" : "https://us.posthog.com",
				defaults: "2026-08-30",
				persistence: "localStorage",
				// ログインした人だけ人物として記録する（ログイン前の閲覧はイベントだけ）
				person_profiles: "identified_only",
				// SvelteKit の画面遷移ごとにページビューを記録する
				capture_pageview: "history_change",
				capture_pageleave: true,
				autocapture: false,
				disable_session_recording: true,
				capture_dead_clicks: false,
				enable_heatmaps: false,
				before_send: sanitizeAnalyticsEvent,
			});
			client = posthog;
			// 前の人の結び付きのまま送らないよう、利用者の照合をほかの操作より先にする
			if (pendingUserId !== undefined) reconcileUser(posthog, pendingUserId);
			for (const action of pending) action(posthog);
			pending = [];
			ready.resolve(posthog);
			return posthog;
		})
		.catch(() => {
			// 広告ブロッカーなどで読めなくても、サービスの動きには影響させない
			disable();
			return null;
		});
}

/** イベントを送る。ページを離れる直前に送るものは beacon: true にする（送信を待たずに閉じても届く） */
export function track<E extends keyof AnalyticsEvents>(
	event: E,
	properties: AnalyticsEvents[E],
	options: { beacon?: boolean } = {},
): void {
	run((posthog) => {
		posthog.capture(event, properties, options.beacon ? { transport: "sendBeacon" } : undefined);
	});
}

/**
 * ログイン中の利用者を結び付ける。ログアウト・アカウント切り替えのときは前の人との結び付きを切る。
 * 最初の呼び出しでは、前回の訪問で PostHog に残った結び付きもいまのログイン状態に合わせる
 */
export function identifyUser(userId: string | null): void {
	if (userId === reconciledUserId) return;
	reconciledUserId = userId;
	if (client) {
		reconcileUser(client, userId);
		return;
	}
	if (!disabled) pendingUserId = userId;
}

/**
 * 実験の振り分け（PostHog の機能フラグ）。振り分けが届くまで待ってから返す。
 * 計測が無効な環境や、フラグが無い・読めないときは undefined（画面は既定の表示にする）
 */
export function featureVariant(flag: string): Promise<string | boolean | undefined> {
	// サーバーでの描画では起動しないので、待たずに既定の表示にする
	if (typeof window === "undefined") return Promise.resolve(undefined);
	// ページの onMount はレイアウトの initAnalytics() より先に動くので、起動を待ってから聞く
	return ready.promise.then(
		(posthog) =>
			new Promise((resolve) => {
				if (!posthog) {
					resolve(undefined);
					return;
				}
				posthog.onFeatureFlags(() => {
					const result = posthog.getFeatureFlagResult(flag);
					resolve(result ? (result.variant ?? result.enabled) : undefined);
				});
			}),
	);
}

/** テスト用: 状態を初めに戻す */
export function resetAnalyticsForTest(): void {
	client = null;
	loading = null;
	disabled = false;
	pending = [];
	reconciledUserId = undefined;
	pendingUserId = undefined;
	ready = createReady();
}
