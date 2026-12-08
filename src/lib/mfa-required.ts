/**
 * 二段階認証のコード待ちのログインで /api を呼んだときに、サーバー（hooks）が 403 と一緒に返す code。
 * 画面（+layout.svelte）はこれを受けたら読み込み直して、コード入力の画面へ回る
 */
export const MFA_REQUIRED_CODE = "mfa_required";
