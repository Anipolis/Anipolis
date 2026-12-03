import posthog from "posthog-js";
import { dev } from "$app/env";
import { PUBLIC_POSTHOG_HOST, PUBLIC_POSTHOG_PROJECT_TOKEN } from "$app/env/public";

export function init() {
	const token = PUBLIC_POSTHOG_PROJECT_TOKEN;
	if (!token) {
		if (dev) {
			throw new Error(
				"PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once PUBLIC_POSTHOG_PROJECT_TOKEN is configured",
			);
		}
		return;
	}

	const host = PUBLIC_POSTHOG_HOST;
	if (!host) {
		if (dev) {
			throw new Error(
				"PUBLIC_POSTHOG_HOST variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once PUBLIC_POSTHOG_HOST is configured",
			);
		}
		return;
	}

	posthog.init(token, {
		api_host: host,
		capture_exceptions: true,
		logs: {
			serviceName: "anipolis-web",
			environment: dev ? "development" : "production",
		},
	});

	posthog.logger.info("client log capture initialized", { runtime: "browser" });
}

export function handleError({ error, status }: { error: unknown; status: number }) {
	if (status !== 404) {
		posthog.captureException(error);
	}
}
