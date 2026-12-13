import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const LOCAL_QUOTAS_REFRESH_COMMAND = "local-quotas-refresh";
export const LOCAL_QUOTAS_REFRESH_REQUEST = "gentle-pi:local-quotas-refresh-request/v1";
const LOCAL_QUOTAS_REFRESH_PROBE = "gentle-pi:local-quotas-refresh-probe/v1";

type RefreshProbe = { sessionId: string; acknowledge: () => void };

export function respondToLocalQuotaRefreshProbe(pi: ExtensionAPI, isActive: (sessionId: string) => boolean): void {
	pi.events.on?.(LOCAL_QUOTAS_REFRESH_PROBE, (value: unknown) => {
		const probe = value as Partial<RefreshProbe> | undefined;
		if (typeof probe?.sessionId === "string" && typeof probe.acknowledge === "function" && isActive(probe.sessionId)) probe.acknowledge();
	});
}

export function localQuotaRefreshAvailable(pi: ExtensionAPI, sessionId: string): boolean {
	if (!pi.getCommands().some(({ name, source }) => name === LOCAL_QUOTAS_REFRESH_COMMAND && source === "extension")) return false;
	// A same-named command is not proof the opt-in handler owns this session.
	// Pi dispatches events synchronously; this probe only checks in-memory state.
	let available = false;
	pi.events.emit(LOCAL_QUOTAS_REFRESH_PROBE, { sessionId, acknowledge: () => { available = true; } });
	return available;
}

export function requestLocalQuotaRefresh(pi: ExtensionAPI, sessionId: string): void {
	// Recheck a potentially stale painted row. Do not submit slash text: Pi can
	// defer sendUserMessage during agent_settled, then fall through to a prompt
	// if the command is no longer registered when the deferred action runs.
	if (localQuotaRefreshAvailable(pi, sessionId)) pi.events.emit(LOCAL_QUOTAS_REFRESH_REQUEST, sessionId);
}
