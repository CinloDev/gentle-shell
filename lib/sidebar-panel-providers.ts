import type { SidebarRail } from "./shell-sidebar.ts";

export type SidebarPanelProvider = {
	id: string;
	label: string;
	create(context: { requestRender: () => void }): { rail: SidebarRail; dispose?: () => void };
};

type Registry = { providers: Map<string, SidebarPanelProvider>; listeners: Set<() => void> };
const KEY = Symbol.for("gentle-pi.sidebar-panel-providers/v1");
const shared = globalThis as typeof globalThis & { [KEY]?: WeakMap<object, Registry> };
const registries = shared[KEY] ??= new WeakMap();

function registry(events: object): Registry {
	let state = registries.get(events);
	if (!state) {
		state = { providers: new Map(), listeners: new Set() };
		registries.set(events, state);
	}
	return state;
}

export function isSidebarPanelId(value: unknown): value is string {
	return typeof value === "string" && /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(value) && value.length <= 80;
}

export function registerSidebarPanelProvider(events: object, provider: SidebarPanelProvider): () => void {
	if (!isSidebarPanelId(provider.id) || typeof provider.label !== "string" || !provider.label.trim() || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(provider.label) || typeof provider.create !== "function") {
		throw new Error("Invalid sidebar panel provider.");
	}
	const state = registry(events);
	const id = provider.id;
	if (state.providers.has(id)) throw new Error(`Sidebar panel provider already registered: ${id}`);
	state.providers.set(id, { ...provider });
	for (const listener of state.listeners) listener();
	let registered = true;
	return () => {
		if (!registered) return;
		registered = false;
		state.providers.delete(id);
		for (const listener of state.listeners) listener();
	};
}

export function sidebarPanelProviders(events: object): ReadonlyMap<string, SidebarPanelProvider> {
	return registry(events).providers;
}

export function onSidebarPanelProvidersChanged(events: object, listener: () => void): () => void {
	const listeners = registry(events).listeners;
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}
