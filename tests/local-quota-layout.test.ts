import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import type { LocalCodexTransport } from "../dev/local-codex-quota-client.ts";
import { readLocalCodexQuota } from "../dev/local-codex-quota-client.ts";
import { readLocalAntigravityQuota } from "../dev/local-antigravity-quota-client.ts";
import { bindSessionProfile, clearSessionProfileBinding } from "../lib/session-profile-binding.ts";
import { configuredCredentialFilter } from "../dev/local-quota-models.ts";
import { parseLocalAntigravityDisplay } from "../lib/local-antigravity-quota-display.ts";
import { parseLocalCodexDisplay } from "../lib/local-codex-quota-display.ts";
import { buildProfileCards } from "../lib/profile-cards.ts";
import { isolateProcessConfigHome } from "./isolated-config-home.ts";

isolateProcessConfigHome();

const now = Date.parse("2030-01-01T00:00:00Z");
const minute = 60_000;
const reply = (data: unknown, statusCode = 200) => Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), { statusCode });
const ag = (auth_index: string, email: string) => ({ provider: "antigravity", type: "antigravity", account_type: "oauth", disabled: false, auth_index, name: `antigravity-${email}.json`, email, project_id: "fixture-project" });
const codex = (auth_index: string, email: string) => ({ provider: "codex", type: "codex", account_type: "oauth", disabled: false, auth_index, name: `codex-${email}.json`, email });
const plain = (rows: string[]) => rows.map(row => row.replace(/\x1b\[[0-9;]*m/g, "").trimEnd());

// S2: each account is identified by the part of its email before the @, validated by the display seam.
test("display seams accept a validated account name and reject unsafe ones", () => {
	const week = { usedPercent: 88, resetAt: now + minute };
	assert.deepEqual(parseLocalAntigravityDisplay({ fetchedAt: now, partial: false, accounts: [{ name: "pelusa", gemini: { week }, claudeGpt: { fiveHour: { usedPercent: 13, resetAt: null } } }] })?.limits, [
		{ name: "pelusa", limitReached: false, windows: [
			{ label: "Gemini week", windowSeconds: 604_800, usedPercent: 88, resetAt: now + minute },
			{ label: "Claude/GPT 5h", windowSeconds: 18_000, usedPercent: 13, resetAt: null },
		] },
	]);
	assert.deepEqual(parseLocalAntigravityDisplay({ fetchedAt: now, partial: false, accounts: [{ gemini: { week } }, { gemini: { week } }] })?.limits.map(limit => limit.name), ["#1", "#2"]);
	assert.deepEqual(parseLocalCodexDisplay({ fetchedAt: now, partial: false, accounts: [{ name: "team.01", week }] })?.limits, [
		{ name: "team.01", limitReached: false, windows: [{ label: "week", windowSeconds: 604_800, usedPercent: 88, resetAt: now + minute }] },
	]);
	for (const name of ["a b", "x".repeat(33), 7, "", "\x1b[31m"]) {
		assert.equal(parseLocalAntigravityDisplay({ fetchedAt: now, partial: false, accounts: [{ name, gemini: { week } }] }), undefined, String(name));
		assert.equal(parseLocalCodexDisplay({ fetchedAt: now, partial: false, accounts: [{ name, week }] }), undefined, String(name));
	}
});

test("readers name each account from its email and read only what the filter selects", async () => {
	const summary = { status_code: 200, body: JSON.stringify({ groups: [
		{ displayName: "Gemini Models", buckets: [{ window: "5h", remainingFraction: 0.5 }] },
		{ displayName: "Claude and GPT models", buckets: [{ window: "5h", remainingFraction: 0.25 }] },
	] }) };
	const read: string[] = [];
	const transport: LocalCodexTransport = async (_url, _options, body) => {
		const relay = JSON.parse(body!);
		read.push(relay.auth_index);
		return reply(relay.method === "GET" ? { status_code: 200, body: JSON.stringify({ rate_limit: { primary_window: { limit_window_seconds: 18_000, used_percent: 10 } } }) } : summary);
	};
	const files = [ag("ag-a", "pelusa@example.test"), ag("ag-b", "hidden@example.test"), codex("cx-a", "team.01@example.test"), codex("cx-b", "other@example.test")];
	const filter = new Map([["ag-a", { groups: new Set(["gemini"]) }], ["cx-a", {}]]);
	const antigravity = await readLocalAntigravityQuota(files, "fixture-key", transport, () => now, filter);
	const codexResult = await readLocalCodexQuota(files, "fixture-key", transport, () => now, filter);
	assert.deepEqual(read, ["ag-a", "cx-a"], "credentials outside the filter are never queried");
	assert.deepEqual(antigravity, { status: "success", reading: { fetchedAt: now, partial: false, accounts: [{ name: "pelusa", gemini: { fiveHour: { usedPercent: 50, resetAt: null } } }] } }, "unconfigured groups are dropped without marking the reading partial");
	assert.deepEqual(codexResult, { status: "success", reading: { fetchedAt: now, partial: false, accounts: [{ name: "team.01", fiveHour: { usedPercent: 10, resetAt: null } }] } });
	const unnamed = await readLocalAntigravityQuota([{ ...ag("ag-c", "has space@example.test") }], "fixture-key", transport, () => now);
	assert.deepEqual(unnamed.status === "success" && unnamed.reading.accounts, [{ gemini: { fiveHour: { usedPercent: 50, resetAt: null } }, claudeGpt: { fiveHour: { usedPercent: 75, resetAt: null } } }], "an unusable name is left out, never displayed");
});

// Accounts are shown by their single EasyCLIProxyAPI model prefix; otherwise by the email part.
test("the filter carries each account's single model prefix and readers show it instead of the email part", async () => {
	const requests: string[] = [];
	const models: Record<string, string[]> = {
		"antigravity-pelusapeiro@example.test.json": ["gemini-4-hydrogen", "pelusa/gemini-4-hydrogen", "pelusa/gemini-4-helium"],
		"codex-gastonpeiro45@example.test.json": ["gpt-6.2-sol", "gpt-team-01/gpt-6.2-sol"],
		"codex-two@example.test.json": ["a/gpt-6.2-sol", "b/gpt-6.2-sol"],
		"codex-bare@example.test.json": ["gpt-6.2-sol"],
		"codex-bad@example.test.json": ["has space/gpt-6.2-sol"],
	};
	const transport: LocalCodexTransport = async (url, options, body) => {
		if (url.pathname.endsWith("/models")) {
			requests.push(url.searchParams.get("name")!);
			return reply({ models: models[url.searchParams.get("name")!].map(id => ({ id })) });
		}
		assert.equal(options.method, "POST");
		const relay = JSON.parse(body!);
		return reply(relay.url.includes("usage") ? { status_code: 200, body: JSON.stringify({ rate_limit: { primary_window: { limit_window_seconds: 18_000, used_percent: 10 } } }) }
			: { status_code: 200, body: JSON.stringify({ groups: [{ displayName: "Gemini Models", buckets: [{ window: "5h", remainingFraction: 0.5 }] }] }) });
	};
	const files = [
		ag("ag-a", "pelusapeiro@example.test"), codex("cx-a", "gastonpeiro45@example.test"), codex("cx-two", "two@example.test"),
		codex("cx-bare", "bare@example.test"), codex("cx-bad", "bad@example.test"),
	];
	const piModels = ["pelusa/gemini-4-hydrogen", "gpt-team-01/gpt-6.2-sol", "a/gpt-6.2-sol", "gpt-6.2-sol", "has space/gpt-6.2-sol"];
	const { filter } = await configuredCredentialFilter(files, "fixture-key", transport, piModels);
	assert.equal(requests.length, 5, "one models lookup per credential, none extra");
	assert.ok(!filter.has("cx-bare"), "an account with only unprefixed ids stays unverified");
	assert.deepEqual([...filter].map(([index, entry]) => [index, entry.name]), [["ag-a", "pelusa"], ["cx-a", "gpt-team-01"], ["cx-two", undefined], ["cx-bad", undefined]]);
	const antigravity = await readLocalAntigravityQuota(files, "fixture-key", transport, () => now, filter);
	const codexResult = await readLocalCodexQuota(files, "fixture-key", transport, () => now, filter);
	assert.deepEqual(antigravity.status === "success" && antigravity.reading.accounts.map(account => account.name), ["pelusa"]);
	assert.deepEqual(codexResult.status === "success" && codexResult.reading.accounts.map(account => account.name), ["gpt-team-01", "two", "bad"], "two prefixes and an unusable prefix fall back to the email part");
	for (const name of ["gpt-team-01", "gpt-cilon", "dev02", "cinlostore"]) assert.ok(parseLocalCodexDisplay({ fetchedAt: now, partial: false, accounts: [{ name, week: { usedPercent: 1, resetAt: null } }] }), name);
});

// S1: only quota groups and accounts with a model in Pi's local provider are shown.
test("the model filter keeps credentials whose model prefix Pi uses, with only the used groups", async () => {
	const requests: string[] = [];
	const models: Record<string, string[] | null> = {
		"antigravity-pelusa@example.test.json": ["pelusa/gemini-4-hydrogen", "pelusa/claude-x", "pelusa/gpt-oss"],
		"antigravity-unused@example.test.json": ["unused/gemini-4-hydrogen"],
		"antigravity-bare@example.test.json": ["gemini-4-hydrogen"],
		"antigravity-broken@example.test.json": null,
		"codex-team.01@example.test.json": ["gpt-team-01/gpt-6.2-sol"],
		"codex-other@example.test.json": ["other/gpt-6.2-sol"],
	};
	const transport: LocalCodexTransport = async (url, options) => {
		assert.equal(options.method, "GET");
		requests.push(url.pathname + url.search);
		const ids = models[url.searchParams.get("name")!];
		return ids ? reply({ models: ids.map(id => ({ id, owned_by: "fixture", type: "fixture" })) }) : reply({}, 500);
	};
	const files = [
		ag("ag-a", "pelusa@example.test"), ag("ag-b", "unused@example.test"), ag("ag-c", "bare@example.test"), ag("ag-d", "broken@example.test"),
		codex("cx-a", "team.01@example.test"), codex("cx-b", "other@example.test"), { ...ag("ag-off", "off@example.test"), disabled: true },
	];
	const piModels = ["pelusa/gemini-4-hydrogen-high", "pelusa/gemini-4-hydrogen-low", "gpt-team-01/gpt-6.2-sol", "nan-cloud-model"];
	const filter = await configuredCredentialFilter(files, "fixture-key", transport, piModels);
	assert.deepEqual(requests.sort(), Object.keys(models).map(name => `/v8/management/credentials/models?name=${encodeURIComponent(name)}`).sort(), "disabled credentials are not looked up");
	assert.deepEqual([...filter.filter].map(([index, entry]) => [index, entry.groups && [...entry.groups]]), [
		["ag-a", ["gemini"]],
		["cx-a", undefined],
	], "a failed lookup does not expose an unverified account");
	assert.equal(filter.partial, true);
	requests.length = 0;
	assert.deepEqual(await configuredCredentialFilter(files, "fixture-key", transport, []), { filter: new Map(), partial: false });
	assert.deepEqual(requests, []);
});

// S3, S4, S5: account headings, remaining share, colors and right-aligned reset times.
test("local quota rows group windows under accounts, show what is left and anchor resets to the right edge", () => {
	// Zero-width SGR per role, so the layout under test is the real one.
	const sgr: Record<string, number> = { accent: 32, warning: 33, error: 31, text: 37, muted: 90, border: 30 };
	const roles = { fg: (role: string, text: string) => `\x1b[${sgr[role] ?? 39}m${text}\x1b[39m` };
	const localAntigravityQuota = parseLocalAntigravityDisplay({ fetchedAt: now, partial: true, accounts: [
		{ name: "pelusa", gemini: { fiveHour: { usedPercent: 2, resetAt: now + 286 * minute }, week: { usedPercent: 88, resetAt: now + 40 * 60 * minute } } },
		{ name: "torvy", gemini: { fiveHour: { usedPercent: 100, resetAt: now + minute } } },
	] })!;
	const localCodexQuota = parseLocalCodexDisplay({ fetchedAt: now, partial: false, accounts: [{ name: "team.01", fiveHour: { usedPercent: 81, resetAt: null } }] })!;
	const rows = buildProfileCards({ routing: [], now, localCodexQuota, localAntigravityQuota }, { fg: (_role, text) => text }, 44).rows;
	const text = plain(rows);
	const start = text.findIndex(row => row.includes("Codex · just now"));
	// Window labels sit right next to the bar, which takes the rest of the row;
	// a Gemini-only account drops the redundant "Gemini" under the Antigravity header;
	// a thin rule separates one provider from the next.
	assert.deepEqual(text.slice(start, start + 10), [
		`  Codex · just now${" ".repeat(20)}% left`,
		"  team.01",
		`    5h ${"▰".repeat(6)}${"▱".repeat(26)}  19%`,
		`  ${"─".repeat(42)}`,
		"  Antigravity · partial · just now    % left",
		"  pelusa",
		`    5h   ${"▰".repeat(23)}  98% 4h 46m`,
		`    week ${"▰".repeat(3)}${"▱".repeat(20)}  12% 1d 16h`,
		"  torvy",
		`    5h   ${"▱".repeat(23)}   0%     1m`,
	]);
	assert.ok(text.slice(start, start + 10).every(row => row.length <= 44), "no local row overflows the card");
	const painted = buildProfileCards({ routing: [], now, localCodexQuota, localAntigravityQuota }, roles, 44).rows.join("\n");
	assert.match(painted, /\x1b\[32mCodex\x1b\[39m\x1b\[90m · just now/, "the provider name is painted in the accent tone");
	assert.match(painted, /\x1b\[32mAntigravity\x1b\[39m\x1b\[90m · partial · just now/, "every provider header is accented");
	assert.match(painted, /\x1b\[(?:39|30)m─{42}/, "the separator uses a border tone, not text");
	assert.equal((painted.match(/─{42}/g) ?? []).length, 1, "no rule above the first provider");
	assert.match(painted, /\x1b\[32m▰{23}\x1b\[39m[^\n]*\x1b\[37m  98%/, "plenty left paints in the normal tone");
	assert.match(painted, /\x1b\[33m▰{3}\x1b\[39m[^\n]*\x1b\[33m  12%/, "20% or less left warns");
	assert.match(painted, /\x1b\[31m   0%/, "5% or less left is an error even when the bar is empty");
});

test("refresh uses the live orchestrator and active profile routes, not the local catalog", async t => {
	const { default: install } = await import("../dev/local-provider-quotas.ts");
	type Command = { handler: (args: string, ctx: unknown) => Promise<void> };
	const commands = new Map<string, Command>();
	const events: Array<[string, unknown]> = [];
	const asked: string[] = [];
	const transport: LocalCodexTransport = async (url, options, body) => {
		if (url.pathname === "/v8/management/credentials") return reply({ files: [ag("ag-a", "pelusa@example.test"), ag("ag-b", "unused@example.test")] });
		if (url.pathname.endsWith("/models")) {
			const name = url.searchParams.get("name")!;
			return reply({ models: [{ id: name.includes("pelusa") ? "pelusa/gemini-4-hydrogen" : "unused/gemini-4-hydrogen" }] });
		}
		asked.push(JSON.parse(body!).auth_index);
		assert.equal(options.method, "POST");
		return reply({ status_code: 200, body: JSON.stringify({ groups: [
			{ displayName: "Gemini Models", buckets: [{ window: "weekly", remainingFraction: 0.75 }] },
			{ displayName: "Claude and GPT models", buckets: [{ window: "weekly", remainingFraction: 1 }] },
		] }) });
	};
	install({ on() {}, registerCommand: (name: string, command: Command) => commands.set(name, command), events: { emit: (event: string, payload: unknown) => events.push([event, payload]) } } as never, { readKey: () => "fixture-key", transport, now: () => now });
	const notices: string[] = [];
	const local = "http://127.0.0.1:8317/v1";
	const models = [
		{ provider: "ecpa", id: "pelusa/gemini-4-hydrogen-high", baseUrl: local },
		{ provider: "ecpa", id: "unused/gemini-4-hydrogen-high", baseUrl: local },
		{ provider: "other", id: "unused/gemini-4-hydrogen-high", baseUrl: "https://cloud.example.test/v1" },
	];
	const sessionId = "local-quota-active-profile";
	bindSessionProfile(sessionId, "team", {
		researcher: { model: "ecpa/pelusa/gemini-4-hydrogen-high" },
		duplicate: { model: "ecpa/pelusa/gemini-4-hydrogen-high" },
		remote: { model: "other/unused/gemini-4-hydrogen-high" },
		thinkingOnly: { thinking: "high" },
		orchestrator: { model: "ecpa/unused/gemini-4-hydrogen-high" },
	});
	t.after(() => clearSessionProfileBinding(sessionId));
	const ctx = { cwd: process.cwd(), sessionManager: { getSessionId: () => sessionId }, model: models[2], hasUI: true, ui: { notify: (message: string) => notices.push(message) }, modelRegistry: { getAll: () => models } };
	await commands.get("local-quotas-refresh")!.handler("", ctx);
	assert.deepEqual(asked, ["ag-a"], "neither an unused local alias nor the profile's saved orchestrator counts");
	assert.deepEqual(events, [["gentle-pi:local-provider-quotas/v1", {
		scope: JSON.stringify([sessionId, "pelusa/gemini-4-hydrogen-high"]), codex: null,
		antigravity: { fetchedAt: now, partial: false, accounts: [{ name: "pelusa", gemini: { week: { usedPercent: 25, resetAt: null } } }] },
	}]]);
	assert.deepEqual(notices, ["Refreshed real local quotas in PROFILE → QUOTAS: Antigravity 1 account."]);
	const expected = events[0];
	for (const ref of ["pelusa/gemini-4-hydrogen-high", "ECPA/PELUSA/GEMINI-4-HYDROGEN-HIGH"]) {
		bindSessionProfile(sessionId, "team", { researcher: { model: ref } });
		events.length = notices.length = asked.length = 0;
		await commands.get("local-quotas-refresh")!.handler("", ctx);
		assert.deepEqual({ asked, events, notices }, {
			asked: ["ag-a"], events: [expected], notices: ["Refreshed real local quotas in PROFILE → QUOTAS: Antigravity 1 account."],
		}, ref);
	}
	bindSessionProfile(sessionId, "team", { researcher: { model: "unused/gemini-4-hydrogen-high" } });
	events.length = notices.length = asked.length = 0;
	await commands.get("local-quotas-refresh")!.handler("", ctx);
	assert.deepEqual({ asked, events, notices }, {
		asked: [], events: [], notices: ["No local EasyCLIProxyAPI models are used by this session's orchestrator or profile routes."],
	}, "a raw alias on both a remote and a local provider is ambiguous");
});
