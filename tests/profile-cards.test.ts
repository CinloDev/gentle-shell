import assert from "node:assert/strict";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import test from "node:test";
import { paintGauge } from "../lib/shell-gauge.ts";
import { parseLocalCodexDisplay } from "../lib/local-codex-quota-display.ts";
import { parseCodexUsage, parseNanQuota } from "../lib/shell-usage.ts";
import { stripAnsi } from "../lib/terminal-theme.ts";
import { buildProfileCards, profileCardGroups, renderProfileCards, type ProfileCardId, type ProfileCardsSnapshot } from "../lib/profile-cards.ts";

const theme = { fg: (_role: string, text: string) => text };
const plain = (rows: string[]) => rows.map(row => row.replace(/\x1b\[[0-9;]*m/g, ""));

const full: ProfileCardsSnapshot = {
	quotas: [parseCodexUsage({ plan_type: "Plus", rate_limit: { primary_window: { used_percent: 25, limit_window_seconds: 18000 } } }, 0)],
	profile: { label: "team (session)", tier: "standard" },
	model: { id: "claude-x/opus-9", provider: "anthropic", effort: "high", contextPercent: 42, costTotal: 0.25 },
	routing: [
		{ role: "explore", model: "gemini/flash" },
		{ role: "worker", model: "anthropic/sonnet" },
	],
};

test("profile card frames align headers and groups for every collapse combination and empty state", () => {
	const ids: ProfileCardId[] = ["profile", "model", "routing", "quotas"];
	for (const snapshot of [full, { routing: [] }]) for (const density of ["comfortable", "compact", "minimal"] as const) for (const width of [12, 16, 30, 60]) for (let mask = 0; mask < 16; mask++) {
		const collapsed = new Set(ids.filter((_id, index) => mask & (1 << index)));
		const frame = buildProfileCards(snapshot, theme, width, density, { collapsed });
		assert.deepEqual(renderProfileCards(snapshot, theme, width, density, { collapsed }), frame.rows);
		assert.deepEqual(profileCardGroups(snapshot, density, { collapsed }, width).groups, frame.groups);
		if (width < 16) { assert.deepEqual(frame, { rows: [], groups: [], headers: [], actions: [], entries: [], roles: [] }); continue; }
		assert.deepEqual(frame.headers.map(header => header.id), ids);
		frame.groups.forEach((group, index) => {
			assert.equal(frame.headers[index].row, group.start);
			assert.match(frame.rows[group.start], new RegExp(`${collapsed.has(ids[index]) ? "▸" : "▾"} ${ids[index].toUpperCase().slice(0, 4)}`));
			assert.equal(group.end - group.start === 1, collapsed.has(ids[index]));
			if (index) assert.equal(group.start - frame.groups[index - 1].end, density === "comfortable" ? 1 : 0);
		});
		assert.equal(frame.groups.at(-1)!.end, frame.rows.length);
		assert.deepEqual(buildProfileCards(snapshot, theme, width, density, { collapsed: new Set() }).rows, renderProfileCards(snapshot, theme, width, density));
	}
});

test("profile cards spend the full useful width on long identity and routing text", () => {
	const colored = { fg: (_role: string, text: string) => `\x1b[36m${text}\x1b[39m` };
	for (const paint of [theme, colored]) for (const width of [16, 20, 30, 60]) {
		const label = "配置-team-".repeat(12), id = "模型-model-".repeat(12);
		const snapshot: ProfileCardsSnapshot = { profile: { label }, model: { provider: "provider", id, costTotal: 0 }, routing: [{ role: "explore", model: id }, { role: "worker", model: "short" }] };
		const rows = renderProfileCards(snapshot, paint, width, "compact");
		const groups = profileCardGroups(snapshot, "compact", {}, width).groups;
		const fitted = (text: string) => `  ${text}${" ".repeat(width - 2 - visibleWidth(text))}`;
		assert.equal(rows[groups[0].start + 1], fitted(paint.fg("text", truncateToWidth(label, width - 2, "…"))));
		assert.equal(rows[groups[1].start + 1], fitted(paint.fg("text", truncateToWidth(`provider · ${id}`, width - 2, "…"))));
		const role = truncateToWidth("explore", Math.max(1, Math.floor((width - 6) / 2)), "…");
		// The marker column is reserved on every row (one gap + one marker char),
		// so the model budget shrinks by 2 and the row ends with the marker —
		// letter or space — in the same right-edge column.
		const model = truncateToWidth(id, width - 2 - visibleWidth(role) - 3 - 2, "…");
		const marker = " ";
		assert.equal(rows[groups[2].start + 1], fitted(`${paint.fg("text", role)}${paint.fg("muted", " → ")}${paint.fg("accent", model)}${marker}${marker}`));
		assert.ok(rows.every(row => visibleWidth(row) <= width));
		if (width >= 20) assert.equal(plain([rows[groups[2].start + 2]])[0].trimEnd(), "  worker  → short", "shorter role is padded to the same column");
	}
});

test("profile cards paint the active profile, model/context and routing rows", () => {
	const text = plain(renderProfileCards(full, theme as never, 60)).join("\n");
	assert.match(text, /PROFILE/);
	assert.match(text, /team \(session\)/);
	assert.match(text, /Standard/);
	assert.match(text, /MODEL/);
	assert.match(text, /anthropic .*opus-9/);
	assert.match(text, /high/i);
	assert.match(text, /42%/);
	assert.match(text, /\$0\.25/);
	assert.match(text, /ROUTING/);
	assert.match(text, /explore → gemini\/flash/);
	assert.match(text, /worker  → anthropic\/sonnet/);
});

test("PROFILE quotas align responsive left-style gauges and preserve percentages before reset columns", () => {
	const now = 1_788_600_000_000;
	for (const colored of [false, true]) for (const width of [16, 20, 30, 50, 70]) {
		const paint = colored ? { fg: (_role: string, text: string) => `\x1b[36m${text}\x1b[39m` } : theme;
		const snapshot: ProfileCardsSnapshot = { routing: [], now, quotas: [{ provider: "nan", plan: "Pro", fetchedAt: now - 60000, limits: [
			{ name: "模型-long", limitReached: false, windows: [{ label: "5h", usedPercent: 0, windowSeconds: null, resetAt: now + 3600000 }, { label: "week", usedPercent: 100, windowSeconds: null, resetAt: null }] },
			{ name: "bad", limitReached: false, windows: [{ label: "", usedPercent: NaN, windowSeconds: null, resetAt: null }, { label: "", usedPercent: Infinity, windowSeconds: null, resetAt: null }] },
		] }] };
		const frame = buildProfileCards(snapshot, paint, width, "compact");
		const quotasGroup = frame.groups[frame.headers.findIndex(header => header.id === "quotas")];
		const body = frame.rows.slice(quotasGroup.start + 1, quotasGroup.end);
		const room = width - 2;
		const windowRoom = width - 4;
		const resetWidth = "1h 0m".length;
		let resetColumn = resetWidth + 1;
		const desiredName = "week".length;
		let cells = windowRoom - (6 + resetColumn) - desiredName;
		if (cells < 4) { resetColumn = 0; cells = windowRoom - 6 - desiredName; }
		cells = Math.max(2, cells);
		const nameWidth = Math.max(1, windowRoom - (6 + resetColumn) - cells);
		const fitted = (text: string, right = "") => `  ${text}${" ".repeat(Math.max(0, width - 2 - visibleWidth(text) - visibleWidth(right)))}${right}`;
		const header = truncateToWidth("nan · Pro · updated 1m ago", Math.max(1, room - 7), "…");
		assert.equal(body[0], fitted(paint.fg("accent", header.slice(0, 3)) + (header.length > 3 ? paint.fg("muted", header.slice(3)) : ""), paint.fg("muted", "% left")));
		assert.equal(body[1], fitted(paint.fg("text", truncateToWidth("模型-long", room, "…"))));
		for (const [index, name, used, reset] of [[2, "5h", 0, "1h 0m"], [3, "week", 100, ""]] as const) {
			const left = 100 - used;
			const label = truncateToWidth(name, nameWidth, "…");
			const tone = left <= 5 ? "error" : left <= 20 ? "warning" : "accent";
			const resetText = resetColumn ? paint.fg("muted", ` ${reset.padStart(resetWidth)}`) : "";
			const content = `${paint.fg("muted", label + " ".repeat(nameWidth - visibleWidth(label)))} ${paintGauge(left, paint, cells, undefined, tone)}${paint.fg(tone === "accent" ? "text" : tone, ` ${`${left}%`.padStart(4)}`)}${resetText}`;
			assert.equal(body[index], `    ${content}${" ".repeat(Math.max(0, width - 4 - visibleWidth(content)))}`, `width ${width}, row ${index}`);
		}
		assert.equal(body.length, 4, "nonfinite windows have no rows");
		assert.ok(frame.rows.every(row => visibleWidth(row) <= width));
		const custom = buildProfileCards({ ...snapshot, gauge: { filled: "#", emptyGlyph: ".", ok: "accent" } }, paint, width, "compact");
		assert.match(plain(custom.rows).join("\n"), /\.{2,}|#{2,}/);
	}
});

test("PROFILE quotas render only providers and models the profile routing names", () => {
	const now = 1_788_600_000_000;
	const nan = { provider: "nan", plan: "Pro", fetchedAt: now, limits: [
		{ name: "deepseek-v4-flash", limitReached: false, windows: [{ label: "", usedPercent: 10, windowSeconds: null, resetAt: null }] },
		{ name: "glm5", limitReached: false, windows: [{ label: "", usedPercent: 20, windowSeconds: null, resetAt: null }] },
	] };
	const codex = { provider: "openai-codex", plan: "Plus", fetchedAt: now, limits: [{ name: "codex", limitReached: false, windows: [{ label: "5h", usedPercent: 30, windowSeconds: null, resetAt: null }] }] };
	const referenced: ProfileCardsSnapshot = { routing: [{ role: "worker", model: "nan/glm5" }], quotas: [nan, codex], now };
	const text = plain(renderProfileCards(referenced, theme, 70)).join("\n");
	assert.match(text, /nan · Pro/);
	assert.match(text, /glm5\s+[▰▱]+\s+80%/);
	assert.doesNotMatch(text, /deepseek-v4-flash/);
	assert.doesNotMatch(text, /openai-codex/);
	const unmatched = plain(renderProfileCards({ routing: [{ role: "worker", model: "nan/absent-model" }], quotas: [nan], now }, theme, 70)).join("\n");
	assert.match(unmatched, /deepseek-v4-flash/);
	assert.match(unmatched, /glm5/);
	assert.doesNotMatch(plain(renderProfileCards({ routing: [{ role: "worker", model: "other-provider/m" }], quotas: [nan, codex], now }, theme, 70)).join("\n"), /deepseek-v4-flash[\s\S]*openai-codex/);
	const empty = plain(renderProfileCards({ routing: [], quotas: [nan, codex], now }, theme, 70)).join("\n");
	assert.match(empty, /openai-codex · Plus/);
	assert.match(empty, /nan · Pro/);
});

test("PROFILE profile card body rows publish open-profiles entries, headers do not", () => {
	const now = 1_788_600_000_000;
	const populated = buildProfileCards({ profile: { label: "team (session)", tier: "standard" }, routing: [], now }, theme, 50);
	const profileGroup = populated.groups.find((_group, index) => populated.headers[index]?.id === "profile");
	assert.ok(profileGroup);
	const rowsWith = populated.entries.map(entry => entry.row);
	assert.ok(rowsWith.length >= 1, "populated profile body has entry rows");
	for (const row of rowsWith) {
		assert.ok(row > populated.headers[0].row, "inside the profile card");
		assert.ok(!populated.headers.some(header => header.row === row), "never a header row");
	}
	const absent = buildProfileCards({ routing: [], now }, theme, 50);
	assert.equal(absent.entries.length, 0, "no profile, no entry");
	const folded = buildProfileCards({ profile: { label: "team (session)" }, routing: [], now }, theme, 50, "compact", { collapsed: new Set(["profile"]) });
	assert.equal(folded.entries.length, 0, "folded card has no body entries");
	const modelRows = buildProfileCards({ profile: { label: "team (session)" }, routing: [], now }, theme, 50).entries;
	assert.ok(modelRows.every(entry => entry.id === "open-profiles"), "scoped entry ids only");
});

test("PROFILE routing rows append the effort letter in a distinct color at the right edge", () => {
	const now = 1_788_600_000_000;
	const snapshot: ProfileCardsSnapshot = {
		routing: [
			{ role: "worker", model: "nan/glm5", effort: "high" },
			{ role: "explore", model: "nan/qwen", effort: "off" },
			{ role: "plain", model: "nan/glm3" },
		],
		now,
	};
	const frame = buildProfileCards(snapshot, theme, 60);
	const routingGroup = frame.groups[frame.headers.findIndex(header => header.id === "routing")];
	const body = frame.rows.slice(routingGroup.start + 1, routingGroup.end);
	// Distinct color: the letter is painted with a different theme role than the
	// muted name/accent model inks, and right-aligned past the model text.
	// The role-distinguishing theme must wrap with invisible ANSI only: a theme
	// that adds visible prefix text would inflate the row width and trip the
	// outer clip, hiding the very marker this test checks.
	const themed = buildProfileCards(snapshot, { fg: (role, text) => `\u001b[9${role.length}m${text}\u001b[39m` }, 60);
	const themedRouting = themed.groups[themed.headers.findIndex(header => header.id === "routing")];
	const themedBody = themed.rows.slice(themedRouting.start + 1, themedRouting.end);
	const tail = (row: string) => row.trimEnd();
	// The letter carries its own ANSI role (role.length 7 = "warning"),
	// distinct from the text/muted/accent inks on the same row.
	assert.match(themedBody[0], /\x1b\[97mh\x1b\[39m$/, "high gets its letter in a distinct role at the right edge");
	assert.match(themedBody[1], /\x1b\[97mo\x1b\[39m$/, "off gets o");
	assert.doesNotMatch(themedBody[2].trimEnd(), /\x1b\[97m[a-z]\x1b\[39m$/, "no effort defined, no letter");
	assert.equal(themedBody[2].endsWith(" "), true, "an undefined effort keeps the reserved blank marker");
	// The marker column is aligned across every row: with long models, every row
	// truncates to the same budget so the … column and the letter column (letter
	// or reserved space) sit at fixed positions — `… h` everywhere.
	const longModel = "cpamc/cilon-gpt/gpt-6.1-sol";
	const wide = buildProfileCards({ routing: [
		{ role: "review-reliability-reviewer", model: longModel, effort: "high" },
		{ role: "review-reliability-refuter", model: longModel + "-x", effort: "off" },
		{ role: "review-reliability-passive", model: longModel + "-x" },
	], now }, theme, 60);
	const wideLines = wide.rows.map(row => stripAnsi(row)).filter(line => line.includes(" → "));
	const dots = new Set(wideLines.map(line => line.indexOf("…")));
	assert.equal(dots.size, 1, "the … column is identical on every routing row");
	const markers = new Set(wideLines.map(line => line.length - 1));
	assert.equal(markers.size, 1, "the marker column is identical on every routing row");
	const workerLine = wideLines[0];
	assert.ok(workerLine && /…\sh$/.test(workerLine.trimEnd()), "a truncated model ends … one column before the letter");
	const passiveLine = wideLines[2];
	assert.ok(passiveLine && !/[a-z]$/.test(passiveLine.trimEnd()), "an undefined effort paints no letter");
	const plainLine = wideLines.find(line => line.includes("passive"));
	assert.ok(plainLine && !/[a-z]$/.test(plainLine.trimEnd()), "an undefined effort paints a blank marker");
});

test("PROFILE routing aligns arrows and model starts in display cells", () => {
	const snapshot: ProfileCardsSnapshot = { routing: [
		{ role: "gentle-ai-explore", model: "provider/alpha-long-model", effort: "high" },
		{ role: "短-01", model: "provider/bravo-long-model" },
		{ role: "judge", model: "provider/charlie-long-model", effort: "off" },
	] };
	for (const width of [16, 28, 44]) {
		const frame = buildProfileCards(snapshot, theme, width, "compact");
		const group = frame.groups[frame.headers.findIndex(header => header.id === "routing")];
		const lines = frame.rows.slice(group.start + 1, group.end);
		const modelColumns = lines.map(line => visibleWidth(line.split(" → ")[0]) + 3);
		assert.equal(new Set(modelColumns).size, 1, `${width} columns: every model starts in the same cell`);
		assert.deepEqual(lines.map(line => line.split(" → ")[1].trimEnd().slice(0, 1)), ["p", "p", "p"]);
		assert.ok(lines.every(line => visibleWidth(line) === width));
		assert.deepEqual(lines.map(line => line.at(-1)), ["h", " ", "o"]);
	}
});

test("PROFILE model context row paints the shared context gauge", () => {
	const rows = plain(renderProfileCards(full, theme, 60));
	const contextRow = rows.find(row => row.includes("Context"));
	assert.ok(contextRow, "renders the context row");
	assert.match(contextRow, /Context ▰*▱* 42%/);
	const cells = (contextRow.match(/[▰▱]/g) ?? []).length;
	assert.equal(cells, 16, "the context gauge uses the quota 16-cell budget");
});

test("PROFILE model and routing rows publish their role targets for the focused modal open", () => {
	const now = 1_788_600_000_000;
	const snapshot: ProfileCardsSnapshot = {
		profile: { label: "team (session)" },
		model: { id: "glm5", provider: "nan", effort: "high", contextPercent: 40, costTotal: 0.25 },
		routing: [{ role: "worker", model: "nan/glm5" }, { role: "explore", model: "nan/qwen" }],
		quotas: [{ provider: "nan", plan: "Pro", fetchedAt: now, limits: [{ name: "glm5", limitReached: false, windows: [{ label: "", usedPercent: 20, windowSeconds: null, resetAt: null }] }] }],
		now,
	};
	const frame = buildProfileCards(snapshot, theme, 60);
	const modelGroup = frame.groups[frame.headers.findIndex(header => header.id === "model")];
	const modelRole = frame.roles.find(role => role.row > modelGroup.start && role.row < modelGroup.end);
	assert.equal(modelRole?.role, "orchestrator", "the model card's first row focuses the orchestrator");
	const routingGroup = frame.groups[frame.headers.findIndex(header => header.id === "routing")];
	const routingRoles = frame.roles.filter(role => role.row > routingGroup.start && role.row < routingGroup.end).map(role => role.role);
	assert.deepEqual(routingRoles, ["worker", "explore"], "each routing row carries its own agent");
	const folded = buildProfileCards(snapshot, theme, 60, "compact", { collapsed: new Set(["routing"]) });
	assert.equal(folded.roles.filter(role => role.role === "worker").length, 0, "folded routing has no role targets");
	const empty = buildProfileCards({ routing: [], now }, theme, 60);
	assert.equal(empty.roles.length, 0, "no model, no role targets");
});

test("PROFILE quota hint exposes a fetch action only while the hint row is rendered", () => {
	const now = 1_788_600_000_000;
	const empty = buildProfileCards({ routing: [] }, theme, 50);
	const hintRow = empty.rows.findIndex(row => plain([row])[0].includes("Run /gentle:usage to fetch"));
	assert.ok(hintRow > 0);
	assert.deepEqual(empty.actions, [{ id: "fetch-quotas", row: hintRow }]);
	const codex = { provider: "openai-codex", plan: "Plus", fetchedAt: now, limits: [{ name: "codex", limitReached: false, windows: [{ label: "5h", usedPercent: 30, windowSeconds: null, resetAt: null }] }] };
	const populated = buildProfileCards({ routing: [], quotas: [codex], now }, theme, 50);
	assert.equal(populated.actions.length, 0);
	const collapsed = buildProfileCards({ routing: [] }, theme, 50, "compact", { collapsed: new Set(["quotas"]) });
	assert.equal(collapsed.actions.length, 0);
});

test("PROFILE inserts one styled local refresh action into expanded QUOTAS without changing its other rows", () => {
	const now = Date.parse("2030-01-01T00:00:00Z");
	const localCodexQuota = parseLocalCodexDisplay({ fetchedAt: now, partial: false, accounts: [{ name: "fixture-codex", fiveHour: { usedPercent: 25, resetAt: now + 3_600_000 }, week: { usedPercent: 75, resetAt: now + 86_400_000 } }] })!;
	const painted = { fg: (role: string, value: string) => `${role === "warning" ? "\x1b[33m" : role === "accent" ? "\x1b[35m" : "\x1b[90m"}${value}\x1b[39m` };
	for (const quotas of [[], full.quotas]) for (const local of [undefined, localCodexQuota]) for (const width of [16, 44, 50]) {
		const snapshot: ProfileCardsSnapshot = { routing: [], now, quotas, localCodexQuota: local };
		const before = buildProfileCards(snapshot, painted, width, "comfortable");
		const optedIn = { ...snapshot, localQuotaRefreshAvailable: true };
		const after = buildProfileCards(optedIn, painted, width, "comfortable");
		const quotasIndex = before.headers.findIndex(({ id }) => id === "quotas");
		const group = before.groups[quotasIndex];
		const row = group.start + (before.actions.length ? 2 : 1);
		assert.deepEqual(after.actions, [...before.actions, { id: "refresh-local-quotas", row }]);
		assert.equal(plain([after.rows[row]])[0].trimEnd(), width === 16 ? "  ↻ Refresh loc…" : "  ↻ Refresh local");
		assert.ok(after.rows[row].startsWith("  \x1b[35m↻ Refresh"), "the action uses the accent role at rest");
		assert.deepEqual(after.rows.toSpliced(row, 1), before.rows, "one row, no added blank line or moved hint");
		assert.deepEqual(after.groups[quotasIndex], { start: group.start, end: group.end + 1 });
		assert.ok(after.rows.every(line => visibleWidth(line) <= width));
		const hovered = buildProfileCards(optedIn, painted, width, "comfortable", { hovered: "refresh-local-quotas" });
		assert.equal(hovered.rows[row], after.rows[row].replace("\x1b[35m", "\x1b[33m"));
		assert.deepEqual(hovered.rows.toSpliced(row, 1), before.rows);
		const folded = { collapsed: new Set<ProfileCardId>(["quotas"]) };
		assert.deepEqual(buildProfileCards(optedIn, painted, width, "comfortable", folded), buildProfileCards(snapshot, painted, width, "comfortable", folded));
	}
});

test("PROFILE quotas render normalized cached providers, caps and resets without nonfinite percentages", () => {
	const now = 1_788_600_000_000;
	const codex = parseCodexUsage({ plan_type: "Plus", rate_limit: { primary_window: { used_percent: 25, limit_window_seconds: 18000, reset_after_seconds: 3600 }, secondary_window: { used_percent: 80, limit_window_seconds: 604800 } } }, now);
	const nan = parseNanQuota({ models: [{ model: "glm5.3", fullCap: 1000, tokensUsed: 200, periodEnd: (now + 86400000) / 1000 }] }, now);
	const snapshot: ProfileCardsSnapshot = { routing: [], quotas: [codex, nan], now };
	const text = plain(renderProfileCards(snapshot, theme, 70)).join("\n");
	assert.match(text, /openai-codex · Plus/);
	assert.match(text, /codex\s+5h\s+[▰▱]+\s+75% 1h 0m/);
	assert.match(text, /week\s+[▰▱]+\s+20%/);
	assert.match(text, /nan[\s\S]*glm5\.3\s+[▰▱]+\s+80%\s+1d 0h/);
	assert.doesNotMatch(text, /Run \/gentle:usage/);
	assert.match(plain(renderProfileCards({ ...snapshot, now: now + 172800000 }, theme, 70)).join("\n"), /75%\s+now/, "stale cache stays visible");
	codex.limits[0].windows[0].usedPercent = Number.NaN;
	codex.limits[0].windows[1].usedPercent = Number.POSITIVE_INFINITY;
	for (const width of [16, 20, 30, 70]) {
		const rows = renderProfileCards(snapshot, theme, width);
		assert.ok(rows.every(row => visibleWidth(row) <= width));
		assert.doesNotMatch(plain(rows).join("\n"), /NaN|Infinity/);
	}
});

test("profile cards paint honest empty states and never invent data", () => {
	const text = plain(renderProfileCards({ routing: [] }, theme as never, 60)).join("\n");
	assert.match(text, /No active profile/);
	assert.match(text, /No model\./);
	assert.match(text, /No routing rows/);
	assert.ok(plain(renderProfileCards({ routing: [] }, theme, 60)).some(row => row.trim() === "Run /gentle:usage to fetch"));
	assert.doesNotMatch(text, /\d+%/);
	assert.doesNotMatch(text, /→/);
});

test("profile card rows truncate to the rail width on every card", () => {
	const wide: ProfileCardsSnapshot = {
		profile: { label: "a-very-long-profile-name-that-keeps-going (session)" },
		model: { id: "an-extremely-long-model-identifier/with-path-segments", provider: "some-provider", contextPercent: 100, costTotal: 1234.5 },
		routing: [{ role: "an-absurdly-long-role-name-beyond-any-reasonable-width", model: "provider/of-a-very-long-model-name-indeed" }],
	};
	for (const width of [16, 20, 30]) {
		for (const row of plain(renderProfileCards(wide, theme as never, width))) {
			assert.ok(row.length <= width, `width ${width}: ${JSON.stringify(row)}`);
		}
	}
});

test("profile cards keep density gaps outside populated and empty card ranges", () => {
	for (const snapshot of [full, { routing: [] }]) for (const density of ["comfortable", "compact", "minimal"] as const) {
		const rows = plain(renderProfileCards(snapshot, theme, 30, density));
		const { groups } = profileCardGroups(snapshot, density)!;
		assert.equal(groups.length, 4);
		assert.equal(groups[0].start, 0);
		assert.equal(groups.at(-1)!.end, rows.length);
		groups.forEach((group, index) => {
			assert.match(rows[group.start], /PROFILE|MODEL|QUOTAS|ROUTING/);
			if (!index) return;
			const gap = rows.slice(groups[index - 1].end, group.start);
			assert.deepEqual(gap, density === "comfortable" ? [" ".repeat(30)] : []);
		});
	}
});

test("profile cards declare their card groups so a transparent rail frames each card", () => {
	const rows = plain(renderProfileCards(full, theme as never, 60));
	const groups = profileCardGroups(full);
	assert.ok(groups);
	assert.equal(groups.loose?.length ?? 0, 0);
	assert.ok(groups.groups.length >= 3, JSON.stringify(groups));
	for (const group of groups.groups) {
		assert.ok(group.start >= 0 && group.end <= rows.length, JSON.stringify(groups));
		assert.ok(/PROFILE|MODEL|QUOTAS|ROUTING/.test(rows[group.start]), rows[group.start]);
	}
});

test("PROFILE quotas paint a validated per-window models binding as secondary text", () => {
	const now = 1_788_600_000_000;
	const quotas = [{ provider: "cpamc", plan: undefined, fetchedAt: now, limits: [
		{ name: "Codex", limitReached: false, windows: [{ label: "5h", usedPercent: 10, windowSeconds: 18_000, resetAt: null, models: ["gpt-5.5", "codex-mini"] }] },
		{ name: "Antigravity", limitReached: false, windows: [{ label: "window", usedPercent: 20, windowSeconds: 0, resetAt: null }] },
	] }];
	const text = plain(renderProfileCards({ routing: [], quotas, now }, theme, 70)).join("\n");
	assert.match(text, /Codex\s+5h\s+[▰▱]+\s+90%[\s\S]*↳ gpt-5\.5, codex-mini/);
	assert.match(text, /window\s+[▰▱]+\s+80%(?!.*gpt-5\.5)/);
});

test("PROFILE quotas without a models binding render exactly as today", () => {
	const now = 1_788_600_000_000;
	const limits = [{ name: "Codex", limitReached: false, windows: [{ label: "5h", usedPercent: 10, windowSeconds: 18_000, resetAt: null }] }];
	const bare = plain(renderProfileCards({ routing: [], quotas: [{ provider: "cpamc", plan: undefined, fetchedAt: now, limits }], now }, theme, 70)).join("\n");
	const emptyModels = plain(renderProfileCards({ routing: [], quotas: [{ provider: "cpamc", plan: undefined, fetchedAt: now, limits: [{ name: "Codex", limitReached: false, windows: [{ label: "5h", usedPercent: 10, windowSeconds: 18_000, resetAt: null, models: [] }] }] }], now }, theme, 70)).join("\n");
	assert.equal(emptyModels, bare, "an empty binding keeps today's rows byte-identical");
	assert.doesNotMatch(bare, /gpt-|, /);
});

test("PROFILE quotas show the Go shared allowance as what is left", () => {
	const now = 1_788_600_000_000;
	const quotas = [{ provider: "opencode-go", plan: undefined, fetchedAt: now, limits: [{ name: "Shared", limitReached: false, windows: [{ label: "5h", usedPercent: 0, windowSeconds: 18_000, resetAt: now + 3_600_000 }] }] }];
	const text = plain(renderProfileCards({ routing: [], quotas, now }, theme, 70)).join("\n");
	assert.match(text, /Shared\s+5h\s+[▰▱]+\s+100%\s+1h 0m/);
	assert.doesNotMatch(text, /, |· gpt|· claude/);
});

test("every QUOTAS provider header is accent over muted, with one thin rule between providers and none above the first", () => {
	const sgr: Record<string, number> = { accent: 32, text: 37, muted: 90, borderMuted: 34 };
	const roles = { fg: (role: string, text: string) => `\x1b[${sgr[role] ?? 39}m${text}\x1b[39m` };
	const now = 1_000_000;
	const opencode = { provider: "opencode-go", plan: "Go", fetchedAt: now, limits: [{ name: "Shared", limitReached: false, windows: [{ label: "5h", usedPercent: 10, windowSeconds: 18_000, resetAt: null }] }] };
	const localCodexQuota = parseLocalCodexDisplay({ fetchedAt: now, partial: false, accounts: [{ name: "team.01", fiveHour: { usedPercent: 81, resetAt: null } }] })!;
	const rule = /─{58}/g;
	const both = buildProfileCards({ routing: [], quotas: [opencode], now, localCodexQuota }, roles, 60).rows.join("\n");
	assert.match(both, /\x1b\[32mopencode-go\x1b\[39m\x1b\[90m · Go · updated just now\x1b\[39m/, "name accented, plan and age muted");
	assert.match(both, /\x1b\[32mCodex\x1b\[39m\x1b\[90m · just now/);
	assert.equal((both.match(rule) ?? []).length, 1, "exactly one rule between the two providers");
	assert.match(both, /\x1b\[34m─{58}/, "the rule uses the muted border tone");
	assert.match(both, /opencode-go[\s\S]*Shared[\s\S]*5h[\s\S]*─{58}[\s\S]*Codex/, "the rule sits between them");
	const single = buildProfileCards({ routing: [], quotas: [opencode], now }, roles, 60).rows.join("\n");
	assert.doesNotMatch(single, /─{20}/, "a single provider has no rule");
	assert.match(single, /\x1b\[32mopencode-go\x1b\[39m/);
	const hint = buildProfileCards({ routing: [], now, localCodexQuota }, roles, 60).rows.join("\n");
	assert.equal((hint.match(rule) ?? []).length, 0, "no rule above the first provider after a hint-free local start");
	const hinted = buildProfileCards({ routing: [], now, quotas: [], localCodexQuota }, roles, 60).rows.join("\n");
	assert.equal((hinted.match(rule) ?? []).length, 0, "the fetch hint is not a provider, so it adds no rule");
	const two = buildProfileCards({ routing: [], quotas: [opencode, { ...opencode, provider: "openai-codex" }], now }, roles, 60).rows.join("\n");
	assert.equal((two.match(rule) ?? []).length, 1, "ordinary providers are separated too");
});

test("PROFILE ordinary providers use the local left style: legend, group row, indented windows, full-width bars", () => {
	const now = 1_788_600_000_000;
	const windows = [{ label: "5h", usedPercent: 0, windowSeconds: 18_000, resetAt: null }, { label: "week", usedPercent: 5, windowSeconds: null, resetAt: null, models: ["model-a", "model-b"] }, { label: "month", usedPercent: 3, windowSeconds: null, resetAt: null }];
	const go = { provider: "opencode-go", plan: undefined, fetchedAt: now - 600_000, limits: [{ name: "Shared", limitReached: false, windows }] };
	const other = { provider: "other", plan: "X", fetchedAt: now, limits: [{ name: "hidden-model", limitReached: false, windows: [{ label: "5h", usedPercent: 50, windowSeconds: null, resetAt: null }] }, { name: "shown-model", limitReached: false, windows: [{ label: "", usedPercent: 40, windowSeconds: null, resetAt: null }] }] };
	const rows = plain(renderProfileCards({ routing: [], quotas: [go], now }, theme, 42));
	const start = rows.findIndex(row => row.includes("opencode-go"));
	assert.equal(rows[start], `  opencode-go · updated 10m ago${" ".repeat(42 - 2 - "opencode-go · updated 10m ago".length - "% left".length)}% left`);
	assert.equal(rows[start + 1].trimEnd(), "  Shared");
	const [five, week, models, month] = rows.slice(start + 2, start + 6);
	assert.match(five, /^ {4}5h {4}▰{27} 100%\s*$/);
	assert.match(week, /^ {4}week {2}▰{26}▱  95%\s*$/);
	assert.equal(models.trimEnd(), "    ↳ model-a, model-b", "the models line stays under its window, indented");
	assert.match(month, /^ {4}month ▰{26}▱  97%\s*$/);
	assert.ok(rows.every(row => visibleWidth(row) <= 42));
	const routed = plain(renderProfileCards({ routing: [{ role: "w", model: "other/shown-model" }], quotas: [other], now }, theme, 42)).join("\n");
	assert.match(routed, /shown-model[\s\S]*60%/);
	assert.doesNotMatch(routed, /hidden-model/);
});

test("PROFILE quotas draw one group name row for consecutive limits of the same group", () => {
	const usage = {
		provider: "openai-codex", plan: "Plus", fetchedAt: 0, limits: [
			{ name: "codex", limitReached: false, windows: [{ label: "5h", usedPercent: 62, windowSeconds: 18_000, resetAt: null }] },
			{ name: "codex", limitReached: false, windows: [{ label: "week", usedPercent: 12, windowSeconds: 604_800, resetAt: null }] },
		],
	};
	const rows = plain(buildProfileCards({ ...full, routing: [], quotas: [usage], now: 0 }, theme, 42, "comfortable", { collapsed: new Set() }).rows).map(row => row.trim());
	const at = rows.indexOf("codex");
	assert.equal(rows.filter(row => row === "codex").length, 1, "one codex row");
	assert.match(rows[at + 1] ?? "", /^5h\s+▰+▱*\s+38%$/);
	assert.match(rows[at + 2] ?? "", /^week\s+▰+▱*\s+88%$/);
});
