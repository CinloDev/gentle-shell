import type { LocalCodexAccount, LocalCodexWindow } from "../lib/local-codex-quota-display.ts";
import { isLocalCodexEpochMs, localAccountName } from "../lib/local-codex-quota-display.ts";
import {
	MAX_LOCAL_ANTIGRAVITY_ACCOUNTS, type AntigravityGroup, type LocalAntigravityAccount, type LocalAntigravityQuotaReading,
} from "../lib/local-antigravity-quota-display.ts";
import { localApiCall, validId, type LocalCodexTransport, type LocalCredentialFilter } from "./local-codex-quota-client.ts";

// Fixed upstream, headers and body shape, as EasyCLIProxyAPI's own quota page sends them.
const ANTIGRAVITY_QUOTA_URL = "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary";
const ANTIGRAVITY_HEADERS = { Authorization: "Bearer $TOKEN$", "Content-Type": "application/json", "User-Agent": "antigravity/hub/2.23.0 darwin/arm64" };
const PROJECT_FIELDS = ["project_id", "projectId", "gemini_virtual_project"] as const;
const GROUP_NAMES: Record<string, AntigravityGroup> = { "gemini models": "gemini", "claude and gpt models": "claudeGpt" };
const WINDOWS: Record<string, keyof LocalCodexAccount> = { "5h": "fiveHour", weekly: "week", week: "week" };

type ReadResult = { status: "unavailable" } | { status: "success"; reading: LocalAntigravityQuotaReading };

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function projectFor(entry: Record<string, unknown>): string | undefined {
	for (const source of [entry, entry.metadata, entry.attributes, entry.installed, entry.web].map(record)) {
		for (const field of PROJECT_FIELDS) {
			const value = source?.[field];
			if (typeof value === "string" && value) return /^[A-Za-z0-9._:-]{1,128}$/.test(value) && !value.includes("..") ? value : undefined;
		}
	}
	return undefined;
}

/** Remaining fraction 0..1 or "NN%"; undefined when absent, null when malformed. */
function usedPercent(raw: unknown): number | null | undefined {
	if (raw === undefined) return undefined;
	const fraction = typeof raw === "number" ? raw
		: typeof raw === "string" && /^\d+(\.\d+)?%$/.test(raw.trim()) ? Number(raw.trim().slice(0, -1)) / 100 : NaN;
	if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) return null;
	return Math.round((1 - fraction) * 1000) / 10;
}

function resetAt(raw: unknown): number | null {
	if (typeof raw !== "string") return null;
	const parsed = Date.parse(raw);
	return isLocalCodexEpochMs(parsed) ? parsed : null;
}

function accountFromRelay(wrapper: Record<string, unknown> | undefined, groupsShown?: ReadonlySet<string>): { account: LocalAntigravityAccount; partial: boolean } | undefined {
	if (wrapper?.status_code !== 200 || typeof wrapper.body !== "string") return undefined;
	let groups: unknown;
	try { groups = record(JSON.parse(wrapper.body))?.groups; } catch { return undefined; }
	if (!Array.isArray(groups)) return undefined;
	const account: LocalAntigravityAccount = {};
	let partial = false;
	for (const rawGroup of groups) {
		const group = record(rawGroup);
		const name = typeof group?.displayName === "string" ? GROUP_NAMES[group.displayName.trim().toLowerCase()] : undefined;
		// Groups without a configured model are dropped quietly: hiding them is the user's choice, not a failed reading.
		if (!group || !name || !Array.isArray(group.buckets) || account[name] || (groupsShown && !groupsShown.has(name))) continue;
		const windows: LocalCodexAccount = {};
		const seen = new Set<string>();
		for (const rawBucket of group.buckets) {
			const bucket = record(rawBucket);
			const key = typeof bucket?.window === "string" ? WINDOWS[bucket.window] : undefined;
			if (!bucket || !key) continue;
			const used = usedPercent(bucket.remainingFraction);
			if (used === undefined) continue;
			if (used === null || seen.has(key)) { partial = true; delete windows[key]; seen.add(key); continue; }
			seen.add(key);
			windows[key] = { usedPercent: used, resetAt: resetAt(bucket.resetTime) } satisfies LocalCodexWindow;
		}
		if (windows.fiveHour || windows.week) account[name] = windows;
	}
	return account.gemini || account.claudeGpt ? { account, partial } : undefined;
}

export async function readLocalAntigravityQuota(files: readonly unknown[], key: string, transport?: LocalCodexTransport, now = Date.now, filter?: LocalCredentialFilter): Promise<ReadResult> {
	const targets: Array<{ auth_index: string; project: string; name?: string }> = [];
	const seen = new Set<string>();
	let partial = false;
	for (const file of files) {
		const entry = record(file);
		if (!entry || entry.disabled !== false || entry.account_type !== "oauth") continue;
		const { provider, type, auth_index } = entry;
		if ((provider ?? type) !== "antigravity" || (type !== undefined && type !== "antigravity")) continue;
		const project = projectFor(entry);
		if (!validId(auth_index) || !project) { partial = true; continue; }
		if (seen.has(auth_index) || (filter && !filter.has(auth_index))) continue;
		if (targets.length >= MAX_LOCAL_ANTIGRAVITY_ACCOUNTS) { partial = true; break; }
		seen.add(auth_index);
		targets.push({ auth_index, project, name: filter?.get(auth_index)?.name ?? localAccountName(entry) });
	}
	if (!targets.length) return { status: "unavailable" };
	// Independent accounts are read concurrently; each request has its own timeout and size cap.
	const results = await Promise.all(targets.map(({ auth_index, project, name }) => localApiCall(key, transport, JSON.stringify({
		auth_index, method: "POST", url: ANTIGRAVITY_QUOTA_URL, header: ANTIGRAVITY_HEADERS, data: JSON.stringify({ project }),
	})).then(wrapper => {
		const result = accountFromRelay(wrapper, filter?.get(auth_index)?.groups);
		return result && name ? { ...result, account: { name, ...result.account } } : result;
	}, () => undefined)));
	const accounts: LocalAntigravityAccount[] = [];
	for (const result of results) {
		if (result) accounts.push(result.account);
		if (!result || result.partial) partial = true;
	}
	const fetchedAt = now();
	if (!accounts.length || !isLocalCodexEpochMs(fetchedAt)) return { status: "unavailable" };
	return { status: "success", reading: { fetchedAt, partial, accounts } };
}
