import type { ProviderUsage } from "./shell-usage.ts";
import {
	CODEX_FIVE_HOUR_SECONDS, CODEX_WEEK_SECONDS, isLocalCodexEpochMs, isLocalCodexPercent, onlyFields, type LocalCodexAccount,
} from "./local-codex-quota-display.ts";

export const LOCAL_ANTIGRAVITY_QUOTA_EVENT = "gentle-pi:local-antigravity-quota/v1";
export const MAX_LOCAL_ANTIGRAVITY_ACCOUNTS = 16;

/** Antigravity reports one quota group per model family; each has 5h/week windows like Codex. */
export const ANTIGRAVITY_GROUPS = { gemini: "Gemini", claudeGpt: "Claude/GPT" } as const;
export type AntigravityGroup = keyof typeof ANTIGRAVITY_GROUPS;
export type LocalAntigravityAccount = Partial<Record<AntigravityGroup, LocalCodexAccount>>;
export type LocalAntigravityQuotaReading = { fetchedAt: number; partial: boolean; accounts: LocalAntigravityAccount[] };

const GROUP_KEYS = Object.keys(ANTIGRAVITY_GROUPS) as AntigravityGroup[];

/** Accept only anonymous bounded numeric readings. All rendered labels belong to Shell. */
export function parseLocalAntigravityDisplay(payload: unknown): ProviderUsage | undefined {
	const event = onlyFields(payload, ["fetchedAt", "partial", "accounts"]);
	if (!event) return undefined;
	const { fetchedAt, partial, accounts } = event;
	if (!isLocalCodexEpochMs(fetchedAt) || typeof partial !== "boolean" || !Array.isArray(accounts) || accounts.length < 1 || accounts.length > MAX_LOCAL_ANTIGRAVITY_ACCOUNTS) return undefined;
	const limits: ProviderUsage["limits"] = [];
	for (let index = 0; index < accounts.length; index++) {
		const account = onlyFields(accounts[index], GROUP_KEYS);
		if (!account || !Object.keys(account).length) return undefined;
		for (const group of GROUP_KEYS) {
			if (account[group] === undefined) continue;
			const windowsRaw = onlyFields(account[group], ["fiveHour", "week"]);
			if (!windowsRaw) return undefined;
			const windows: ProviderUsage["limits"][number]["windows"] = [];
			for (const [key, label, windowSeconds] of [["fiveHour", "5h", CODEX_FIVE_HOUR_SECONDS], ["week", "week", CODEX_WEEK_SECONDS]] as const) {
				if (windowsRaw[key] === undefined) continue;
				const raw = onlyFields(windowsRaw[key], ["usedPercent", "resetAt"]);
				if (!raw || !isLocalCodexPercent(raw.usedPercent)) return undefined;
				const reset = raw.resetAt === null ? null : isLocalCodexEpochMs(raw.resetAt) ? raw.resetAt : undefined;
				if (reset === undefined) return undefined;
				windows.push({ label, windowSeconds, usedPercent: raw.usedPercent, resetAt: reset });
			}
			if (!windows.length) return undefined;
			const name = ANTIGRAVITY_GROUPS[group];
			limits.push({ name: accounts.length > 1 ? `#${index + 1} ${name}` : name, limitReached: false, windows });
		}
	}
	return { provider: "Local Antigravity", plan: partial ? "real · partial" : "real", fetchedAt, limits };
}
