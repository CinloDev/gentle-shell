import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LOCAL_QUOTA_PREVIEW_REQUEST } from "../lib/profile-cards.ts";
import { LOCAL_CODEX_QUOTA_EVENT } from "../lib/local-codex-quota-display.ts";
import { LOCAL_ANTIGRAVITY_QUOTA_EVENT } from "../lib/local-antigravity-quota-display.ts";
import { isUsableManagementKey, listLocalCredentials, readLocalCodexQuota, type LocalCodexTransport } from "./local-codex-quota-client.ts";
import { readLocalAntigravityQuota } from "./local-antigravity-quota-client.ts";
import installLocalOpenCodeGoUsage from "./local-opencode-go-usage.ts";
import { readEasyCliProxyManagementKey } from "./local-ecpa-key.ts";

type LocalQuotaDeps = { readKey?: () => string | undefined; transport?: LocalCodexTransport; now?: () => number };

const accounts = (count: number) => `${count} account${count === 1 ? "" : "s"}`;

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
		description: "Refresh real local Codex and Antigravity (Gemini, Claude/GPT) quotas in PROFILE → QUOTAS (uses CLIPROXYAPI_MANAGEMENT_KEY or EasyCLIProxyAPI's key; no arguments).",
		handler: async (args, ctx) => {
			const notify = (message: string, kind: "info" | "warning") => { if (ctx.hasUI) ctx.ui.notify(message, kind); };
			if (args.trim()) {
				notify("Usage: /local-quotas-refresh (no arguments).", "warning");
				return;
			}
			if (refreshing) {
				notify("A local quota refresh is already running.", "info");
				return;
			}
			refreshing = true;
			try {
				const key = deps.readKey ? deps.readKey() : process.env.CLIPROXYAPI_MANAGEMENT_KEY || readEasyCliProxyManagementKey();
				if (!isUsableManagementKey(key)) {
					notify("Local quota refresh failed: no management key. Set CLIPROXYAPI_MANAGEMENT_KEY or configure a management key in EasyCLIProxyAPI.", "warning");
					return;
				}
				const files = await listLocalCredentials(key, deps.transport);
				const [codex, antigravity] = files
					? await Promise.all([readLocalCodexQuota(files, key, deps.transport, deps.now), readLocalAntigravityQuota(files, key, deps.transport, deps.now)])
					: [undefined, undefined];
				const parts: string[] = [];
				let partial = false;
				if (codex?.status === "success") {
					pi.events.emit(LOCAL_CODEX_QUOTA_EVENT, codex.reading);
					parts.push(`Codex ${accounts(codex.reading.accounts.length)}`);
					partial ||= codex.reading.partial;
				}
				if (antigravity?.status === "success") {
					pi.events.emit(LOCAL_ANTIGRAVITY_QUOTA_EVENT, antigravity.reading);
					parts.push(`Antigravity ${accounts(antigravity.reading.accounts.length)}`);
					partial ||= antigravity.reading.partial;
				}
				if (parts.length) {
					notify(`Refreshed real local quotas in PROFILE → QUOTAS: ${parts.join(", ")}${partial ? " (partial: some readings were omitted)" : ""}.`, "info");
				} else {
					notify("Local quota refresh failed: no usable reading. Previous readings, if any, were kept.", "warning");
				}
			} finally {
				refreshing = false;
			}
		},
	});
}
