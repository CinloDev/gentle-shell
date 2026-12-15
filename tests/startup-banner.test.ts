import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import test from "node:test";
import { syncBuiltinESMExports } from "node:module";
import fs from "node:fs/promises";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import startup, { isPiCliSubcommandInvocation, readBannerConfig, readGitBranch, rosePulseTicks } from "../extensions/startup-banner.ts";
import { setBundledInstallForTesting } from "../lib/gentle-shell-bundled.ts";
import { InteractiveMode, createEventBus, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Container, HStack, Spacer, Text, TuiAltScreen, VStack, visibleWidth, type Component, type Terminal } from "@earendil-works/pi-tui";
import { stripAnsi } from "../lib/terminal-theme.ts";

// The banner reads process.env directly; a suite launched from a delegated
// child must still exercise the parent paths (gentle-shell#1690).
delete process.env.GENTLE_PI_AGENTS_CHILD;

test("startup artwork spells Gentle Shell with aligned animation spans", () => {
	const source = readFileSync(new URL("../extensions/startup-banner.ts", import.meta.url), "utf8");
	const logo = JSON.parse(source.match(/const TEXT_LOGO = (\[[\s\S]*?\]);/)![1].replace(/,\s*]/, "]")) as string[];
	const weights = JSON.parse(source.match(/const LETTER_WEIGHTS = (\[[^;]+\]);/)![1]) as number[];
	// Preserve the original script, including its descending G and dark shadow.
	const gentle = [
		"                  ▄▄▄▀▀▀▀▀██                                ▄▄▀▄▄",
		"              ▄▄█▀▀▒▒▒▒▒▄▄█▀▒                   ▄██     ▄▄█▀█▄█▀▒▒",
		"          ▄▄██▀▒▒▒▒▒▄▄▄▀▀▒▒▒▒        ▄▄▄  ▀▀▀▀██▀▀▀▀▀███▀█▄▀▀▒▒▒▒",
		"        ▄██▀▒▒▒▒     ▒▒▄▄█ ▄▄▄▀██ ▄▄▄▀▀▀▄  ▄██▀▒▒▒▒▄██▀▀▀▒▄▄███",
		"       ██▀▒▒▒     ▄▄▄███▀▄██▀▀▀▄▄██▀▀▄█▀▄▄██▀▒▒▒▄▄██▀▒▒▄██▀▀▀▄▄",
		"       ▀█▄▄▄▄▄▀▀▀█▄▄███▄▒▀▀▀▀▀▀▒▀▀▒▒▀▀▀▀▒██▄▄▀▀▀ ▀█▄▀▀▀ ▀▀▀▀▀▒▒",
		"        ▒▄▄▄█▀▀▀█▄█▀▀▒▒▒▒ ▒▒▒▒▒▒ ▒▒  ▒▒▒▒ ▒▒▒▒▒▒▒ ▒▒▒▒▒▒ ▒▒▒▒▒",
		"     ▄▄▀▀ ▒▒▒▒▄██▀▒▒▒▒",
		"   ▄█ ▒▒▒▄▄██▀▀▒▒▒▒",
		"    ▀▀▀▀▀▀▒▒▒▒▒▒",
		"     ▒▒▒▒▒▒",
	];
	assert.equal(logo.length, 11, "retain the full-height script silhouette");
	for (const [row, prefix] of gentle.entries()) {
		assert.ok(logo[row].startsWith(prefix), `original Gentle script row ${row}`);
		assert.ok(logo[row].includes("▒") || row === 0, "retain dark shadow");
	}
	assert.equal(weights.length, 11, "one variable-width span per GENTLESHELL letter");
	assert.ok(new Set(weights).size > 2, "script spans must not use fixed block-font widths");
	assert.ok(logo.slice(0, 7).every((line) => /[▄▀█]/.test(line.slice(68))), "Shell has tall slanted strokes");
	assert.ok(logo.slice(1, 7).every((line) => /▒/.test(line.slice(68))), "Shell retains the dark shadow");
	const shell = logo.map((line) => line.slice(68));
	assert.match(shell[0], /▄▄█▀▀▀██/, "S has its upper bowl");
	assert.match(shell[3], /▀▀▀██▄▄/, "S curves into its lower bowl");
	assert.match(shell[5], /▀█▄▄▄▄█▀▀▒▒/, "S closes with a shadowed exit stroke");
	assert.match(shell[4], /▄██▀▄██▀██▒/, "h has a rising stem and connected arch");
	assert.deepEqual(logo.slice(3, 6).map((line) => line.slice(93, 101)), [
		" ▄▄▀▀██ ",
		"▄██▄▄▀▒ ",
		"▀█▄▄▄▄▀▀",
	], "e has an upper loop/counter, a crossbar, and a curved lower exit rather than a wedge");
	assert.equal(logo[3][100], " ", "e loop stays distinct from the following l");
	assert.equal(logo[4][100], " ", "e counter opens before the l stem without moving it");
	assert.equal(shell[0].split("▄▄▀▄▄").length - 1, 2, "both l ascenders retain looped tops");
	assert.match(shell[5], /█▄▄▀▀▀▄▄▀█▄▄▀▀▀$/, "both l exits connect with an ascending script stroke");
	assert.equal(Math.max(...logo.map((line) => line.length)), 120, "connected script retains glyph scale while tightening letter placement");
	// Like Gentle, adjacent baseline strokes must meet, not merely have smaller gaps.
	assert.match(shell[4], /▀██▄▄██▀▄██▀██▒/, "S exit meets the h entry");
	assert.match(shell[5], /▀█▄▄▄▄▀▀█▄▄▀▀▀/, "e lower exit still meets the unchanged l stem");
	assert.match(shell[5], /██▄▄▀▀█▄▄▄▄▀▀/, "h exit remains connected to e");
	assert.deepEqual(weights, [22, 9, 8, 9, 8, 9, 10, 13, 8, 8, 13]);
	assert.equal(weights.reduce((sum, width) => sum + width, 0), Math.max(...logo.map((line) => line.length)) - 3,
		"span widths exactly cover the ink bounds from the G descender to the final l shadow");
});

test("startup branch lookup uses direct git argv and hides its Windows child", async () => {
	const calls: Array<{ command: string; args: readonly string[]; options: Record<string, unknown> }> = [];
	const run = ((command: string, args: readonly string[], options: Record<string, unknown>, callback: (error: Error | null, stdout: string) => void) => {
		calls.push({ command, args, options });
		callback(null, "main\n");
	}) as typeof import("node:child_process").execFile;
	assert.equal(await readGitBranch("/repo with spaces & metacharacters", run), "On branch main");
	assert.deepEqual(calls, [{
		command: "git",
		args: ["-C", "/repo with spaces & metacharacters", "branch", "--show-current"],
		options: { encoding: "utf8", shell: false, windowsHide: true, timeout: 3000 },
    }]);
});

// S4: a hung `git branch` (for example a repository rooted at HOME) must not
// keep the banner waiting; a timeout reads as the ordinary failure path.
test("startup branch lookup times out into the not-a-repo fallback", { skip: process.platform === "win32" }, async (t) => {
	const bin = mkdtempSync(join(tmpdir(), "gp-banner-slow-git-"));
	writeFileSync(join(bin, "git"), "#!/bin/sh\nexec sleep 3\n", { mode: 0o755 });
	const previousPath = process.env.PATH;
	process.env.PATH = `${bin}:${previousPath ?? ""}`;
	t.after(() => {
		process.env.PATH = previousPath;
		rmSync(bin, { recursive: true, force: true });
	});
	const started = Date.now();
	assert.equal(await readGitBranch(bin, undefined, 200), "Not a git repo");
	assert.ok(Date.now() - started < 2000, "the lookup must stop at its timeout");
});

test("startup banner keeps animating after invalidate and cleans up on dispose", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "gp-banner-quality-"));
	writeFileSync(join(home, "animations.json"), '{"schema":"gentle-pi.animations/v1","policy":"quality"}');
	const previousHome = process.env.GENTLE_PI_CONFIG_HOME;
	process.env.GENTLE_PI_CONFIG_HOME = home;
	t.after(() => {
		if (previousHome === undefined) delete process.env.GENTLE_PI_CONFIG_HOME;
		else process.env.GENTLE_PI_CONFIG_HOME = previousHome;
		rmSync(home, { recursive: true, force: true });
	});
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
	t.mock.method(fs, "readFile", async () => JSON.stringify({ showRose: true, showTextLogo: true, color: "pink" }));
	syncBuiltinESMExports();
	t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
	const argv = process.argv;
	process.argv = ["node"];
	t.after(() => { process.argv = argv; });
	for (const [key, value] of [["rows", 40], ["columns", 160]] as const) {
		const descriptor = Object.getOwnPropertyDescriptor(process.stdout, key);
		Object.defineProperty(process.stdout, key, { configurable: true, writable: true, value });
		t.after(() => descriptor ? Object.defineProperty(process.stdout, key, descriptor) : Reflect.deleteProperty(process.stdout, key));
	}
	let start: Function;
	let shutdown: Function;
	let header: { render(width: number): string[]; invalidate(): void; dispose(): void };
	let renders = 0;
	startup({ on: (name: string, fn: Function) => {
		if (name === "session_start") start = fn;
		if (name === "session_shutdown") shutdown = fn;
	}, registerCommand() {}, getCommands: () => [], getAllTools: () => [] } as unknown as ExtensionAPI);
	await start!({}, { hasUI: true, cwd: "/fixture", ui: { setHeader: (factory: Function) => {
		header = factory({ requestRender() { renders++; } }, { fg: (_role: string, text: string) => text });
	} } });
	t.mock.timers.tick(50);
	assert.match(header!.render(200).join("\n"), /\x1b\[38;2;95;30;60m▒/, "script shadow keeps the dark pink palette");
	const afterBoot = renders;
	t.mock.timers.tick(25);
	assert.ok(renders > afterBoot, "animation timer requests renders");
	header!.invalidate();
	const afterInvalidate = renders;
	t.mock.timers.tick(25);
	assert.ok(renders > afterInvalidate, "invalidate() must not stop the animation timer");
	header!.dispose();
	const afterDispose = renders;
	t.mock.timers.tick(25);
	assert.equal(renders, afterDispose, "dispose() stops the animation timer");
	shutdown!();
	t.mock.timers.tick(25);
	assert.equal(renders, afterDispose, "session_shutdown cleanup stays idle");
});

test("animation modes retain banner lifetime policy, final artwork and approximate duration", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "gp-banner-animations-"));
	const previousHome = process.env.GENTLE_PI_CONFIG_HOME;
	process.env.GENTLE_PI_CONFIG_HOME = home;
	t.after(() => {
		if (previousHome === undefined) delete process.env.GENTLE_PI_CONFIG_HOME;
		else process.env.GENTLE_PI_CONFIG_HOME = previousHome;
		rmSync(home, { recursive: true, force: true });
	});
	t.mock.method(fs, "readFile", async () => JSON.stringify({ showRose: true, showTextLogo: true, color: "pink" }));
	syncBuiltinESMExports();
	t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
	const argv = process.argv;
	process.argv = ["node"];
	t.after(() => { process.argv = argv; });
	for (const [key, value] of [["rows", 40], ["columns", 200]] as const) {
		const descriptor = Object.getOwnPropertyDescriptor(process.stdout, key);
		Object.defineProperty(process.stdout, key, { configurable: true, writable: true, value });
		t.after(() => descriptor ? Object.defineProperty(process.stdout, key, descriptor) : Reflect.deleteProperty(process.stdout, key));
	}
	let boot: () => void;
	let pulse: () => void;
	let active = false;
	let delay = 0;
	let clock = 0;
	let paints = 0;
	t.mock.method(Date, "now", () => clock);
	t.mock.method(globalThis, "setTimeout", (callback: () => void, ms: number) => {
		if (ms === 50) boot = callback; // Never run operational stats/home reads.
		return {};
	});
	t.mock.method(globalThis, "setInterval", (callback: () => void, ms: number) => {
		pulse = callback; delay = ms; active = true; return {};
	});
	t.mock.method(globalThis, "clearInterval", () => { active = false; });
	let start: (event: unknown, ctx: unknown) => Promise<void>;
	let shutdown: () => void;
	let header: { render(width: number): string[]; dispose(): void };
	// Stroke warmup is module-global; keep duration driving isolated from cold-start tests.
	const { default: isolatedStartup } = await import(new URL("../extensions/startup-banner.ts?animations", import.meta.url).href) as typeof import("../extensions/startup-banner.ts");
	isolatedStartup({ on: (name: string, fn: typeof start) => {
		if (name === "session_start") start = fn;
		if (name === "session_shutdown") shutdown = fn as unknown as () => void;
	}, registerCommand() {}, getCommands: () => [], getAllTools: () => [] } as unknown as ExtensionAPI);
	const ctx = { hasUI: true, cwd: "/fixture", ui: { setHeader(factory: (tui: unknown, theme: unknown) => typeof header) {
		header = factory({ requestRender() { paints++; } }, { fg: (_role: string, text: string) => text });
	} } };
	const save = (policy: string) => writeFileSync(join(home, "animations.json"), JSON.stringify({ schema: "gentle-pi.animations/v1", policy }));
	try {
		save("potato");
		await start!({}, ctx); boot!();
		assert.equal(active, false, "potato starts no animation interval");
		const staticArt = stripAnsi(header!.render(200).join("\n"));
		assert.match(staticArt, /[▄▀█]/);
		assert.match(staticArt, /[\u2800-\u28ff]/);
		header!.dispose();
		let qualityDuration = 0;
		let qualityPaints = 0;
		for (const policy of ["quality", "performance"]) {
			save(policy);
			await start!({}, ctx); boot!();
			for (let i = 0; i < 15; i++) await new Promise<void>((resolve) => setImmediate(resolve));
			assert.equal(delay, policy === "quality" ? 25 : 250);
			save("potato"); // Already-created animation keeps its policy.
			const began = clock;
			const before = paints;
			while (active && clock - began <= 5500) { clock += delay; pulse!(); }
			assert.equal(active, false, "finishes and clears the interval");
			assert.equal(stripAnsi(header!.render(200).join("\n")), staticArt);
			if (policy === "quality") { qualityDuration = clock - began; qualityPaints = paints - before; }
			else {
				assert.ok(Math.abs(clock - began - qualityDuration) <= 250);
				assert.ok(paints - before <= Math.ceil(qualityPaints / 10));
			}
			header!.dispose();
		}

		// Slow device: 5s wall-clock cap hits before animation reaches natural finish.
		save("quality");
		await start!({}, ctx); boot!();
		for (let i = 0; i < 15; i++) await new Promise<void>((resolve) => setImmediate(resolve));
		clock += 5100;
		pulse!();
		assert.equal(active, false, "clears interval on 5s timeout");
		assert.equal(stripAnsi(header!.render(200).join("\n")), staticArt, "fast-forwards to complete static artwork on 5s timeout without frozen letters or sparkle");
		header!.dispose();
	} finally { shutdown!(); }
});

for (const { savedLegacyBanner, lateResources } of [
	{ savedLegacyBanner: false, lateResources: false },
	{ savedLegacyBanner: true, lateResources: false },
	{ savedLegacyBanner: false, lateResources: true },
]) {
	test(`the stock fullscreen header routes native resources into a separate Inventory (legacy config: ${savedLegacyBanner}, late resources: ${lateResources})`, async (t) => {
		const home = mkdtempSync(join(tmpdir(), "gp-banner-neko-"));
		const previousHome = process.env.GENTLE_PI_CONFIG_HOME;
		const argv = process.argv;
		process.env.GENTLE_PI_CONFIG_HOME = home;
		process.argv = ["node", "pi"];
		t.after(() => {
			process.argv = argv;
			if (previousHome === undefined) delete process.env.GENTLE_PI_CONFIG_HOME;
			else process.env.GENTLE_PI_CONFIG_HOME = previousHome;
			rmSync(home, { recursive: true, force: true });
		});
		const bannerPath = join(home, "banner.json");
		const legacyConfig = '{"showRose":true,"showTextLogo":true,"color":"cyan"}\n';
		if (savedLegacyBanner) writeFileSync(bannerPath, legacyConfig);
		writeFileSync(join(home, "animations.json"), '{"schema":"gentle-pi.animations/v1","policy":"quality"}');
		const terminal = { rows: 50, columns: 180 };
		for (const key of ["rows", "columns"] as const) {
			const descriptor = Object.getOwnPropertyDescriptor(process.stdout, key);
			Object.defineProperty(process.stdout, key, { configurable: true, get: () => terminal[key] });
			t.after(() => descriptor ? Object.defineProperty(process.stdout, key, descriptor) : Reflect.deleteProperty(process.stdout, key));
		}
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const intervals = t.mock.method(globalThis, "setInterval", () => ({}));
		type Start = (event: unknown, ctx: unknown) => Promise<void>;
		type Header = Component & { dispose?(): void };
		let start: Start;
		let shutdown: () => void;
		let header: Header;
		let installs = 0;
		const renders = new EventEmitter();
		const commands: string[] = [];
		class NativeSection extends Text { setExpanded() {} }
		const headers = new Container();
		const resources = new Container();
		const chat = new Container();
		const document = new Container();
		for (const child of [headers, resources, chat]) document.addChild(child);
		chat.addChild(new Text("Warning: runtime notice", 0, 0));
		const tui = { mode: "fullscreen", terminal, [Symbol.for("@earendil-works/pi-tui/viewport")]: true, children: [document], requestRender: () => renders.emit("render") };
		const listings = ["[Context]\n  AGENTS.md", "[Skills]\n  fixture-skill", "[Prompts]\n  /fixture-prompt", "[Extensions]\n  fixture-extension.ts"];
		const listing = new NativeSection(listings[0], 0, 0);
		const populateResources = () => {
			resources.clear();
			resources.addChild(new Spacer(1));
			for (const [index, text] of listings.entries()) {
				resources.addChild(index === 0 ? listing : new NativeSection(text, 0, 0));
				resources.addChild(new Spacer(1));
			}
			for (const child of nativeDiagnostics.children) resources.addChild(child);
		};
		// Build warnings through Pi itself: even its “[Skill warnings]” block
		// can contain real resource errors and must then remain entirely native.
		const sdk = import.meta.resolve("@earendil-works/pi-coding-agent");
		const { theme, initTheme } = await import(new URL("./modes/interactive/theme/theme.js", sdk).href);
		initTheme("dark");
		let mixed = false;
		const nativeDiagnostics = new Container();
		const nativeMode = InteractiveMode.prototype as unknown as {
			showLoadedResources(this: object, options: object): void;
			formatDiagnostics(this: object, diagnostics: readonly object[], sources: Map<unknown, unknown>): string;
			showPackageUpdateNotification(this: object, packages: string[]): void;
		};
		nativeMode.showLoadedResources.call({
			loadedResourcesContainer: nativeDiagnostics,
			shouldShowStartupDetails: () => false,
			session: {
				resourceLoader: {
					getSkills: () => ({ skills: [], diagnostics: [{ type: "warning", message: "collision" }] }),
					getPrompts: () => ({ prompts: [], diagnostics: [] }),
					getThemes: () => ({ themes: [], diagnostics: [] }),
					getExtensions: () => ({ extensions: [], errors: [] }),
				},
				extensionRunner: { getCommandDiagnostics: () => [], getShortcutDiagnostics: () => [] },
			},
			getBuiltInCommandConflictDiagnostics: () => [],
			formatDiagnostics(diagnostics: readonly object[], sources: Map<unknown, unknown>) {
				return nativeMode.formatDiagnostics.call({}, mixed ? [...diagnostics, { type: "error", message: "genuine error" }] : diagnostics, sources);
			},
		}, { showDiagnosticsWhenQuiet: true });
		const [warning] = nativeDiagnostics.children;
		if (!lateResources) populateResources();
		startup({
			on: (name: string, handler: Start) => {
				if (name === "session_start") start = handler;
				if (name === "session_shutdown") shutdown = handler as unknown as () => void;
			},
			registerCommand: (name: string) => commands.push(name),
			getCommands: () => [{ name: "gentle:guide", source: "extension" }, { name: "fixture-skill", source: "skill" }],
			getAllTools: () => [],
		} as unknown as ExtensionAPI);
		t.after(() => { shutdown!(); header?.dispose?.(); });
		const ctx = {
			hasUI: true, mode: "tui", cwd: home,
			sessionManager: { getSessionId: () => "fullscreen-header-test" },
			getSystemPrompt: () => "",
			ui: {
				setHeader(factory: (tui: unknown, theme: unknown) => Header) {
					header?.dispose?.();
					header = factory(tui, theme);
					headers.clear();
					headers.addChild(header);
					installs++;
				},
			},
		};
		const width = 160;
		const nativeWarningRows = nativeDiagnostics.render(width);
		await start!({ reason: "startup" }, ctx);
		t.mock.timers.tick(50);
		assert.equal(installs, 1);
		if (!header!.render(width).length) await once(renders, "render", { signal: AbortSignal.timeout(2000) });
		const painted = () => document.render(width).map((line) => stripAnsi(line).trimEnd());
		const click = (lines: string[], label: string) => {
			const y = lines.findIndex((line) => line.includes(label));
			assert.notEqual(y, -1, label);
			const x = lines[y].search(/[▸▾]/u);
			assert.deepEqual(header!.handleMouse?.({ type: "click", button: "left", x, y, screenX: x, screenY: y, width,
				height: lines.findIndex((line) => line.includes("▾ Warnings")), shift: false, alt: false, ctrl: false }), { handled: true, render: true });
			return painted();
		};
		if (lateResources) {
			const empty = painted().join("\n");
			assert.match(empty, /▸ Session details/);
			assert.doesNotMatch(empty, /▸ Inventory|\[Context\]|Warnings/);
			populateResources();
		}
		const closed = painted();
		assert.match(closed.join("\n"), /Neko-pi/);
		assert.deepEqual(closed.filter((line) => /[▸▾]/u.test(line) && /details|Inventory|Updates:/.test(line)).map((line) => line.trim()),
			["▸ Session details", "▸ Inventory · 0 tools · 1 skill"]);
		assert.doesNotMatch(closed.join("\n"), /Startup details|fixture-skill|Gentle Shell ✿/);
		const nativeLabels = /\[(Context|Skills|Prompts|Extensions)\]/;
		const notice = /▾ Warnings\n\[Skill warnings\]\n  collision/;
		assert.match(closed.join("\n"), notice);
		const warningStart = closed.indexOf("[Skill warnings]");
		assert.deepEqual(document.render(width).slice(warningStart, warningStart + nativeWarningRows.length), nativeWarningRows,
			"the original styled rows and spacer are unchanged");
		assert.doesNotMatch(closed.join("\n"), nativeLabels);
		assert.equal(closed[closed.findIndex((line) => line.includes("▾ Warnings")) - 1].trim(), "Tip: run /gentle:guide for a guided tour of Gentle Shell");
		const clickWarning = (lines: string[], marker: string) => {
			const y = lines.findIndex((line) => line.includes(`${marker} Warnings`));
			assert.notEqual(y, -1, marker);
			const x = lines[y].indexOf(marker);
			assert.ok(document.handleMouse({ type: "click", button: "left", x, y, screenX: x, screenY: y, width, height: lines.length,
				shift: false, alt: false, ctrl: false })?.render);
			return painted();
		};
		const folded = clickWarning(closed, "▾");
		assert.match(folded.join("\n"), /▸ Warnings\nWarning: runtime notice/);
		assert.doesNotMatch(folded.join("\n"), /\[Skill warnings\]|collision/);
		mixed = true;
		warning.invalidate?.();
		assert.match(painted().join("\n"), /\[Skill warnings\]\n  collision\n  genuine error\n\nWarning: runtime notice/);
		assert.doesNotMatch(painted().join("\n"), /[▸▾] Warnings/);
		mixed = false;
		warning.invalidate?.();
		assert.deepEqual(clickWarning(painted(), "▸"), closed);
		const sessionOnly = click(closed, "▸ Session details");
		assert.ok(sessionOnly.some((line) => line.trim() === `path ${home}`));
		assert.match(sessionOnly.join("\n"), /▾ Session details[\s\S]*▸ Inventory/);
		assert.doesNotMatch(sessionOnly.join("\n"), nativeLabels);
		assert.match(sessionOnly.join("\n"), notice);
		const both = click(sessionOnly, "▸ Inventory");
		assert.match(both.join("\n"), /▾ Session details[\s\S]*▾ Inventory/);
		const foldedWithBothOpen = clickWarning(both, "▾");
		assert.match(foldedWithBothOpen.join("\n"), /▾ Session details[\s\S]*▾ Inventory[\s\S]*▸ Warnings/);
		assert.deepEqual(clickWarning(foldedWithBothOpen, "▸"), both);
		const inventoryOnly = click(both, "▾ Session details");
		assert.match(inventoryOnly.join("\n"), /▸ Session details[\s\S]*▾ Inventory/);
		assert.ok(!inventoryOnly.some((line) => line.trim() === `path ${home}`));
		for (const pair of listings) {
			const [label, entry] = pair.split("\n");
			for (const lines of [both, inventoryOnly]) {
				assert.equal(lines.filter((line) => line.trim() === label).length, 1, label);
				const index = lines.findIndex((line) => line.trim() === label);
				assert.ok(index > lines.findIndex((line) => line.includes("▾ Inventory")) && index < lines.indexOf("[Skill warnings]"));
				assert.equal(lines[index + 1].trim(), entry.trim());
			}
		}
		assert.match(inventoryOnly.join("\n"), notice);
		assert.doesNotMatch(inventoryOnly.join("\n"), /Context files|Skills \(\d+\)|Prompt templates|Commands \(\d+\)/);
		assert.deepEqual(click(inventoryOnly, "▾ Inventory"), closed);
		click(closed, "▸ Inventory"); // Preserve the existing resize and fallback checks with Inventory open.
		assert.equal(Object.hasOwn(listing, "render"), false);
		const updates = ["fixture-npm", "@fixture/package", "fixture-git"];
		const appendUpdateNotice = () => nativeMode.showPackageUpdateNotification.call({ chatContainer: chat, ui: tui }, updates);
		appendUpdateNotice();
		const stockUpdate = chat.render(width).slice(1);
		const updateText = chat.children.at(-2)!;
		const updateLabel = "Updates: 3 packages available";
		const openUpdates = painted();
		const updatesY = openUpdates.findIndex((line) => line.trim() === `▾ ${updateLabel}`);
		assert.notEqual(updatesY, -1, "Pi's first update notice is open by default");
		const summaryLeft = openUpdates.find((line) => line.includes("▸ Session details"))!.indexOf("▸");
		assert.equal(openUpdates[updatesY].indexOf("▾"), summaryLeft, "open Updates shares the Neko summary column");
		assert.deepEqual(document.render(width).slice(updatesY - 2).filter((_, index) => index !== 2), stockUpdate);
		const pressUpdate = (lines: string[], marker: string) => {
			const y = lines.findIndex((line) => line.trim() === `${marker} ${updateLabel}`);
			assert.notEqual(y, -1);
			const x = lines[y].indexOf(marker);
			const press = document.handleMouse({ type: "press", button: "left", x, y, screenX: x, screenY: y, width, height: lines.length,
				shift: false, alt: false, ctrl: false });
			assert.equal(press?.target.component, updateText, "the native renderer retains the notice component as its press target");
			return updateText.handleMouse?.({ type: "click", button: "left", x, y: 0, screenX: x, screenY: y,
				width: press!.target.width, height: press!.target.height, shift: false, alt: false, ctrl: false });
		};
		assert.deepEqual(pressUpdate(openUpdates, "▾"), { handled: true, render: true });
		const closedUpdates = painted();
		assert.match(closedUpdates.join("\n"), /▸ Updates: 3 packages available/);
		assert.equal(closedUpdates.find((line) => line.includes(`▸ ${updateLabel}`))!.indexOf("▸"), summaryLeft,
			"closed Updates shares the Neko summary column");
		assert.match(closedUpdates.join("\n"), /▾ Inventory[\s\S]*▾ Warnings[\s\S]*Warning: runtime notice/);
		assert.doesNotMatch(closedUpdates.join("\n"), /fixture-npm|fixture-git|pi update --extensions/);
		assert.deepEqual(pressUpdate(closedUpdates, "▸"), { handled: true, render: true });
		assert.deepEqual(painted(), openUpdates);
		assert.deepEqual(pressUpdate(openUpdates, "▾"), { handled: true, render: true });
		terminal.rows = 10;
		assert.deepEqual(header!.render(width), []);
		assert.equal(painted().filter((line) => line === "[Context]").length, 1, "inaccessible header leaves native listing alone");
		assert.match(painted().join("\n"), /Package Updates Available[\s\S]*pi update --extensions/);
		assert.doesNotMatch(painted().join("\n"), /[▸▾] Updates:/);
		assert.equal(Object.hasOwn(updateText, "handleMouse"), false);
		terminal.rows = 50;
		assert.equal(painted().filter((line) => line.trim() === "[Context]").length, 1, "resizing back routes once again");
		tui.mode = "regular";
		assert.equal(painted().filter((line) => line === "[Context]").length, 1, "switching renderer restores stock routing");
		assert.match(painted().join("\n"), /\[Skill warnings\]\n  collision/);
		assert.match(painted().join("\n"), /Package Updates Available[\s\S]*pi update --extensions/);
		assert.doesNotMatch(painted().join("\n"), /[▸▾] (?:Warnings|Updates:)/);
		assert.equal(Object.hasOwn(updateText, "handleMouse"), false);
		tui.mode = "fullscreen";
		const bottomBorder = chat.children.at(-1)!;
		chat.removeChild(bottomBorder);
		assert.match(painted().join("\n"), /Package Updates Available[\s\S]*pi update --extensions/);
		assert.doesNotMatch(painted().join("\n"), /[▸▾] Updates:/);
		chat.addChild(bottomBorder);
		const extra = new Text("new native notice", 0, 0);
		resources.addChild(extra);
		assert.equal(painted().filter((line) => line === "[Context]").length, 1, "a changed resource tree falls back to stock");
		resources.removeChild(extra);
		await start!({ reason: "reload" }, ctx);
		t.mock.timers.tick(50);
		assert.equal(installs, 2, "reload replaces the header once");
		if (!header!.render(width).length) await once(renders, "render", { signal: AbortSignal.timeout(2000) });
		assert.match(painted().join("\n"), /▸ Session details[\s\S]*▸ Inventory/, "reload resets both disclosures");
		assert.match(painted().join("\n"), notice, "reload leaves native warnings open");
		assert.match(painted().join("\n"), /Package Updates Available[\s\S]*pi update --extensions/);
		assert.doesNotMatch(painted().join("\n"), /\[Context\]|[▸▾] Updates:/);
		assert.equal(Object.hasOwn(updateText, "handleMouse"), false);
		process.argv.push("--verbose");
		await start!({ reason: "reload" }, ctx);
		t.mock.timers.tick(50);
		if (!header!.render(width).length) await once(renders, "render", { signal: AbortSignal.timeout(2000) });
		const verbose = painted();
		assert.match(verbose.join("\n"), /▸ Session details/);
		assert.match(verbose.join("\n"), /\[Skill warnings\]\n  collision/);
		assert.match(verbose.join("\n"), /Package Updates Available[\s\S]*pi update --extensions/);
		assert.doesNotMatch(verbose.join("\n"), /[▸▾] (?:Inventory|Warnings|Updates:)|Context files|Prompt templates/);
		assert.equal(verbose.filter((line) => line === "[Context]").length, 1, "verbose keeps the native listing");
		shutdown!();
		assert.equal(Object.hasOwn(document, "render"), false, "disposal leaves no document wrapper behind");
		assert.equal(Object.hasOwn(warning, "handleMouse"), false, "disposal leaves no warning mouse wrapper behind");
		assert.equal(painted().filter((line) => line === "[Context]").length, 1);
		assert.equal(intervals.mock.callCount(), 0, "fullscreen does not start the legacy animation");
		assert.deepEqual(commands, ["gentle:banner", "gentle:toggle-rose", "gentle:toggle-text-logo", "gentle:banner-color"]);
		if (savedLegacyBanner) assert.equal(readFileSync(bannerPath, "utf8"), legacyConfig);
		else assert.throws(() => readFileSync(bannerPath), { code: "ENOENT" });
	});
}

for (const variant of ["matching", "topbar", "right-rail", "shell-chrome", "before-handler", "new", "verbose", "regular", "short", "clipped-width", "clipped-height",
	"other-provider", "other-session", "other-effort", "replaced"] as const) {
	test(`startup confirmation requires the shipped owner's visible matching paint (${variant})`, async (t) => {
		const home = mkdtempSync(join(tmpdir(), "gp-banner-confirm-"));
		const previousHome = process.env.GENTLE_PI_CONFIG_HOME;
		const argv = process.argv;
		process.env.GENTLE_PI_CONFIG_HOME = home;
		process.argv = ["node", "pi", ...(variant === "verbose" ? ["--verbose"] : [])];
		t.after(() => {
			process.argv = argv;
			if (previousHome === undefined) delete process.env.GENTLE_PI_CONFIG_HOME;
			else process.env.GENTLE_PI_CONFIG_HOME = previousHome;
			rmSync(home, { recursive: true, force: true });
		});
		const profile = "fixture-startup-profile";
		const profiles = JSON.stringify({ kind: "gentle-pi.agent_model_profiles", version: 1, active: profile, profiles: { [profile]: {} } });
		const profileFile = join(home, "profiles.json");
		writeFileSync(profileFile, profiles);
		const terminal = {
			rows: variant === "short" ? 10 : 40, columns: variant === "clipped-width" ? 40 : 120,
			start() {}, stop() {}, write() {}, hideCursor() {}, showCursor() {}, setProgress() {}, kittyProtocolActive: false,
		} as unknown as Terminal;
		for (const key of ["rows", "columns"] as const) {
			const descriptor = Object.getOwnPropertyDescriptor(process.stdout, key);
			Object.defineProperty(process.stdout, key, { configurable: true, get: () => terminal[key] });
			t.after(() => descriptor ? Object.defineProperty(process.stdout, key, descriptor) : Reflect.deleteProperty(process.stdout, key));
		}
		t.mock.timers.enable({ apis: ["setTimeout"] });
		t.mock.method(globalThis, "setInterval", () => ({}));
		const sdk = import.meta.resolve("@earendil-works/pi-coding-agent");
		const { createChatViewport } = await import(new URL("./modes/interactive/chat-viewport.js", sdk).href);
		const { theme, initTheme } = await import(new URL("./modes/interactive/theme/theme.js", sdk).href);
		initTheme("dark");
		const document = new Container(), headers = new Container(), resources = new Container(), chat = new Container();
		for (const child of [headers, resources, chat]) document.addChild(child);
		class NativeSection extends Text { setExpanded() {} }
		if (variant !== "new") {
			resources.addChild(new NativeSection("[Skills]\n  a-skill", 0, 0));
			resources.addChild(new Spacer(1));
		}
		chat.addChild(new Text("Warning: native notice", 0, 0));
		if (variant === "clipped-height") chat.addChild(new Spacer(40));
		const viewport = createChatViewport({ document, editor: new Spacer(4), footer: new Spacer(1),
			pendingMessages: new Container(), status: new Container() });
		const tui = new TuiAltScreen(terminal);
		tui.addChild(document);
		const hasRail = variant === "right-rail" || variant === "shell-chrome";
		const hasTop = variant === "topbar" || variant === "shell-chrome";
		const conversation = hasRail ? new HStack([
			{ component: viewport.root, basis: 0, grow: 1 },
			{ component: new Text(Array(40).fill("Sidebar").join("\n"), 0, 0), basis: 20 },
		]) : viewport.root;
		tui.setLayoutRoot(hasTop ? new VStack([
			{ component: new Text("Top bar", 0, 0), basis: 1 },
			{ component: conversation, basis: 0, grow: 1 },
		]) : conversation);
		tui.start();
		t.after(() => tui.stop({ preserveScreen: true }));
		const renders = new EventEmitter();
		const render = tui.requestRender.bind(tui);
		tui.requestRender = () => { renders.emit("request"); render(); };
		const bus = createEventBus(), handlers = new Map<string, (...args: any[]) => unknown>();
		startup({ events: bus, on: (name: string, handler: (...args: any[]) => unknown) => handlers.set(name, handler),
			registerCommand() {}, getCommands: () => [], getAllTools: () => [], getThinkingLevel: () => "high",
		} as unknown as ExtensionAPI);
		t.after(() => { handlers.get("session_shutdown")?.(); });
		const sessionId = "confirm-header-test";
		const ctx = { cwd: home, hasUI: true, mode: "tui", sessionManager: { getSessionId: () => sessionId },
			model: { provider: "fixture", id: "nested/alternate" }, thinkingLevel: "high", ui: {
				setHeader(factory: (tui: unknown, theme: unknown) => Component) {
					headers.addChild(factory(variant === "regular" ? { mode: "regular", requestRender() {} } : tui, theme));
				},
			},
		};
		const results: boolean[] = [];
		let accepted = false;
		const offer = () => bus.emit("gentle-pi:startup-confirmation", {
			sessionId: variant === "other-session" ? "different-session" : sessionId, profile,
			provider: variant === "other-provider" ? "different-provider" : "fixture", modelId: "nested/alternate",
			effort: variant === "other-effort" ? "medium" : "high",
			accept: () => { accepted = true; return (painted: boolean) => results.push(painted); },
		});
		if (variant === "before-handler") offer();
		await handlers.get("session_start")?.({ reason: variant === "new" ? "new" : "startup" }, ctx);
		if (variant !== "before-handler") offer();
		t.mock.timers.tick(50);
		if (!["regular", "short"].includes(variant)) {
			await once(renders, "request", { signal: AbortSignal.timeout(2000) });
			if (variant === "replaced") headers.clear();
		}
		tui.renderNow();
		await Promise.resolve();
		const confirmed = ["matching", "topbar", "right-rail", "shell-chrome", "before-handler", "new"].includes(variant);
		const screen = tui.getScreenLines().map(stripAnsi).join("\n");
		const summary = /profile fixture-startup-profile\s+model alternate\s+effort high/;
		if (confirmed) {
			assert.match(screen, summary);
			assert.match(screen, /Warning: native notice/);
			assert.deepEqual(results, [true]);
		} else {
			assert.ok(!results.includes(true), "must leave the original announcement available");
			if (["regular", "clipped-width", "clipped-height", "other-provider", "other-effort"].includes(variant)) {
				assert.ok(accepted);
				assert.deepEqual(results, [false], "the first paint or renderer decision triggers native fallback once");
			}
			if (["clipped-width", "clipped-height", "short", "regular", "replaced"].includes(variant)) assert.doesNotMatch(screen, summary);
		}
		if (["regular", "verbose", "short", "other-session"].includes(variant)) assert.equal(accepted && !results.includes(false), false);
		tui.renderNow();
		await Promise.resolve();
		assert.equal(results.filter(Boolean).length, Number(confirmed), "a new paint does not consume the same offer twice");
		assert.equal(readFileSync(profileFile, "utf8"), profiles);
	});
}

// Drive the real header factory; background git/home reads never run.
for (const showRose of [false, true]) for (const showTextLogo of [false, true]) {
	test(`startup art respects rose=${showRose}, logo=${showTextLogo} and cyan palette`, async (t) => {
		t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
		t.mock.method(fs, "readFile", async () => JSON.stringify({ showRose, showTextLogo, color: "cyan" }));
		t.mock.method(fs, "readdir", async () => [
			{ name: "sdd-apply.md", isFile: () => true },
			{ name: "sdd-status.md", isFile: () => true },
			{ name: "gentle-ai-worker.md", isFile: () => true },
			{ name: "notes.txt", isFile: () => true },
		] as any);
		syncBuiltinESMExports();
		t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
		const argv = process.argv;
		process.argv = ["node"];
		t.after(() => { process.argv = argv; });
		for (const [key, value] of [["rows", 40], ["columns", 160]] as const) {
			const descriptor = Object.getOwnPropertyDescriptor(process.stdout, key);
			Object.defineProperty(process.stdout, key, { configurable: true, writable: true, value });
			t.after(() => descriptor ? Object.defineProperty(process.stdout, key, descriptor) : Reflect.deleteProperty(process.stdout, key));
		}
		let start: Function;
		let shutdown: Function;
		let header: { render(width: number): string[]; dispose(): void };
		const writes: string[] = [];
		const { default: coldStartup } = await import(new URL(`../extensions/startup-banner.ts?art-${showRose}-${showTextLogo}`, import.meta.url).href) as typeof import("../extensions/startup-banner.ts");
		coldStartup({ on: (name: string, fn: Function) => {
			if (name === "session_start") start = fn;
			if (name === "session_shutdown") shutdown = fn;
		}, registerCommand() {}, getCommands: () => [], getAllTools: () => [] } as unknown as ExtensionAPI);
		const write = t.mock.method(process.stdout, "write", (text: string) => { writes.push(String(text)); return true; });
		await start!({}, { hasUI: true, mode: "tui", cwd: "/fixture", ui: { setHeader: (factory: Function) => {
			header = factory({ mode: "regular", requestRender() {} }, { fg: (_role: string, text: string) => text });
		} } });
		t.mock.timers.tick(200);
		for (let i = 0; i < 5; i++) await Promise.resolve();
		try {
			for (const width of [40, 80, 160, 200]) {
				const lines = header!.render(width);
				assert.ok(lines.every((line) => visibleWidth(line) <= width));
				const text = stripAnsi(lines.join("\n"));
				assert.match(text, /GIT:/);
				assert.match(text, /PATH:/);
				assert.doesNotMatch(text, /phases\b/i, "historical SDD files never appear as active phases");
				assert.match(text, /AGENTS:\s+1 agents/, "only the installed background agent is counted");
				if (width >= 160) {
					assert.equal(/[\u2800-\u28ff]/.test(text), showRose);
					assert.equal(/[▒▄▀█]/.test(text), showTextLogo);
				} else if (width === 80 && showTextLogo) {
					assert.match(text, /✿ Gentle Shell ✿/, "narrow terminal shows graceful fallback branding");
				}
				assert.match(lines.join("\n"), /\x1b\[38;2;85;170;205m/, "startup labels use the saved cyan palette");
			}
			// Cancel pending context reads before advancing the resize clock.
			t.mock.timers.reset();
			t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() + 1000 });
			process.stdout.rows = 10;
			process.stdout.emit("resize");
			t.mock.timers.tick(150);
			assert.deepEqual(header!.render(80), []);
			process.stdout.rows = 25;
			process.stdout.columns = 80;
			process.stdout.emit("resize");
			t.mock.timers.tick(150);
			const minimal = stripAnsi(header!.render(80).join("\n"));
			assert.doesNotMatch(minimal, /[\u2800-\u28ff]/);
			assert.equal(/✿ Gentle Shell ✿/.test(minimal), showTextLogo);
			if (showTextLogo) {
				const wideMinimal = stripAnsi(header!.render(160).join("\n"));
				assert.equal(/[▒▄▀█]/.test(wideMinimal), true);
			}
			assert.deepEqual(writes, [], "Pi owns stdout during startup and resize");
		} finally {
			shutdown!();
			write.mock.restore();
		}
	});
}

test("startup banner counts MCP servers from the active Pi agent dir", async (t) => {
	const agentDir = join(tmpdir(), "gp-banner-agent-dir");
	const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = agentDir;
	t.after(() => {
		if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
	});
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
	// Only the active agent dir's mcp.json declares two servers; any other
	// mcp.json (for example ~/.pi/agent/mcp.json) declares five.
	t.mock.method(fs, "readFile", async (path: string) => {
		if (String(path) === join(agentDir, "mcp.json")) return JSON.stringify({ mcpServers: { one: {}, two: {} } });
		if (String(path).endsWith("mcp.json")) return JSON.stringify({ mcpServers: { a: {}, b: {}, c: {}, d: {}, e: {} } });
		return JSON.stringify({ showRose: false, showTextLogo: false, color: "pink" });
	});
	t.mock.method(fs, "readdir", async () => [] as any);
	syncBuiltinESMExports();
	t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
	const argv = process.argv;
	process.argv = ["node"];
	t.after(() => { process.argv = argv; });
	for (const [key, value] of [["rows", 40], ["columns", 160]] as const) {
		const descriptor = Object.getOwnPropertyDescriptor(process.stdout, key);
		Object.defineProperty(process.stdout, key, { configurable: true, writable: true, value });
		t.after(() => descriptor ? Object.defineProperty(process.stdout, key, descriptor) : Reflect.deleteProperty(process.stdout, key));
	}
	let start: Function;
	let shutdown: Function;
	let header: { render(width: number): string[]; dispose(): void };
	const { default: coldStartup } = await import(new URL("../extensions/startup-banner.ts?mcp-agent-dir", import.meta.url).href) as typeof import("../extensions/startup-banner.ts");
	coldStartup({ on: (name: string, fn: Function) => {
		if (name === "session_start") start = fn;
		if (name === "session_shutdown") shutdown = fn;
	}, registerCommand() {}, getCommands: () => [], getAllTools: () => [] } as unknown as ExtensionAPI);
	await start!({}, { hasUI: true, cwd: "/fixture", ui: { setHeader: (factory: Function) => {
		header = factory({ requestRender() {} }, { fg: (_role: string, text: string) => text });
	} } });
	t.mock.timers.tick(200);
	for (let i = 0; i < 5; i++) await Promise.resolve();
	try {
		assert.match(stripAnsi(header!.render(160).join("\n")), /MCP:\s+2 server\(s\)/);
	} finally {
		header!.dispose();
		shutdown!();
	}
});

test("startup banner counts packages, extensions and agents from the active Pi agent dir", async (t) => {
	const agentDir = join(tmpdir(), "gp-banner-active-agent-dir");
	const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = agentDir;
	t.after(() => {
		if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
	});
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
	// The active agent dir declares one package with two extensions and three
	// agents; any other agent dir (for example ~/.pi/agent) declares more.
	t.mock.method(fs, "readFile", async (path: string) => {
		const file = String(path);
		if (file === join(agentDir, "settings.json")) return JSON.stringify({ packages: ["npm:@acme/pi-kit@1.0.0"] });
		if (file.endsWith("settings.json")) return JSON.stringify({ packages: ["npm:a", "npm:b", "npm:c", "npm:d"] });
		if (file === join(agentDir, "npm", "node_modules", "@acme/pi-kit", "package.json")) {
			return JSON.stringify({ pi: { extensions: ["one.ts", "two.ts"] } });
		}
		if (file.endsWith("package.json")) return JSON.stringify({ pi: { extensions: ["x.ts", "y.ts", "z.ts", "w.ts", "v.ts"] } });
		if (file.endsWith("mcp.json")) return JSON.stringify({ mcpServers: {} });
		return JSON.stringify({ showRose: false, showTextLogo: false, color: "pink" });
	});
	const agentFile = (name: string) => ({ name, isFile: () => true });
	t.mock.method(fs, "readdir", async (path: string) => String(path) === join(agentDir, "agents")
		? [agentFile("one.md"), agentFile("two.md"), agentFile("three.md"), agentFile("sdd-apply.md")] as any
		: [agentFile("a.md"), agentFile("b.md"), agentFile("c.md"), agentFile("d.md"), agentFile("e.md"), agentFile("f.md"), agentFile("g.md")] as any);
	syncBuiltinESMExports();
	t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
	const argv = process.argv;
	process.argv = ["node"];
	t.after(() => { process.argv = argv; });
	for (const [key, value] of [["rows", 40], ["columns", 160]] as const) {
		const descriptor = Object.getOwnPropertyDescriptor(process.stdout, key);
		Object.defineProperty(process.stdout, key, { configurable: true, writable: true, value });
		t.after(() => descriptor ? Object.defineProperty(process.stdout, key, descriptor) : Reflect.deleteProperty(process.stdout, key));
	}
	let start: Function;
	let shutdown: Function;
	let header: { render(width: number): string[]; dispose(): void };
	const { default: coldStartup } = await import(new URL("../extensions/startup-banner.ts?active-agent-dir-counts", import.meta.url).href) as typeof import("../extensions/startup-banner.ts");
	coldStartup({ on: (name: string, fn: Function) => {
		if (name === "session_start") start = fn;
		if (name === "session_shutdown") shutdown = fn;
	}, registerCommand() {}, getCommands: () => [], getAllTools: () => [] } as unknown as ExtensionAPI);
	await start!({}, { hasUI: true, cwd: "/fixture", ui: { setHeader: (factory: Function) => {
		header = factory({ requestRender() {} }, { fg: (_role: string, text: string) => text });
	} } });
	t.mock.timers.tick(200);
	for (let i = 0; i < 10; i++) await Promise.resolve();
	try {
		const text = stripAnsi(header!.render(160).join("\n"));
		assert.match(text, /PLUGINS:\s+1 package\(s\)/);
		assert.match(text, /EXTENSIONS:\s+2 active/);
		assert.match(text, /AGENTS:\s+3 agents/);
	} finally {
		header!.dispose();
		shutdown!();
	}
});

test("launcher-injected extension directories do not suppress the startup banner", () => {
	// Gentle Shell launches `pi -e <package-root-dir>`; a directory path is not a subcommand.
	assert.equal(isPiCliSubcommandInvocation(["node", "pi", "-e", "/opt/gentle-pi"]), false);
	assert.equal(isPiCliSubcommandInvocation(["node", "pi", "--no-extensions", "-e", "/a", "-e", "/b/ext.mjs"]), false);
	assert.equal(isPiCliSubcommandInvocation(["node", "pi"]), false);
	assert.equal(isPiCliSubcommandInvocation(["node", "pi", "-e", "/opt/gentle-pi", "install"]), false);
	for (const sub of ["install", "remove", "uninstall", "update", "list", "config", "auth"]) {
		assert.equal(isPiCliSubcommandInvocation(["node", "pi", sub, "npm:x"]), true, sub);
	}
});

// gentle-shell#1690: a delegated rpc child has hasUI=true; only a piped stdout
// without rows/columns kept the banner off before the explicit child guard.
test("delegated children never paint the startup banner", async (t) => {
	const previousChild = process.env.GENTLE_PI_AGENTS_CHILD;
	process.env.GENTLE_PI_AGENTS_CHILD = "1";
	t.after(() => {
		if (previousChild === undefined) delete process.env.GENTLE_PI_AGENTS_CHILD;
		else process.env.GENTLE_PI_AGENTS_CHILD = previousChild;
	});
	const home = mkdtempSync(join(tmpdir(), "gp-banner-child-"));
	const previousHome = process.env.GENTLE_PI_CONFIG_HOME;
	process.env.GENTLE_PI_CONFIG_HOME = home;
	t.after(() => {
		if (previousHome === undefined) delete process.env.GENTLE_PI_CONFIG_HOME;
		else process.env.GENTLE_PI_CONFIG_HOME = previousHome;
		rmSync(home, { recursive: true, force: true });
	});
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
	t.mock.method(fs, "readFile", async () => JSON.stringify({ showRose: true, showTextLogo: true, color: "pink" }));
	syncBuiltinESMExports();
	t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
	const argv = process.argv;
	process.argv = ["node"];
	t.after(() => { process.argv = argv; });
	for (const [key, value] of [["rows", 40], ["columns", 160]] as const) {
		const descriptor = Object.getOwnPropertyDescriptor(process.stdout, key);
		Object.defineProperty(process.stdout, key, { configurable: true, writable: true, value });
		t.after(() => descriptor ? Object.defineProperty(process.stdout, key, descriptor) : Reflect.deleteProperty(process.stdout, key));
	}
	let start: Function;
	let shutdown: Function;
	startup({ on: (name: string, fn: Function) => {
		if (name === "session_start") start = fn;
		if (name === "session_shutdown") shutdown = fn;
	}, registerCommand() {}, getCommands: () => [], getAllTools: () => [] } as unknown as ExtensionAPI);
	t.after(() => shutdown?.());
	let headers = 0;
	// #3386: a child registers no hooks at all, so there is no session_start to call.
	await start?.({}, { hasUI: true, cwd: "/fixture", ui: { setHeader: () => { headers++; } } });
	t.mock.timers.tick(50);
	assert.equal(headers, 0);
});

// S9: the config home each of these reads resolves, per case. The OS home is
// a temporary folder in every case, so no case can reach the real one.
// "unset" and "empty" both name ~/.pi/gentle-ai: an empty GENTLE_PI_CONFIG_HOME
// counts as unset (#2201; it used to name the current folder). "bundled" stands in for this package running from
// a bundled install (testing overlay) whose prefix the launcher passed; the
// user's own GENTLE_PI_CONFIG_HOME is then not this install's.
type ConfigHomeCase = "unset" | "empty" | "bundled";
function configHomeCase(t: { after: (fn: () => void) => void }, kind: ConfigHomeCase): { env: NodeJS.ProcessEnv; dir: string; userConfig: string } {
	const base = realpathSync(mkdtempSync(join(tmpdir(), `config-home-${kind}-`)));
	const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, GENTLE_PI_CONFIG_HOME: process.env.GENTLE_PI_CONFIG_HOME, GENTLE_SHELL_PREFIX: process.env.GENTLE_SHELL_PREFIX, GENTLE_SHELL_CONFIG_HOME: process.env.GENTLE_SHELL_CONFIG_HOME };
	const cwd = process.cwd();
	process.env.HOME = join(base, "home");
	process.env.USERPROFILE = join(base, "home");
	delete process.env.GENTLE_PI_CONFIG_HOME;
	delete process.env.GENTLE_SHELL_PREFIX;
	delete process.env.GENTLE_SHELL_CONFIG_HOME;
	t.after(() => {
		process.chdir(cwd);
		setBundledInstallForTesting(undefined);
		for (const [name, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
		rmSync(base, { recursive: true, force: true });
	});
	const userConfig = join(base, "user-config");
	if (kind === "unset") return { env: {}, dir: join(base, "home", ".pi", "gentle-ai"), userConfig };
	if (kind === "empty") {
		mkdirSync(join(base, "cwd"));
		process.chdir(join(base, "cwd"));
		return { env: { GENTLE_PI_CONFIG_HOME: "" }, dir: join(base, "home", ".pi", "gentle-ai"), userConfig };
	}
	const prefix = join(base, "prefix");
	mkdirSync(prefix);
	setBundledInstallForTesting({ root: prefix });
	return { env: { GENTLE_SHELL_PREFIX: prefix, GENTLE_PI_CONFIG_HOME: userConfig }, dir: join(prefix, "config", "gentle-ai"), userConfig };
}

for (const kind of ["unset", "empty", "bundled"] as const) {
	test(`the banner reads its settings from the ${kind} config home`, async (t) => {
		const { env, dir, userConfig } = configHomeCase(t, kind);
		Object.assign(process.env, env);
		const write = (folder: string, color: string) => {
			mkdirSync(folder, { recursive: true });
			writeFileSync(join(folder, "banner.json"), JSON.stringify({ showRose: false, showTextLogo: true, color }));
		};
		write(userConfig, "yellow");
		write(dir, "cyan");
		assert.deepEqual(await readBannerConfig(), { showRose: false, showTextLogo: true, color: "cyan" });
	});
}

test("the banner ends with a /gentle:guide reminder on every start, only when the command exists", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "gp-banner-guide-"));
	writeFileSync(join(home, "animations.json"), '{"schema":"gentle-pi.animations/v1","policy":"potato"}');
	const previousHome = process.env.GENTLE_PI_CONFIG_HOME;
	process.env.GENTLE_PI_CONFIG_HOME = home;
	t.after(() => {
		if (previousHome === undefined) delete process.env.GENTLE_PI_CONFIG_HOME;
		else process.env.GENTLE_PI_CONFIG_HOME = previousHome;
		rmSync(home, { recursive: true, force: true });
	});
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
	t.mock.method(fs, "readFile", async () => JSON.stringify({ showRose: true, showTextLogo: true, color: "pink" }));
	syncBuiltinESMExports();
	t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
	const argv = process.argv;
	process.argv = ["node"];
	t.after(() => { process.argv = argv; });
	for (const [key, value] of [["rows", 40], ["columns", 160]] as const) {
		const descriptor = Object.getOwnPropertyDescriptor(process.stdout, key);
		Object.defineProperty(process.stdout, key, { configurable: true, writable: true, value });
		t.after(() => descriptor ? Object.defineProperty(process.stdout, key, descriptor) : Reflect.deleteProperty(process.stdout, key));
	}
	const render = async (commands: { name: string }[]) => {
		let start: Function;
		let header: { render(width: number): string[]; dispose(): void };
		startup({ on: (name: string, fn: Function) => { if (name === "session_start") start = fn; }, registerCommand() {}, getCommands: () => commands, getAllTools: () => [] } as unknown as ExtensionAPI);
		await start!({}, { hasUI: true, cwd: "/fixture", ui: { setHeader: (factory: Function) => {
			header = factory({ requestRender() {} }, { fg: (_role: string, text: string) => text });
		} } });
		t.mock.timers.tick(50);
		const lines = header!.render(160).map(stripAnsi);
		header!.dispose();
		return lines;
	};
	const withGuide = await render([{ name: "gentle:guide" }]);
	assert.equal(withGuide.filter((line) => line.trim() !== "").at(-1)?.trim(), "Tip: run /gentle:guide for a guided tour of Gentle Shell");
	assert.equal((await render([{ name: "gentle:guide" }])).filter((line) => line.includes("/gentle:guide")).length, 1, "shown again on the next start, once");
	assert.equal((await render([])).some((line) => line.includes("/gentle:guide")), false);
});

// Every rose pulse step repaints every rose cell, which drives the TUI diff to
// redraw the whole header region and teleport the hardware cursor; on fast
// terminals that churn reads as flicker/ghosting (ghostty#12685). The step must
// come from the resolved animation policy so the cadence table in
// docs/readme-reference.md stays authoritative: quality paints every 25ms and
// needs the coarser ~100ms wave, while performance already paints every 250ms.
test("the rose pulse step follows the resolved animation policy", async (t) => {
	assert.deepEqual(["quality", "performance", "potato"].map((policy) => rosePulseTicks(policy as never)), [4, 2, 2],
		"quality quantizes the wave; performance and potato keep the merge-base step");
	const home = mkdtempSync(join(tmpdir(), "gp-banner-pulse-"));
	const previousHome = process.env.GENTLE_PI_CONFIG_HOME;
	process.env.GENTLE_PI_CONFIG_HOME = home;
	t.after(() => {
		if (previousHome === undefined) delete process.env.GENTLE_PI_CONFIG_HOME;
		else process.env.GENTLE_PI_CONFIG_HOME = previousHome;
		rmSync(home, { recursive: true, force: true });
	});
	// Rose only: with the logo off, a rendered header varies with tick solely
	// through the rose pulse once the fade-in and flash phases have settled.
	t.mock.method(fs, "readFile", async () => JSON.stringify({ showRose: true, showTextLogo: false, color: "pink" }));
	syncBuiltinESMExports();
	t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
	const argv = process.argv;
	process.argv = ["node"];
	t.after(() => { process.argv = argv; });
	for (const [key, value] of [["rows", 40], ["columns", 200]] as const) {
		const descriptor = Object.getOwnPropertyDescriptor(process.stdout, key);
		Object.defineProperty(process.stdout, key, { configurable: true, writable: true, value });
		t.after(() => descriptor ? Object.defineProperty(process.stdout, key, descriptor) : Reflect.deleteProperty(process.stdout, key));
	}
	let boot: () => void;
	let pulse: () => void;
	let active = false;
	let delay = 0;
	let clock = 0;
	t.mock.method(Date, "now", () => clock);
	t.mock.method(globalThis, "setTimeout", (callback: () => void, ms: number) => {
		if (ms === 50) boot = callback; // Never run operational stats/home reads.
		return {};
	});
	t.mock.method(globalThis, "setInterval", (callback: () => void, ms: number) => {
		pulse = callback; delay = ms; active = true; return {};
	});
	t.mock.method(globalThis, "clearInterval", () => { active = false; });
	let start: (event: unknown, ctx: unknown) => Promise<void>;
	let shutdown: () => void;
	let header: { render(width: number): string[]; dispose(): void };
	// Stroke warmup is module-global; a dedicated instance keeps the settle count deterministic.
	const { default: isolatedStartup } = await import(new URL("../extensions/startup-banner.ts?pulse", import.meta.url).href) as typeof import("../extensions/startup-banner.ts");
	isolatedStartup({ on: (name: string, fn: typeof start) => {
		if (name === "session_start") start = fn;
		if (name === "session_shutdown") shutdown = fn as unknown as () => void;
	}, registerCommand() {}, getCommands: () => [], getAllTools: () => [] } as unknown as ExtensionAPI);
	const ctx = { hasUI: true, cwd: "/fixture", ui: { setHeader(factory: (tui: unknown, theme: unknown) => typeof header) {
		header = factory({ requestRender() {} }, { fg: (_role: string, text: string) => text });
	} } };
	const startBanner = async (policy: string) => {
		writeFileSync(join(home, "animations.json"), JSON.stringify({ schema: "gentle-pi.animations/v1", policy }));
		await start!({}, ctx); boot!();
		for (let i = 0; i < 15; i++) await new Promise<void>((resolve) => setImmediate(resolve));
		assert.equal(active, true, `${policy} starts its animation interval`);
	};
	const advance = () => { clock += delay; pulse!(); };
	try {
		await startBanner("quality");
		assert.equal(delay, 25);
		for (let i = 0; i < 32; i++) advance(); // Past the fade-in (10) and flash (22) phases.
		const frames = [header!.render(200).join("\n")];
		for (let i = 0; i < 4; i++) { advance(); frames.push(header!.render(200).join("\n")); }
		const settled = frames[0];
		assert.deepEqual(frames.slice(0, 4), [settled, settled, settled, settled],
			"quality holds one rose pulse step across its 4-tick (~100ms) quantum");
		assert.notEqual(frames[4], settled, "quality advances the pulse on the next quantum");
		header!.dispose();
		await startBanner("performance");
		assert.equal(delay, 250);
		for (let i = 0; i < 4; i++) advance();
		const performanceFrame = header!.render(200).join("\n");
		advance();
		assert.notEqual(header!.render(200).join("\n"), performanceFrame,
			"performance keeps painting a new pulse step on every 250ms paint");
	} finally { header!.dispose(); shutdown!(); }
});

// docs/readme-reference.md: banner changes apply on the next session or
// /reload. session_start disposes the previous header before its guards, so a
// /reload that returned early would leave the editor without a header at all.
test("/reload repaints the complete static banner instead of replaying the intro", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "gp-banner-reload-"));
	const previousHome = process.env.GENTLE_PI_CONFIG_HOME;
	process.env.GENTLE_PI_CONFIG_HOME = home;
	t.after(() => {
		if (previousHome === undefined) delete process.env.GENTLE_PI_CONFIG_HOME;
		else process.env.GENTLE_PI_CONFIG_HOME = previousHome;
		rmSync(home, { recursive: true, force: true });
	});
	t.mock.method(fs, "readFile", async () => JSON.stringify({ showRose: true, showTextLogo: true, color: "pink" }));
	syncBuiltinESMExports();
	t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
	const argv = process.argv;
	process.argv = ["node"];
	t.after(() => { process.argv = argv; });
	for (const [key, value] of [["rows", 40], ["columns", 200]] as const) {
		const descriptor = Object.getOwnPropertyDescriptor(process.stdout, key);
		Object.defineProperty(process.stdout, key, { configurable: true, writable: true, value });
		t.after(() => descriptor ? Object.defineProperty(process.stdout, key, descriptor) : Reflect.deleteProperty(process.stdout, key));
	}
	const save = (policy: string) => writeFileSync(join(home, "animations.json"), JSON.stringify({ schema: "gentle-pi.animations/v1", policy }));
	let boot: () => void;
	let active = false;
	let clock = 0;
	t.mock.method(Date, "now", () => clock);
	t.mock.method(globalThis, "setTimeout", (callback: () => void, ms: number) => {
		if (ms === 50) boot = callback; // Never run operational stats/home reads.
		return {};
	});
	t.mock.method(globalThis, "setInterval", () => { active = true; return {}; });
	t.mock.method(globalThis, "clearInterval", () => { active = false; });
	let start: (event: unknown, ctx: unknown) => Promise<void>;
	let header: { render(width: number): string[]; dispose(): void };
	let headers = 0;
	const { default: isolatedStartup } = await import(new URL("../extensions/startup-banner.ts?reload", import.meta.url).href) as typeof import("../extensions/startup-banner.ts");
	isolatedStartup({ on: (name: string, fn: typeof start) => {
		if (name === "session_start") start = fn;
	}, registerCommand() {}, getCommands: () => [], getAllTools: () => [] } as unknown as ExtensionAPI);
	const ctx = { hasUI: true, cwd: "/fixture", ui: { setHeader(factory: (tui: unknown, theme: unknown) => typeof header) {
		headers++;
		header = factory({ requestRender() {} }, { fg: (_role: string, text: string) => text });
	} } };
	try {
		// Potato renders the completed static artwork immediately: its glyphs are
		// the reference for "complete", independent of the pulse phase.
		save("potato");
		await start!({}, ctx); boot!();
		assert.equal(headers, 1);
		assert.equal(active, false, "potato starts no animation interval");
		const staticGlyphs = stripAnsi(header!.render(200).join("\n"));
		header!.dispose();
		save("quality");
		await start!({ reason: "reload" }, ctx);
		boot!();
		assert.equal(headers, 2, "/reload installs a header instead of leaving the editor without one");
		assert.equal(active, false, "/reload starts no intro animation interval");
		const reloaded = header!.render(200).join("\n");
		assert.equal(stripAnsi(reloaded), staticGlyphs,
			"/reload repaints the complete artwork instead of replaying the letter-writing intro");
		assert.match(reloaded, /\x1b\[38;2;255;140;210m/, "/reload paints the settled logo palette");
		assert.match(reloaded, /\x1b\[38;2;95;30;60m▒/, "/reload paints the settled rose shadow");
	} finally { header!.dispose(); }
});
