import { profileRoleEntries } from "./agent-profiles.ts";
import { resolveSessionProfile, sessionProfileModelProfiles } from "./session-profile-freeze.ts";

export const LOCAL_PROVIDER_QUOTAS_EVENT = "gentle-pi:local-provider-quotas/v1";

type QuotaModel = { provider: string; id: string; baseUrl?: string };
type QuotaModelRegistry = { getAll(): readonly QuotaModel[] };

export function localQuotaModelId(model: QuotaModel | undefined): string | undefined {
	if (!model) return undefined;
	try {
		const url = new URL(model.baseUrl ?? "");
		if ((url.protocol === "http:" || url.protocol === "https:") &&
			["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.port === "8317") return model.id;
	} catch { /* A missing or unrecognized endpoint is not local. */ }
	return undefined;
}

/** Resolve the active agent routes only, without treating the registry as routing. */
export function localQuotaRouteIds(options: Parameters<typeof resolveSessionProfile>[0], registry: QuotaModelRegistry | undefined): string[] {
	const profile = sessionProfileModelProfiles(resolveSessionProfile(options, "read-only"));
	const routes = profile ? profileRoleEntries(profile).map(([, entry]) => entry.model) : [];
	if (!routes.length) return [];
	let models: readonly QuotaModel[];
	try { models = registry?.getAll() ?? []; } catch { return []; }
	const ids = new Set<string>();
	for (const route of routes) {
		const ref = route?.trim().toLowerCase();
		if (!ref) continue;
		// Prefer a qualified reference; raw ids can themselves contain slashes.
		const qualified = models.filter(model => `${model.provider}/${model.id}`.toLowerCase() === ref);
		const matches = qualified.length ? qualified : models.filter(model => model.id.toLowerCase() === ref);
		const id = matches.length === 1 ? localQuotaModelId(matches[0]) : undefined;
		if (id) ids.add(id);
	}
	return [...ids];
}

export function localQuotaModelIds(routes: readonly string[], orchestrator: QuotaModel | undefined): string[] {
	const id = localQuotaModelId(orchestrator);
	return [...new Set(id ? [...routes, id] : routes)].sort();
}

export function localQuotaScope(sessionId: string, modelIds: readonly string[]): string {
	return JSON.stringify([sessionId, ...modelIds]);
}
