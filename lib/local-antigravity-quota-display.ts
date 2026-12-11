import type { ProviderUsage } from "./shell-usage.ts";
import {
	CODEX_FIVE_HOUR_SECONDS, CODEX_WEEK_SECONDS, isLocalAccountName, isLocalCodexEpochMs, isLocalCodexPercent, localAccountLabel, onlyFields,
	type LocalCodexAccount, type LocalNamedAccount,
} from "./local-codex-quota-display.ts";

export const LOCAL_ANTIGRAVITY_QUOTA_EVENT = "gentle-pi:local-antigravity-quota/v1";
export const MAX_LOCAL_ANTIGRAVITY_ACCOUNTS = 16;

/** Antigravity reports one quota group per model family; each has 5h/week windows like Codex. */
export const ANTIGRAVITY_GROUPS = { gemini: "Gemini", claudeGpt: "Claude/GPT" } as const;
export type AntigravityGroup = keyof typeof ANTIGRAVITY_GROUPS;
export type LocalAntigravityAccount = Partial<Record<AntigravityGroup, LocalCodexAccount>> & LocalNamedAccount;
export type LocalAntigravityQuotaReading = { fetchedAt: number; partial: boolean; accounts: LocalAntigravityAccount[] };

const GROUP_KEYS = Object.keys(ANTIGRAVITY_GROUPS) as AntigravityGroup[];

/** Accept only bounded numeric readings and a validated short account name. Every other label belongs to Shell. */
export function parseLocalAntigravityDisplay(payload: unknown): ProviderUsage | undefined {
	const event = onlyFields(payload, ["fetchedAt", "partial", "accounts"]);
	if (!event) return undefined;
	const { fetchedAt, partial, accounts } = event;
	if (!isLocalCodexEpochMs(fetchedAt) || typeof partial !== "boolean" || !Array.isArray(accounts) || accounts.length < 1 || accounts.length > MAX_LOCAL_ANTIGRAVITY_ACCOUNTS) return undefined;
	const limits: ProviderUsage["limits"] = [];
	for (let index = 0; index < accounts.length; index++) {
		const account = onlyFields(accounts[index], ["name", ...GROUP_KEYS]);
		if (!account || (account.name !== undefined && !isLocalAccountName(account.name))) return undefined;
		// One limit per account: its name heads the rows, each window is labeled with its model group.
		const windows: ProviderUsage["limits"][number]["windows"] = [];
		// Under the Antigravity header a Gemini-only account needs no group name;
		// once Claude/GPT appears too, every window keeps its group to stay unambiguous.
		const geminiOnly = account.claudeGpt === undefined;
		for (const group of GROUP_KEYS) {
			if (account[group] === undefined) continue;
			const windowsRaw = onlyFields(account[group], ["fiveHour", "week"]);
			if (!windowsRaw) return undefined;
			const before = windows.length;
			for (const [key, label, windowSeconds] of [["fiveHour", "5h", CODEX_FIVE_HOUR_SECONDS], ["week", "week", CODEX_WEEK_SECONDS]] as const) {
				if (windowsRaw[key] === undefined) continue;
				const raw = onlyFields(windowsRaw[key], ["usedPercent", "resetAt"]);
				if (!raw || !isLocalCodexPercent(raw.usedPercent)) return undefined;
				const reset = raw.resetAt === null ? null : isLocalCodexEpochMs(raw.resetAt) ? raw.resetAt : undefined;
				if (reset === undefined) return undefined;
				windows.push({ label: geminiOnly ? label : `${ANTIGRAVITY_GROUPS[group]} ${label}`, windowSeconds, usedPercent: raw.usedPercent, resetAt: reset });
			}
			if (windows.length === before) return undefined;
		}
		if (!windows.length) return undefined;
		limits.push({ name: localAccountLabel(account.name, index, accounts.length), limitReached: false, windows });
	}
	return { provider: "Local Antigravity", plan: partial ? "real · partial" : "real", fetchedAt, limits };
}
