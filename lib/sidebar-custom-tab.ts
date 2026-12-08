import { isSidebarPanelId } from "./sidebar-panel-providers.ts";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

const FILE = "sidebar-custom-tab.json";
const LEGACY_SCHEMA = "gentle-pi.sidebar-custom-tab/v1";
const SCHEMA = "gentle-pi.sidebar-custom-tab/v2";
export const CUSTOM_TAB_LIMIT = 4;
const BUILT_IN_LABELS = new Set(["MAIN", "GIT", "TREE", "PROF", "MEM", "STAT"]);

type CustomTabs = { labels: string[]; hidden: number[]; panels: Array<string | null>; malformed: boolean };

function tabLabel(value: string): string {
	return (value.normalize("NFC").toUpperCase().match(/\p{L}/gu) ?? []).slice(0, 3).join("");
}

export function readSidebarCustomTabs(home: string): CustomTabs {
	try {
		const value = JSON.parse(readFileSync(join(home, FILE), "utf8"));
		if (value?.schema === LEGACY_SCHEMA && typeof value.label === "string") {
			const label = tabLabel(value.label);
			return { labels: [label && !BUILT_IN_LABELS.has(label) ? label : "TAB"], hidden: [], panels: [], malformed: false };
		}
		if (value?.schema === SCHEMA && Array.isArray(value.labels) && value.labels.length <= CUSTOM_TAB_LIMIT &&
			value.labels.every((label: unknown) => typeof label === "string" && label && label === tabLabel(label) && !BUILT_IN_LABELS.has(label)) &&
			new Set(value.labels).size === value.labels.length && (value.hidden === undefined || (Array.isArray(value.hidden) &&
			value.hidden.every((slot: number) => Number.isInteger(slot) && slot >= 0 && slot < value.labels.length) && new Set(value.hidden).size === value.hidden.length)) && (value.panels === undefined || (Array.isArray(value.panels) &&
			value.panels.length <= value.labels.length && value.panels.every((id: unknown) => id === null || isSidebarPanelId(id))))) {
			return { labels: value.labels, hidden: value.hidden ?? [], panels: value.panels ?? [], malformed: false };
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { labels: [], hidden: [], panels: [], malformed: false };
	}
	return { labels: [], hidden: [], panels: [], malformed: true };
}

function checkedCustomTabs(home: string, expected: CustomTabs): CustomTabs {
	const current = readSidebarCustomTabs(home);
	if (current.malformed) throw new Error(`Cannot update malformed or unreadable custom tab preference: ${FILE}`);
	if (current.labels.length !== expected.labels.length || current.labels.some((label, i) => label !== expected.labels[i]) ||
		current.hidden.length !== expected.hidden.length || current.hidden.some(slot => !expected.hidden.includes(slot)) ||
		current.panels.length !== expected.panels.length || current.panels.some((id, i) => id !== expected.panels[i])) {
		throw new Error("Custom tabs changed in another session. Review the updated list and try again.");
	}
	return current;
}

export function saveSidebarCustomTab(home: string, expected: CustomTabs, index: number, input: string): CustomTabs {
	const current = checkedCustomTabs(home, expected);
	if (!Number.isInteger(index) || index < 0 || index > current.labels.length || index >= CUSTOM_TAB_LIMIT) throw new Error("Custom tab slot is unavailable.");
	const label = tabLabel(input);
	if (!label) throw new Error("Tab name must include at least one letter.");
	if (BUILT_IN_LABELS.has(label) || current.labels.some((other, i) => other === label && i !== index)) throw new Error(`Tab name ${label} is already in use.`);
	const labels = [...current.labels];
	labels[index] = label;
	return writeSidebarCustomTabs(home, { ...current, labels });
}

export function setSidebarCustomTabHidden(home: string, expected: CustomTabs, index: number, hidden: boolean): CustomTabs {
	const current = checkedCustomTabs(home, expected);
	if (!Number.isInteger(index) || index < 0 || index >= current.labels.length) throw new Error("Custom tab slot is unavailable.");
	const slots = current.hidden.filter(slot => slot !== index);
	if (hidden) slots.push(index);
	return writeSidebarCustomTabs(home, { ...current, hidden: slots });
}

export function assignSidebarCustomTabPanel(home: string, expected: CustomTabs, index: number, id: string | null): CustomTabs {
	const current = checkedCustomTabs(home, expected);
	if (!Number.isInteger(index) || index < 0 || index >= current.labels.length) throw new Error("Custom tab slot is unavailable.");
	if (id !== null && !isSidebarPanelId(id)) throw new Error("Invalid sidebar panel ID.");
	const panels = Array.from({ length: current.labels.length }, (_, slot) => slot === index ? id : current.panels[slot] ?? null);
	while (panels.length && panels.at(-1) === null) panels.pop();
	return writeSidebarCustomTabs(home, { ...current, panels });
}

function writeSidebarCustomTabs(home: string, tabs: CustomTabs): CustomTabs {
	const file = join(home, FILE);
	const temporary = `${file}.${randomUUID()}.tmp`;
	mkdirSync(home, { recursive: true });
	try {
		writeFileSync(temporary, `${JSON.stringify({ schema: SCHEMA, labels: tabs.labels, ...(tabs.hidden.length ? { hidden: tabs.hidden } : {}), ...(tabs.panels.length ? { panels: tabs.panels } : {}) })}\n`, { flag: "wx", mode: 0o600 });
		renameSync(temporary, file);
	} finally {
		try { unlinkSync(temporary); } catch { /* Rename consumed the temporary file. */ }
	}
	return tabs;
}
