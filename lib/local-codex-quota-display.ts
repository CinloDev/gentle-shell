import type { ProviderUsage } from "./shell-usage.ts";

export const LOCAL_CODEX_QUOTA_EVENT = "gentle-pi:local-codex-quota/v1";
export const MAX_LOCAL_CODEX_ACCOUNTS = 8;
export const CODEX_FIVE_HOUR_SECONDS = 18_000;
export const CODEX_WEEK_SECONDS = 604_800;
const MAX_DATE_MS = 8_640_000_000_000_000;

export type LocalCodexWindow = { usedPercent: number; resetAt: number | null };
export type LocalCodexAccount = { fiveHour?: LocalCodexWindow; week?: LocalCodexWindow };
/** A reading's account may carry the local part of its email so the user can tell accounts apart. */
export type LocalNamedAccount = { name?: string };
const ACCOUNT_NAME = /^[A-Za-z0-9._+-]{1,32}$/;

export function isLocalAccountName(value: unknown): value is string {
	return typeof value === "string" && ACCOUNT_NAME.test(value);
}

/** The part of a credential's email before the @, or undefined when it is not a plain short name. */
export function localAccountName(entry: Record<string, unknown>): string | undefined {
	for (const field of ["email", "account", "label"]) {
		const value = entry[field];
		if (typeof value !== "string" || !value.includes("@")) continue;
		const name = value.slice(0, value.indexOf("@"));
		return isLocalAccountName(name) ? name : undefined;
	}
	return undefined;
}

/** Display name for account `index`: its own name, else a position only when several accounts share the card. */
export function localAccountLabel(name: unknown, index: number, count: number): string {
	return isLocalAccountName(name) ? name : count > 1 ? `#${index + 1}` : "";
}
export type LocalCodexQuotaReading = { fetchedAt: number; partial: boolean; accounts: Array<LocalCodexAccount & LocalNamedAccount> };

export function onlyFields(value: unknown, fields: readonly string[]): Record<string, unknown> | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).every(key => fields.includes(key))) return undefined;
	return value as Record<string, unknown>;
}

export function isLocalCodexEpochMs(value: unknown): value is number {
	return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_DATE_MS;
}

export function isLocalCodexPercent(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

/** Accept only anonymous bounded numeric readings. All rendered labels belong to Shell. */
export function parseLocalCodexDisplay(payload: unknown): ProviderUsage | undefined {
	const event = onlyFields(payload, ["fetchedAt", "partial", "accounts"]);
	if (!event) return undefined;
	const { fetchedAt, partial, accounts } = event;
	if (!isLocalCodexEpochMs(fetchedAt) || typeof partial !== "boolean" || !Array.isArray(accounts) || accounts.length < 1 || accounts.length > MAX_LOCAL_CODEX_ACCOUNTS) return undefined;
	const limits: ProviderUsage["limits"] = [];
	for (let index = 0; index < accounts.length; index++) {
		const account = onlyFields(accounts[index], ["name", "fiveHour", "week"]);
		if (!account || (account.name !== undefined && !isLocalAccountName(account.name))) return undefined;
		const windows: ProviderUsage["limits"][number]["windows"] = [];
		for (const [key, label, windowSeconds] of [["fiveHour", "5h", CODEX_FIVE_HOUR_SECONDS], ["week", "week", CODEX_WEEK_SECONDS]] as const) {
			const value = account[key];
			if (value === undefined) continue;
			const raw = onlyFields(value, ["usedPercent", "resetAt"]);
			if (!raw) return undefined;
			const { usedPercent, resetAt } = raw;
			if (!isLocalCodexPercent(usedPercent)) return undefined;
			const reset = resetAt === null ? null : isLocalCodexEpochMs(resetAt) ? resetAt : undefined;
			if (reset === undefined) return undefined;
			windows.push({ label, windowSeconds, usedPercent, resetAt: reset });
		}
		if (!windows.length) return undefined;
		limits.push({ name: localAccountLabel(account.name, index, accounts.length), limitReached: false, windows });
	}
	return { provider: "Local Codex", plan: partial ? "real · partial" : "real", fetchedAt, limits };
}
