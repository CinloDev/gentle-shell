import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { USAGE_SOURCE_EVENT, USAGE_SOURCE_SCHEMA, type UsageSource, type UsageWindow } from "../lib/shell-usage.ts";

const ENDPOINT = "https://opencode.ai/inference/go/v1/usage";
const WINDOWS = [
	["rolling", "5h", 18_000],
	["weekly", "week", 604_800],
	["monthly", "month", 0], // A calendar month has no fixed duration in seconds.
] as const;
const RESET_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function resetTime(value: unknown): number | undefined {
	if (typeof value !== "string") return undefined;
	const date = RESET_TIMESTAMP.exec(value);
	if (!date) return undefined;
	const [year, month, day] = date.slice(1).map(Number);
	// Date.parse normalizes impossible dates such as February 30.
	const lastDay = new Date(0);
	lastDay.setUTCFullYear(year, month, 0);
	if (month < 1 || month > 12 || day < 1 || day > lastDay.getUTCDate()) return undefined;
	const parsed = Date.parse(value);
	return Number.isFinite(parsed) ? parsed : undefined;
}

const source: UsageSource = {
	schema: USAGE_SOURCE_SCHEMA,
	provider: "opencode-go",
	async fetch(apiKey, fetchFn, now) {
		if (!apiKey) return undefined;
		try {
			const response = await fetchFn(ENDPOINT, {
				redirect: "error",
				cache: "no-store",
				headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
			});
			if (!response.ok) return undefined;
			const payload = await response.json() as { usage?: Record<string, { status?: unknown; percent?: unknown; resetsAt?: unknown }> } | null;
			const windows: UsageWindow[] = [];
			let limitReached = false;
			for (const [kind, label, windowSeconds] of WINDOWS) {
				const raw = payload?.usage?.[kind];
				if (raw?.status !== "ok" && raw?.status !== "rate-limited") return undefined;
				const { percent } = raw;
				if (typeof percent !== "number" || !Number.isInteger(percent) || percent < 0 || percent > 100) return undefined;
				const resetAt = resetTime(raw.resetsAt);
				if (resetAt === undefined) return undefined;
				windows.push({ label, windowSeconds, usedPercent: percent, resetAt });
				limitReached ||= raw.status === "rate-limited";
			}
			return { provider: source.provider, plan: undefined, fetchedAt: now, limits: [{ name: "Shared", windows, limitReached }] };
		} catch {
			return undefined;
		}
	},
};

export default function installLocalOpenCodeGoUsage(pi: ExtensionAPI): void {
	pi.on("session_start", () => { pi.events.emit(USAGE_SOURCE_EVENT, source); });
}
