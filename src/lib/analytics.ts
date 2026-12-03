import type { PostHog } from "posthog-js";

/**
 * 利用状況の計測（PostHog）。画面のコードは track() を呼ぶだけにして、送り先・送り方はここに閉じ込める。
 * 実験（A/B）は featureVariant()、アンケートの出し分けは PostHog 側の設定（イベントを条件に出す）で行う。
 *
 * - 鍵（PUBLIC_POSTHOG_KEY）が無い環境（開発・ステージング・テスト）では何もしない
 * - 送り先は自前のドメインの ANALYTICS_PROXY_PATH（hooks.server.ts が PostHog へ中継する）
 * - クリックの自動記録と画面の録画は使わない（投稿の本文などが記録に混ざらないように）
 * - 利用者は Supabase のユーザー ID だけで結び付ける（メールアドレスや名前は送らない）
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
let identifiedUserId: string | null = null;

function run(action: (posthog: PostHog) => void) {
	if (client) {
		action(client);
		return;
	}
	if (!disabled) pending.push(action);
}

function disable() {
	disabled = true;
	pending = [];
}

/** 計測を始める。鍵が無ければ何もしない。ブラウザで一度だけ呼ぶ（2回目以降は無視する） */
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
			});
			client = posthog;
			for (const action of pending) action(posthog);
			pending = [];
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

/** ログイン中の利用者を結び付ける。ログアウト・アカウント切り替えのときは前の人との結び付きを切る */
export function identifyUser(userId: string | null): void {
	if (userId === identifiedUserId) return;
	const previous = identifiedUserId;
	identifiedUserId = userId;
	run((posthog) => {
		if (previous) posthog.reset();
		if (userId) posthog.identify(userId);
	});
}

/**
 * 実験の振り分け（PostHog の機能フラグ）。振り分けが届くまで待ってから返す。
 * 計測が無効な環境や、フラグが無い・読めないときは undefined（画面は既定の表示にする）
 */
export function featureVariant(flag: string): Promise<string | boolean | undefined> {
	if (!loading) return Promise.resolve(undefined);
	return loading.then(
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
	identifiedUserId = null;
}
