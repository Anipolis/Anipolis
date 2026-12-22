import { enhance as kitEnhance, type SubmitFunction } from "$app/forms";
import { refreshAll } from "$app/navigation";

type SubmitCallback = Exclude<Awaited<ReturnType<SubmitFunction>>, void>;
type SubmitCallbackInput = Parameters<SubmitCallback>[0];
type Update = SubmitCallbackInput["update"];

/**
 * 送信のあと、いまのページに留まる `update` を作る。
 *
 * SvelteKit 3 の `update()` は、送り先の URL（`?/アクション名` を除いたもの）がいまの URL と違うと、
 * そこへ移動する。`action="?/like"` はクエリを置き換えるので、`/schedule?week=…` や `/search?q=…` の
 * ようにクエリのあるページでは、送信のたびにクエリの無いページへ飛ばされる。
 * ここでは SvelteKit 2 までと同じ動きに戻す。
 * - いまのページのアクション: 移動せず、結果（`form`）をいまのページに反映する
 * - 別のページのアクション（`/anime?/upsertWatchlist` など）: 移動せず、`form` も書き換えない
 * - リダイレクトとエラー: これまでどおり SvelteKit に任せる
 * 送り先へ移動したいときだけ `update({ navigate: true })` と書く。
 */
export function stayOnPageUpdate(
	input: Pick<SubmitCallbackInput, "action" | "formElement" | "result" | "update">,
): Update {
	return async (options = {}) => {
		if (options.navigate) return input.update(options);
		const { action, formElement, result } = input;
		const ownPage = action.origin === location.origin && action.pathname === location.pathname;
		if (ownPage || result.type === "redirect" || result.type === "error") {
			return input.update({ ...options, navigate: false });
		}
		if (result.type === "success" && options.reset !== false) HTMLFormElement.prototype.reset.call(formElement);
		if (options.refreshAll ?? options.invalidateAll ?? result.type === "success") await refreshAll();
	};
}

/**
 * `$app/forms` の `enhance` の代わりに使う。違いは、送信のあといまのページに留まることだけ
 * （`stayOnPageUpdate`）。`$app/forms` の `enhance` を直接読み込むと Biome が止める。
 */
export function enhance<
	Success extends Record<string, unknown> | undefined = Record<string, unknown>,
	Failure extends Record<string, unknown> | undefined = Record<string, unknown>,
>(form: HTMLFormElement, submit?: SubmitFunction<Success, Failure>) {
	return kitEnhance<Success, Failure>(form, async (input) => {
		const callback = await submit?.(input);
		return async (opts) => {
			const update = stayOnPageUpdate(opts as SubmitCallbackInput);
			if (callback) await callback({ ...opts, update });
			else await update();
		};
	});
}
