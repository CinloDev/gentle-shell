import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { USAGE_SOURCE_EVENT, USAGE_SOURCE_SCHEMA, type ProviderUsage, type UsageLimit, type UsageSource } from "../lib/shell-usage.ts";

const VERIFIED_QUOTA_EVENT = "local-cpamc:verified-quota/v1";
const VERIFIED_QUOTA_SCHEMA = "local-cpamc.verified-quota/v1";
const PROVIDER = "cpamc";
const MAX_WINDOWS = 256;
const MAX_DATE_MS = 8_640_000_000_000_000;
const WINDOW_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const MAX_WINDOW_MODELS = 32;
const MAX_WINDOW_MODEL_LENGTH = 128;

function parseWindowModels(value: unknown): string[] | undefined | null {
	if (value === undefined) return undefined;
	if (!Array.isArray(value)) return null;
	if (value.length === 0) return undefined;
	if (value.length > MAX_WINDOW_MODELS) return null;
	const models: string[] = [];
	for (const entry of value) {
		if (typeof entry !== "string") return null;
		if (entry.length === 0 || entry.length > MAX_WINDOW_MODEL_LENGTH) return null;
		if (entry.trim() !== entry) return null;
		if (!WINDOW_MODEL_PATTERN.test(entry)) return null;
		models.push(entry);
	}
	return models;
}

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function epochMs(value: unknown): value is number {
	return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_DATE_MS;
}

function parseSnapshot(payload: unknown, previousFetchedAt: number): ProviderUsage | undefined {
	const raw = record(payload);
	if (!raw || raw.schema !== VERIFIED_QUOTA_SCHEMA) return undefined;
	const { fetchedAt, windows } = raw;
	if (!epochMs(fetchedAt) || fetchedAt <= previousFetchedAt) return undefined;
	if (!Array.isArray(windows)) return undefined;
	const count = windows.length;
	if (!Number.isInteger(count) || count < 1 || count > MAX_WINDOWS) return undefined;

	const limits = new Map<string, UsageLimit>();
	for (let index = 0; index < count; index++) {
		const row = record(windows[index]);
		if (!row) return undefined;
		const { upstream, label, seconds, usedPercent, resetAt, models } = row;
		const name = upstream === "codex" ? "Codex" : upstream === "antigravity" ? "Antigravity" : undefined;
		if (!name || (label !== "5h" && label !== "week" && label !== "window")) return undefined;
		if (typeof seconds !== "number" || seconds !== (label === "5h" ? 18_000 : label === "week" ? 604_800 : 0)) return undefined;
		if (typeof usedPercent !== "number" || !Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100) return undefined;
		if (!epochMs(resetAt)) return undefined;
		const bound = parseWindowModels(models);
		if (bound === null) return undefined;

		// Anonymous upstream windows cannot establish that CPAMC has no route left.
		const limit = limits.get(name) ?? { name, limitReached: false, windows: [] };
		limit.windows.push(bound === undefined ? { label, windowSeconds: seconds, usedPercent, resetAt } : { label, windowSeconds: seconds, usedPercent, resetAt, models: bound });
		limits.set(name, limit);
	}
	return { provider: PROVIDER, plan: undefined, fetchedAt, limits: [...limits.values()] };
}

export default function installLocalCpamcUsage(pi: ExtensionAPI): void {
	let snapshot: ProviderUsage | undefined;
	const source: UsageSource = {
		schema: USAGE_SOURCE_SCHEMA,
		provider: PROVIDER,
		// Shell may supply a provider key, fetch function, and current time.
		// This source uses none of them: only /usage changes the reading.
		async fetch() { return snapshot && structuredClone(snapshot); },
	};
	pi.events.on(VERIFIED_QUOTA_EVENT, (payload: unknown) => {
		let next: ProviderUsage | undefined;
		try { next = parseSnapshot(payload, snapshot?.fetchedAt ?? 0); } catch { return; }
		if (!next) return;
		snapshot = next;
		// The existing owner refreshes the scoped provider on registration.
		pi.events.emit(USAGE_SOURCE_EVENT, source);
	});
}
