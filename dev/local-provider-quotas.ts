import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LOCAL_QUOTA_PREVIEW_REQUEST } from "../lib/profile-cards.ts";
import { LOCAL_CODEX_QUOTA_EVENT } from "../lib/local-codex-quota-display.ts";
import { fetchLocalCodexQuota, type LocalCodexTransport } from "./local-codex-quota-client.ts";
import installLocalOpenCodeGoUsage from "./local-opencode-go-usage.ts";

type LocalQuotaDeps = { readKey?: () => string | undefined; transport?: LocalCodexTransport; now?: () => number };

export default function installLocalProviderQuotas(pi: ExtensionAPI, deps: LocalQuotaDeps = {}): void {
	installLocalOpenCodeGoUsage(pi);
	pi.registerCommand("local-quotas-preview", {
		description: "Show CPAMC sample data in PROFILE → QUOTAS (not account quotas).",
		handler: async (_args, ctx) => {
			pi.events.emit(LOCAL_QUOTA_PREVIEW_REQUEST, null);
			if (ctx.hasUI) ctx.ui.notify("Showing CPAMC sample data in PROFILE → QUOTAS. These are not account quotas.", "info");
		},
	});
	let refreshing = false;
	pi.registerCommand("local-quotas-refresh", {
		description: "Refresh real local Codex OAuth quotas in PROFILE → QUOTAS (requires CLIPROXYAPI_MANAGEMENT_KEY; no arguments).",
		handler: async (args, ctx) => {
			const notify = (message: string, kind: "info" | "warning") => { if (ctx.hasUI) ctx.ui.notify(message, kind); };
			if (args.trim()) {
				notify("Usage: /local-quotas-refresh (no arguments).", "warning");
				return;
			}
			if (refreshing) {
				notify("A local Codex quota refresh is already running.", "info");
				return;
			}
			refreshing = true;
			try {
				const key = deps.readKey ? deps.readKey() : process.env.CLIPROXYAPI_MANAGEMENT_KEY;
				const result = await fetchLocalCodexQuota(key, deps.transport, deps.now);
				if (result.status === "key-required") {
					notify("Local Codex quota refresh failed: launch Pi with a valid CLIPROXYAPI_MANAGEMENT_KEY.", "warning");
				} else if (result.status === "success") {
					pi.events.emit(LOCAL_CODEX_QUOTA_EVENT, result.reading);
					notify(result.reading.partial
						? "Refreshed real local Codex quotas in PROFILE → QUOTAS (partial: some readings were omitted)."
						: "Refreshed real local Codex quotas in PROFILE → QUOTAS.", "info");
				} else {
					notify("Local Codex quota refresh failed: no usable reading. Previous readings, if any, were kept.", "warning");
				}
			} finally {
				refreshing = false;
			}
		},
	});
}
