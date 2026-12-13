import type { ProviderUsage } from "./shell-usage.ts";
import {
	CODEX_FIVE_HOUR_SECONDS, CODEX_WEEK_SECONDS, isLocalAccountName, isLocalCodexEpochMs, isLocalCodexPercent,
	localAccountLabel, onlyFields, type LocalCodexWindow, type LocalNamedAccount,
} from "./local-codex-quota-display.ts";

export const MAX_LOCAL_CLAUDE_ACCOUNTS = 8;
export const CLAUDE_QUOTA_WINDOWS = [
	["five_hour", "fiveHour", "5h", CODEX_FIVE_HOUR_SECONDS],
	["seven_day", "week", "week", CODEX_WEEK_SECONDS],
	["seven_day_opus", "opusWeek", "Opus week", CODEX_WEEK_SECONDS],
	["seven_day_sonnet", "sonnetWeek", "Sonnet week", CODEX_WEEK_SECONDS],
] as const;

type WindowId = typeof CLAUDE_QUOTA_WINDOWS[number][1];
const ACCOUNT_FIELDS = ["name", ...CLAUDE_QUOTA_WINDOWS.map(([, key]) => key)];
export type LocalClaudeAccount = LocalNamedAccount & Partial<Record<WindowId, LocalCodexWindow>>;
export type LocalClaudeQuotaReading = { fetchedAt: number; partial: boolean; accounts: LocalClaudeAccount[] };

export function parseLocalClaudeDisplay(payload: unknown): ProviderUsage | undefined {
	const event = onlyFields(payload, ["fetchedAt", "partial", "accounts"]);
	if (!event) return undefined;
	const { fetchedAt, partial, accounts } = event;
	if (!isLocalCodexEpochMs(fetchedAt) || typeof partial !== "boolean" || !Array.isArray(accounts) || accounts.length < 1 || accounts.length > MAX_LOCAL_CLAUDE_ACCOUNTS) return undefined;
	const limits: ProviderUsage["limits"] = [];
	for (const [index, value] of accounts.entries()) {
		const account = onlyFields(value, ACCOUNT_FIELDS);
		if (!account || (account.name !== undefined && !isLocalAccountName(account.name))) return undefined;
		const windows: ProviderUsage["limits"][number]["windows"] = [];
		for (const [, key, label, windowSeconds] of CLAUDE_QUOTA_WINDOWS) {
			if (account[key] === undefined) continue;
			const window = onlyFields(account[key], ["usedPercent", "resetAt"]);
			if (!window || !isLocalCodexPercent(window.usedPercent) || (window.resetAt !== null && !isLocalCodexEpochMs(window.resetAt))) return undefined;
			windows.push({ label, windowSeconds, usedPercent: window.usedPercent, resetAt: window.resetAt as number | null });
		}
		if (!windows.length) return undefined;
		limits.push({ name: localAccountLabel(account.name, index, accounts.length), limitReached: false, windows });
	}
	return { provider: "Local Claude", plan: partial ? "real · partial" : "real", fetchedAt, limits };
}
