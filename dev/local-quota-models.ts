import type { AntigravityGroup } from "../lib/local-antigravity-quota-display.ts";
import { localCredentialModels, validId, type LocalCodexTransport, type LocalCredentialFilter } from "./local-codex-quota-client.ts";

const PROVIDERS = new Set(["codex", "antigravity"]);
const MAX_LOOKUPS = 32;

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** Antigravity's quota group for a model id, by the family name it carries. */
function modelGroup(model: string): AntigravityGroup | undefined {
	const id = model.slice(model.lastIndexOf("/") + 1).toLowerCase();
	if (id.includes("gemini")) return "gemini";
	if (id.includes("claude") || id.includes("gpt")) return "claudeGpt";
	return undefined;
}

/** Whether Pi has a model for this credential model id: exact, or a variant id that extends it ("-high"). */
function piUses(piModels: readonly string[], model: string): boolean {
	return piModels.some(id => id === model || id.startsWith(`${model}-`));
}

/**
 * Which local credentials (and, for Antigravity, which quota groups) Pi actually routes to.
 * Pi reaches one credential through ids prefixed like the credential's own model ids
 * (`<prefix>/<model>`), so only those credentials and groups are shown. A credential whose
 * models cannot be read stays visible with every group: unknown never hides real data.
 * Returns undefined, meaning "show everything", when Pi has no local models.
 */
export async function configuredCredentialFilter(files: readonly unknown[], key: string, transport: LocalCodexTransport | undefined, piModels: readonly string[]): Promise<LocalCredentialFilter | undefined> {
	if (!piModels.length) return undefined;
	const candidates: Array<{ auth_index: string; provider: string; name: unknown }> = [];
	for (const file of files) {
		const entry = record(file);
		if (!entry || entry.disabled !== false || !PROVIDERS.has(String(entry.provider)) || !validId(entry.auth_index)) continue;
		if (candidates.length >= MAX_LOOKUPS) break;
		candidates.push({ auth_index: entry.auth_index, provider: String(entry.provider), name: entry.name });
	}
	const looked = await Promise.all(candidates.map(candidate => localCredentialModels(key, candidate.name, transport).catch(() => undefined)));
	const filter = new Map<string, { groups?: ReadonlySet<string> }>();
	candidates.forEach((candidate, index) => {
		const models = looked[index];
		if (!models) { filter.set(candidate.auth_index, {}); return; }
		const used = models.filter(model => model.includes("/") && piUses(piModels, model));
		if (!used.length) return;
		if (candidate.provider !== "antigravity") { filter.set(candidate.auth_index, {}); return; }
		const groups = new Set<string>(used.map(modelGroup).filter((group): group is AntigravityGroup => group !== undefined));
		filter.set(candidate.auth_index, groups.size ? { groups } : {});
	});
	return filter;
}
