import { CLAUDE_QUOTA_WINDOWS, MAX_LOCAL_CLAUDE_ACCOUNTS, type LocalClaudeAccount, type LocalClaudeQuotaReading } from "../lib/local-claude-quota-display.ts";
import { isLocalCodexEpochMs, isLocalCodexPercent, localAccountName } from "../lib/local-codex-quota-display.ts";
import { localApiCall, validId, type LocalCodexTransport, type LocalCredentialFilter } from "./local-codex-quota-client.ts";

// EasyCLIProxyAPI's native Claude OAuth usage request. Only the core substitutes the marker.
const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const CLAUDE_HEADERS = { Authorization: "Bearer $TOKEN$", "Content-Type": "application/json", "anthropic-beta": "oauth-2025-04-20" };
const RESET_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

type ReadResult = { status: "unavailable" | "failed" } | { status: "success"; reading: LocalClaudeQuotaReading };
type ClaudeCredential = { auth_index: string; name: string; displayName?: string };

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** Scope is verified by credential name, but relay authorization is by index. Both must identify one record. */
export function localClaudeCredentials(files: readonly unknown[]): ClaudeCredential[] {
	const indexes = new Map<string, number>();
	const names = new Map<string, number>();
	const entries = files.map(record);
	for (const entry of entries) {
		if (validId(entry?.auth_index)) indexes.set(entry.auth_index, (indexes.get(entry.auth_index) ?? 0) + 1);
		if (typeof entry?.name === "string") names.set(entry.name, (names.get(entry.name) ?? 0) + 1);
	}
	const credentials: ClaudeCredential[] = [];
	for (const entry of entries) {
		if (!entry || entry.disabled !== false || entry.account_type !== "oauth") continue;
		const { provider, type, auth_index, name, email } = entry;
		if ((provider ?? type) !== "claude" || (type !== undefined && type !== "claude")) continue;
		if (!validId(auth_index) || indexes.get(auth_index) !== 1 || typeof name !== "string" || names.get(name) !== 1) continue;
		// The listing's account field can contain an API key; use only the validated email local part as fallback.
		credentials.push({ auth_index, name, displayName: localAccountName({ email }) });
	}
	return credentials;
}

function resetAt(raw: unknown): number | null {
	if (typeof raw !== "string") return null;
	const date = RESET_TIMESTAMP.exec(raw);
	if (!date) return null;
	const [year, month, day] = date.slice(1).map(Number);
	const lastDay = new Date(0);
	lastDay.setUTCFullYear(year, month, 0);
	if (month < 1 || month > 12 || day < 1 || day > lastDay.getUTCDate()) return null;
	const timestamp = Date.parse(raw);
	return isLocalCodexEpochMs(timestamp) ? timestamp : null;
}

function fromRelay(wrapper: Record<string, unknown> | undefined): { account: LocalClaudeAccount; partial: boolean } | undefined {
	const status = wrapper?.status_code;
	if (typeof status !== "number" || !Number.isInteger(status) || status < 200 || status > 299 || typeof wrapper?.body !== "string") return undefined;
	let payload: Record<string, unknown> | undefined;
	try { payload = record(JSON.parse(wrapper.body)); } catch { return undefined; }
	const account: LocalClaudeAccount = {};
	let partial = false;
	for (const [field, key] of CLAUDE_QUOTA_WINDOWS) {
		const raw = payload?.[field];
		if (raw === undefined || raw === null) continue;
		const window = record(raw);
		if (!window || !isLocalCodexPercent(window.utilization)) { partial = true; continue; }
		account[key] = { usedPercent: window.utilization, resetAt: resetAt(window.resets_at) ?? resetAt(window.resetsAt) };
	}
	return Object.keys(account).length ? { account, partial } : undefined;
}

export async function readLocalClaudeQuota(files: readonly unknown[], key: string, transport: LocalCodexTransport | undefined, now: () => number, filter: LocalCredentialFilter): Promise<ReadResult> {
	const targets = localClaudeCredentials(files).filter(({ auth_index }) => filter.has(auth_index));
	if (!targets.length) return { status: "unavailable" };
	const results = await Promise.all(targets.slice(0, MAX_LOCAL_CLAUDE_ACCOUNTS).map(async ({ auth_index, displayName }) => {
		const result = fromRelay(await localApiCall(key, transport, JSON.stringify({ auth_index, method: "GET", url: CLAUDE_USAGE_URL, header: CLAUDE_HEADERS })));
		const name = filter.get(auth_index)?.name ?? displayName;
		if (result && name) result.account.name = name;
		return result;
	}));
	const accounts: LocalClaudeAccount[] = [];
	let partial = targets.length > MAX_LOCAL_CLAUDE_ACCOUNTS;
	for (const result of results) {
		if (result) accounts.push(result.account);
		if (!result || result.partial) partial = true;
	}
	const fetchedAt = now();
	if (!accounts.length || !isLocalCodexEpochMs(fetchedAt)) return { status: "failed" };
	return { status: "success", reading: { fetchedAt, partial, accounts } };
}
