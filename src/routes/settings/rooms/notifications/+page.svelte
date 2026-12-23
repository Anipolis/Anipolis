<script lang="ts">
import { untrack } from "svelte";
import InfoTip from "#lib/components/InfoTip.svelte";
import SettingsBackLink from "#lib/components/SettingsBackLink.svelte";
import ToggleSwitch from "#lib/components/ToggleSwitch.svelte";
import { enhance } from "#lib/enhance.ts";
import type { SubmitFunction } from "$app/forms";
import type { PageProps } from "./$types";

let { data, form }: PageProps = $props();

let notify1min = $state(untrack(() => data.notificationSettings.notify_1min));
let notify5min = $state(untrack(() => data.notificationSettings.notify_5min));
let notify30min = $state(untrack(() => data.notificationSettings.notify_30min));
let saving = $state(false);
let justSaved = $state(false);
let formEl = $state<HTMLFormElement | null>(null);
let savedTimer: ReturnType<typeof setTimeout> | undefined;

function autoSave() {
	formEl?.requestSubmit();
}

const settingsSubmit: SubmitFunction = () => {
	saving = true;
	justSaved = false;
	return async ({ result, update }) => {
		try {
			await update({ reset: false });
		} finally {
			saving = false;
		}
		if (result.type === "failure" || result.type === "error") {
			// 保存に失敗したらサーバー状態へ巻き戻す
			notify1min = data.notificationSettings.notify_1min;
			notify5min = data.notificationSettings.notify_5min;
			notify30min = data.notificationSettings.notify_30min;
			return;
		}
		justSaved = true;
		if (savedTimer) clearTimeout(savedTimer);
		savedTimer = setTimeout(() => {
			justSaved = false;
		}, 2000);
	};
};
</script>

<svelte:head> <title>放送前リマインダー - Anipolis</title> </svelte:head>

<div class="page-container" style="justify-content: center;">
	<div style="flex: 0 1 640px; min-width: 0;">
		<div class="settings-card">
			<SettingsBackLink />
			<div class="settings-header-row">
				<h1 class="settings-title">放送前リマインダー</h1>
			</div>

			{#if form && "message" in form}
				<div class="flash-error" role="alert">{form.message}</div>
			{/if}

			<section class="settings-section">
				<div class="section-heading-row">
					<h2 class="settings-section-title with-info-tip">
						知らせるタイミング
						<InfoTip label="放送前リマインダー">
							<p>
								リマインダーは、カレンダーの上と、画面の右下（スマホは上）に出ます。通知には入りません。
							</p>
							<p>複数選ぶと、それぞれの時間に知らせます。</p>
						</InfoTip>
					</h2>
					<span class="autosave-status" class:visible={saving || justSaved} aria-live="polite">
						{#if saving}
							保存中…
						{:else if justSaved}
							✓ 保存しました
						{/if}
					</span>
				</div>
				<p class="settings-section-desc">カレンダーでリマインダーを付けた番組が始まる前に知らせます。</p>
				<form
					method="POST"
					action="?/updateNotificationSettings"
					use:enhance={settingsSubmit}
					bind:this={formEl}
				>
					<div class="toggle-row">
						<span class="toggle-row-text">
							<strong>1分前</strong>
							<small>放送の1分前に知らせる</small>
						</span>
						<ToggleSwitch
							name="notify_1min"
							bind:checked={notify1min}
							disabled={saving}
							label="1分前に知らせる"
							onchange={autoSave}
						/>
					</div>
					<div class="toggle-row">
						<span class="toggle-row-text">
							<strong>5分前</strong>
							<small>放送の5分前に知らせる</small>
						</span>
						<ToggleSwitch
							name="notify_5min"
							bind:checked={notify5min}
							disabled={saving}
							label="5分前に知らせる"
							onchange={autoSave}
						/>
					</div>
					<div class="toggle-row">
						<span class="toggle-row-text">
							<strong>30分前</strong>
							<small>放送の30分前に知らせる</small>
						</span>
						<ToggleSwitch
							name="notify_30min"
							bind:checked={notify30min}
							disabled={saving}
							label="30分前に知らせる"
							onchange={autoSave}
						/>
					</div>
				</form>
			</section>
		</div>
	</div>
</div>

<style>
.settings-section-desc {
	color: color-mix(in srgb, var(--color-text) 72%, transparent);
	font-size: 0.82rem;
	line-height: 1.6;
	margin: 0 0 8px;
}
.settings-section {
	padding-top: 18px;
	margin-top: 18px;
	border-top: 1px solid var(--color-border);
}
.section-heading-row {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 12px;
}
.settings-section-title {
	margin: 0 0 8px;
	font-size: 1rem;
	color: var(--fg, #e2e8f0);
}
.autosave-status {
	color: var(--color-text-muted);
	font-size: 0.78rem;
	opacity: 0;
	transition: opacity 0.2s ease;
}
.autosave-status.visible {
	opacity: 1;
}
.toggle-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	padding: 12px 0;
	border-bottom: 1px solid var(--color-border);
}
.toggle-row-text strong,
.toggle-row-text small {
	display: block;
}
.toggle-row-text small {
	margin-top: 2px;
	color: var(--color-text-muted);
	font-size: 0.82rem;
}
</style>
