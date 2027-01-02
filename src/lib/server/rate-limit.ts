/**
 * インメモリの固定ウィンドウ・レートリミッター。
 *
 * インスタンスごとのメモリなのでサーバーレス環境では完全な保証にはならないが、
 * 単一インスタンス内の連投・スパム・安価なDoSを止める一次防壁として機能する。
 * 厳密な制限が必要になったら CDN / Redis ベースに置き換えること。
 */

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
let lastSweepAt = Date.now();
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

export function isRateLimited(key: string, limit: number, windowMs: number): boolean {
	const now = Date.now();

	if (now - lastSweepAt > SWEEP_INTERVAL_MS) {
		for (const [k, bucket] of buckets) {
			if (bucket.resetAt <= now) buckets.delete(k);
		}
		lastSweepAt = now;
	}

	const bucket = buckets.get(key);
	if (!bucket || bucket.resetAt <= now) {
		buckets.set(key, { count: 1, resetAt: now + windowMs });
		return false;
	}

	bucket.count += 1;
	return bucket.count > limit;
}

/**
 * RequestEvent からレート制限キー用のクライアントアドレスを安全に取得する。
 * アドレスを取得できないアダプターでは共有バケット "unknown" にフォールバックする。
 */
export function getClientKey(event: { getClientAddress: () => string }): string {
	try {
		return event.getClientAddress();
	} catch {
		return "unknown";
	}
}

export interface RateRule {
	/** ルール名（バケットキーの一部になる） */
	name: string;
	pattern: RegExp;
	/** 未指定なら全メソッドに適用 */
	methods?: string[];
	limit: number;
	windowMs: number;
}

/** API ルートのレート制限ルール（IP 単位） */
export const API_RATE_RULES: RateRule[] = [
	{ name: "upload", pattern: /^\/api\/upload/, methods: ["POST"], limit: 10, windowMs: 60_000 },
	// 投稿欄で外した画像の削除。下書きの破棄で最大4枚まとめて消える
	{ name: "upload-delete", pattern: /^\/api\/upload$/, methods: ["DELETE"], limit: 30, windowMs: 60_000 },
	// 実況中の連投を考慮して 20回/分（3秒に1回ペース）まで許容
	{ name: "post-create", pattern: /^\/api\/posts$/, methods: ["POST"], limit: 20, windowMs: 60_000 },
	{ name: "report", pattern: /^\/api\/reports$/, methods: ["POST"], limit: 5, windowMs: 60_000 },
	// 未ログインの人のアニメボトル。ふつうは1日3本（画面側の目安）なので、少なく絞る
	{ name: "guest-bottle", pattern: /^\/api\/exchange\/guest$/, methods: ["POST"], limit: 6, windowMs: 10 * 60_000 },
	// パスキーは1回の登録・ログインで options と verify の2回叩く
	{ name: "passkey", pattern: /^\/api\/auth\/passkey\//, methods: ["POST"], limit: 20, windowMs: 60_000 },
	{ name: "reaction", pattern: /^\/api\/posts\/[^/]+\/reactions$/, limit: 60, windowMs: 60_000 },
	{ name: "search", pattern: /^\/api\/(anime|users)\/search/, limit: 30, windowMs: 10_000 },
	// 作品一覧（/anime）の読み込み。ランキングは開くたびにマイリストを集計するので、連打で DB に負荷を掛けさせない。
	// 画面は結果を数分覚えて使い回すので、ふつうに使う分には届かない
	{ name: "anime-list", pattern: /^\/api\/anime\/list$/, methods: ["GET"], limit: 30, windowMs: 10_000 },
	{ name: "anime-count", pattern: /^\/api\/anime\/count$/, limit: 30, windowMs: 10_000 },
	// 右の列のトレンド。画面は数分覚えて使い回すので、通常はページの移動でもほとんど呼ばれない
	{ name: "trending", pattern: /^\/api\/trending$/, methods: ["GET"], limit: 30, windowMs: 60_000 },
	// 全件エクスポート系はDB走査・巨大レスポンスを伴うため厳しめに絞る（通常はCDNキャッシュが受ける）
	{ name: "data-export", pattern: /^\/api\/data\//, methods: ["GET"], limit: 2, windowMs: 60_000 },
	// マイリストの読み込み（#358）。1 回で数千件を書くので少なく、書き出しは全件読むので少し絞る
	// 読み込む前の確認（preview）と本番で 1 回の読み込みに 2 回使う
	{ name: "mylist-import", pattern: /^\/api\/mylist\/import$/, methods: ["POST"], limit: 10, windowMs: 10 * 60_000 },
	{ name: "mylist-export", pattern: /^\/api\/mylist\/export$/, methods: ["GET"], limit: 10, windowMs: 60_000 },
	// ルームの新着取得。1人あたりの上限は isRoomPostsRateLimited で見る（ログイン中はユーザー単位）。
	// ここは同じ IP からの出しすぎを止めるだけにして、同じ回線の人どうしで上限を食い合わないよう広く取る
	{ name: "room-posts", pattern: /^\/api\/rooms\/posts$/, limit: 600, windowMs: 60_000 },
	// 投稿画像の固定リンク。投稿欄のプレビュー（最大4枚）と外部からの参照で使う
	{ name: "media", pattern: /^\/api\/media\//, methods: ["GET"], limit: 120, windowMs: 60_000 },
	{ name: "account-switch", pattern: /^\/api\/account-switch$/, methods: ["POST"], limit: 10, windowMs: 60_000 },
	// 通知ページの表示ごとに 1 回呼ばれる。タブ切替の連打を許容しつつ自動化は抑える
	{
		name: "notification-read",
		pattern: /^\/api\/notifications\/read$/,
		methods: ["POST"],
		limit: 30,
		windowMs: 60_000,
	},
];

/** マッチしたルールに対して制限超過なら true を返す */
export function isApiRateLimited(pathname: string, method: string, clientKey: string): boolean {
	for (const rule of API_RATE_RULES) {
		if (!rule.pattern.test(pathname)) continue;
		if (rule.methods && !rule.methods.includes(method)) continue;
		return isRateLimited(`${rule.name}:${clientKey}`, rule.limit, rule.windowMs);
	}
	return false;
}

/** ルームの新着取得の、1人あたりの上限。新着が続く間は毎秒1回取りに行く（60回/分）ので、その倍まで通す */
const ROOM_POSTS_LIMIT = 120;
const ROOM_POSTS_WINDOW_MS = 60_000;

/**
 * ルームの新着取得（/api/rooms/posts）の上限を超えたら true。
 * ログイン中はユーザー単位で数える。IP 単位だと、携帯回線などで同じ IP を分け合う人や、
 * 活発なルームを見ている1人が、ふつうに使っているだけで止められてしまう。未ログインは IP 単位。
 * userId は safeGetSession() で確かめたものを渡す。
 */
export function isRoomPostsRateLimited(userId: string | null, clientKey: string): boolean {
	const key = userId ? `room-posts:user:${userId}` : `room-posts:anon:${clientKey}`;
	return isRateLimited(key, ROOM_POSTS_LIMIT, ROOM_POSTS_WINDOW_MS);
}
