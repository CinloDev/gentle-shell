import type { AntigravityGroup } from "../lib/local-antigravity-quota-display.ts";
import { isLocalAccountName } from "../lib/local-codex-quota-display.ts";
import { localCredentialModels, validId, type LocalCodexTransport, type LocalCredentialFilter } from "./local-codex-quota-client.ts";
import { localClaudeCredentials } from "./local-claude-quota-client.ts";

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

/** A Claude generation suffix (such as -5) is not an effort variant. */
function piUsesClaude(piModels: readonly string[], model: string): boolean {
	return piModels.some(id => id === model || id === `${model}-high`);
}

/** The credential's one model prefix (`<prefix>/<model>`), when it has exactly one distinct and displayable prefix. */
function singlePrefix(models: readonly string[]): string | undefined {
	const prefixes = new Set(models.filter(model => model.includes("/")).map(model => model.slice(0, model.indexOf("/"))));
	const [only] = prefixes;
	return prefixes.size === 1 && isLocalAccountName(only) ? only : undefined;
}

/** Only verified credential aliases and quota groups may appear for the active models. */
export async function configuredCredentialFilter(files: readonly unknown[], key: string, transport: LocalCodexTransport | undefined, piModels: readonly string[]): Promise<{ filter: LocalCredentialFilter; partial: boolean }> {
	const filter = new Map<string, { groups?: ReadonlySet<string>; name?: string }>();
	let partial = false;
	if (!piModels.length) return { filter, partial };
	const candidates: Array<{ auth_index: string; provider: string; name: unknown }> = [];
	for (const file of files) {
		const entry = record(file);
		if (!entry || entry.disabled !== false || !PROVIDERS.has(String(entry.provider)) || !validId(entry.auth_index)) continue;
		if (candidates.length >= MAX_LOOKUPS) { partial = true; break; }
		candidates.push({ auth_index: entry.auth_index, provider: String(entry.provider), name: entry.name });
	}
	// Leave the existing providers' lookup budget and ordering unchanged.
	const claude = localClaudeCredentials(files);
	if (claude.length > MAX_LOOKUPS) partial = true;
	for (const { auth_index, name } of claude.slice(0, MAX_LOOKUPS)) candidates.push({ auth_index, provider: "claude", name });
	const looked = await Promise.all(candidates.map(candidate => localCredentialModels(key, candidate.name, transport).catch(() => undefined)));
	candidates.forEach((candidate, index) => {
		const models = looked[index];
		if (!models) { partial = true; return; }
		const matches = candidate.provider === "claude" ? piUsesClaude : piUses;
		const used = models.filter(model => model.includes("/") && matches(piModels, model));
		if (!used.length) return;
		const name = singlePrefix(models);
		const named = name ? { name } : {};
		if (candidate.provider !== "antigravity") { filter.set(candidate.auth_index, named); return; }
		const families = used.map(modelGroup);
		if (families.includes(undefined)) partial = true;
		const groups = new Set<string>(families.filter((group): group is AntigravityGroup => group !== undefined));
		if (groups.size) filter.set(candidate.auth_index, { groups, ...named });
	});
	return { filter, partial };
}
