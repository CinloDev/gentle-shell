import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LOCAL_QUOTA_PREVIEW_REQUEST } from "../lib/profile-cards.ts";
import { LOCAL_CODEX_QUOTA_EVENT } from "../lib/local-codex-quota-display.ts";
import { LOCAL_ANTIGRAVITY_QUOTA_EVENT } from "../lib/local-antigravity-quota-display.ts";
import { isUsableManagementKey, listLocalCredentials, readLocalCodexQuota, type LocalCodexTransport } from "./local-codex-quota-client.ts";
import { readLocalAntigravityQuota } from "./local-antigravity-quota-client.ts";
import installLocalOpenCodeGoUsage from "./local-opencode-go-usage.ts";
import { readEasyCliProxyManagementKey } from "./local-ecpa-key.ts";
import { configuredCredentialFilter } from "./local-quota-models.ts";

type LocalQuotaDeps = { readKey?: () => string | undefined; transport?: LocalCodexTransport; now?: () => number };

const accounts = (count: number) => `${count} account${count === 1 ? "" : "s"}`;

/** Pi's model ids served by the local core (any provider whose base URL is loopback port 8317). */
function localPiModels(ctx: { modelRegistry?: { getAll(): Array<{ id: string; baseUrl?: string }> } }): string[] {
	let all: Array<{ id: string; baseUrl?: string }> = [];
	try { all = ctx.modelRegistry?.getAll() ?? []; } catch { return []; }
	return all.filter(model => {
		try {
			const url = new URL(model.baseUrl ?? "");
			return ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.port === "8317";
		} catch { return false; }
	}).map(model => model.id);
}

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
		description: "Refresh real local Codex and Antigravity (Gemini, Claude/GPT) quotas in PROFILE → QUOTAS for the accounts your local models use (uses CLIPROXYAPI_MANAGEMENT_KEY or EasyCLIProxyAPI's key; no arguments).",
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
				// Show only the accounts and model groups Pi can actually route to.
				const filter = files && await configuredCredentialFilter(files, key, deps.transport, localPiModels(ctx));
				const [codex, antigravity] = files
					? await Promise.all([readLocalCodexQuota(files, key, deps.transport, deps.now, filter), readLocalAntigravityQuota(files, key, deps.transport, deps.now, filter)])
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
