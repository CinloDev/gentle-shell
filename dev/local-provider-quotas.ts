import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { gentlePiConfigHome } from "../lib/agent-home.ts";
import { LOCAL_PROVIDER_QUOTAS_EVENT, localQuotaModelIds, localQuotaRouteIds, localQuotaScope } from "../lib/local-quota-scope.ts";
import { LOCAL_QUOTAS_REFRESH_COMMAND, LOCAL_QUOTAS_REFRESH_REQUEST, respondToLocalQuotaRefreshProbe } from "../lib/local-quotas-refresh-request.ts";
import { resolveSessionWorktree } from "../lib/session-worktree-registry.ts";
import { isUsableManagementKey, listLocalCredentials, readLocalCodexQuota, type LocalCodexTransport } from "./local-codex-quota-client.ts";
import { readLocalAntigravityQuota } from "./local-antigravity-quota-client.ts";
import { readLocalClaudeQuota } from "./local-claude-quota-client.ts";
import installLocalOpenCodeGoUsage from "./local-opencode-go-usage.ts";
import { readEasyCliProxyManagementKey } from "./local-ecpa-key.ts";
import { configuredCredentialFilter } from "./local-quota-models.ts";

type LocalQuotaDeps = { readKey?: () => string | undefined; transport?: LocalCodexTransport; now?: () => number; env?: NodeJS.ProcessEnv };

const accounts = (count: number) => `${count} account${count === 1 ? "" : "s"}`;

export default function installLocalProviderQuotas(pi: ExtensionAPI, deps: LocalQuotaDeps = {}): void {
	installLocalOpenCodeGoUsage(pi);
	const env = deps.env ?? process.env;
	let refreshing = false;
	let sessionEnded = false;
	const command = {
		description: "Refresh real local Codex, Antigravity (Gemini, Claude/GPT) and native Claude OAuth quotas in PROFILE → QUOTAS for the active orchestrator and profile routes (uses CLIPROXYAPI_MANAGEMENT_KEY or EasyCLIProxyAPI's key; no arguments).",
		handler: async (args: string, ctx: ExtensionContext) => {
			if (sessionEnded) return;
			const notify = (message: string, kind: "info" | "warning") => { if (ctx.hasUI) ctx.ui.notify(message, kind); };
			if (args.trim()) {
				notify("Usage: /local-quotas-refresh (no arguments).", "warning");
				return;
			}
			if (refreshing) {
				notify("A local quota refresh is already running.", "info");
				return;
			}
			const activeScope = () => {
				const sessionId = ctx.sessionManager.getSessionId();
				const routes = localQuotaRouteIds({
					sessionId, cwd: ctx.cwd, configHome: gentlePiConfigHome(env), resolveWorktree: resolveSessionWorktree, env,
				}, ctx.modelRegistry);
				const ids = localQuotaModelIds(routes, ctx.model);
				return { ids, scopeId: localQuotaScope(sessionId, ids) };
			};
			const scope = activeScope();
			if (!scope.ids.length) {
				notify("No local EasyCLIProxyAPI models are used by this session's orchestrator or profile routes.", "info");
				return;
			}
			const scopeChanged = () => {
				if (sessionEnded) return true;
				if (activeScope().scopeId === scope.scopeId) return false;
				notify("Local quota refresh discarded: the session's local models changed. Run /local-quotas-refresh again.", "info");
				return true;
			};
			refreshing = true;
			try {
				const key = deps.readKey ? deps.readKey() : process.env.CLIPROXYAPI_MANAGEMENT_KEY || readEasyCliProxyManagementKey();
				if (!isUsableManagementKey(key)) {
					notify("Local quota refresh failed: no management key. Set CLIPROXYAPI_MANAGEMENT_KEY or configure a management key in EasyCLIProxyAPI.", "warning");
					return;
				}
				const files = await listLocalCredentials(key, deps.transport);
				if (sessionEnded) return;
				if (!files) {
					notify("Local quota refresh failed: no usable reading. Previous readings, if any, were kept.", "warning");
					return;
				}
				const { filter, partial: incompleteMatches } = await configuredCredentialFilter(files, key, deps.transport, scope.ids);
				if (scopeChanged()) return;
				const [cx, ag, cl] = await Promise.all([
					readLocalCodexQuota(files, key, deps.transport, deps.now, filter),
					readLocalAntigravityQuota(files, key, deps.transport, deps.now, filter),
					readLocalClaudeQuota(files, key, deps.transport, deps.now ?? Date.now, filter),
				]);
				if (scopeChanged()) return;
				const codex = cx.status === "success" ? cx.reading : null;
				const antigravity = ag.status === "success" ? ag.reading : null;
				const claude = cl.status === "success" ? cl.reading : undefined;
				pi.events.emit(LOCAL_PROVIDER_QUOTAS_EVENT, { scope: scope.scopeId, codex, antigravity, ...(claude ? { claude } : {}) });
				const parts: string[] = [];
				if (codex) parts.push(`Codex ${accounts(codex.accounts.length)}`);
				if (antigravity) parts.push(`Antigravity ${accounts(antigravity.accounts.length)}`);
				if (claude) parts.push(`Claude ${accounts(claude.accounts.length)}`);
				const partial = incompleteMatches || codex?.partial || antigravity?.partial || claude?.partial || cl.status === "failed";
				if (parts.length) {
					notify(`Refreshed real local quotas in PROFILE → QUOTAS: ${parts.join(", ")}${partial ? " (partial: some readings were omitted)" : ""}.`, "info");
				} else if (incompleteMatches || filter.size) {
					notify("No verified local quota readings were available for this session's models.", "warning");
				} else {
					notify("No local quota accounts match this session's models.", "info");
				}
			} finally {
				refreshing = false;
			}
		},
	};
	pi.registerCommand(LOCAL_QUOTAS_REFRESH_COMMAND, command);
	let clickContext: ExtensionContext | undefined;
	pi.on("session_start", (_event, ctx) => { clickContext = ctx; });
	pi.on("session_shutdown", () => { sessionEnded = true; clickContext = undefined; });
	const clickContextFor = (sessionId: unknown) => {
		const ctx = clickContext;
		return !sessionEnded && ctx?.hasUI && ctx.sessionManager.getSessionId() === sessionId ? ctx : undefined;
	};
	respondToLocalQuotaRefreshProbe(pi, sessionId => Boolean(clickContextFor(sessionId)));
	pi.events.on?.(LOCAL_QUOTAS_REFRESH_REQUEST, (sessionId) => {
		const ctx = clickContextFor(sessionId);
		if (ctx) return command.handler("", ctx);
	});
}
