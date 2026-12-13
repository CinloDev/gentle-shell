import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { parseUsageSource, USAGE_SOURCE_EVENT } from "../lib/shell-usage.ts";
import { bindSessionProfile, clearSessionProfileBinding } from "../lib/session-profile-binding.ts";
import type { LocalCodexTransport } from "../dev/local-codex-quota-client.ts";
import { isolateProcessConfigHome } from "./isolated-config-home.ts";

isolateProcessConfigHome();

type Command = Parameters<ExtensionAPI["registerCommand"]>[1];
const now = Date.parse("2030-01-01T00:00:00Z");


const localBase = "http://127.0.0.1:8317/v1";
function localContext(notices: string[][], id = "fixture/model") {
	return {
		cwd: process.cwd(), sessionManager: { getSessionId: () => "local-quotas-fixture" },
		model: { provider: "ecpa", id, baseUrl: localBase },
		hasUI: true, ui: { notify: (...args: string[]) => notices.push(args) },
	};
}

async function installPreview(overrides?: { readKey?: () => string | undefined; transport?: LocalCodexTransport }) {
	const { default: install } = await import("../dev/local-provider-quotas.ts");
	const hooks: Array<[string, () => void]> = [];
	const commands = new Map<string, Command>();
	const events: Array<[string, unknown]> = [];
	install({
		on: (event: string, handler: () => void) => hooks.push([event, handler]),
		registerCommand: (name: string, command: Command) => commands.set(name, command),
		events: { emit: (event: string, payload: unknown) => events.push([event, payload]) },
	} as unknown as ExtensionAPI, { ...overrides, now: () => now });
	assert.deepEqual(events, [], "loading the extension alone does not publish anything");
	const start = hooks.find(([name]) => name === "session_start");
	assert.ok(start);
	start[1]();
	assert.equal(events.length, 1, "only the existing OpenCode Go adapter registers on startup");
	assert.equal(events[0][0], USAGE_SOURCE_EVENT);
	const go = parseUsageSource(events[0][1]);
	assert.equal(go?.provider, "opencode-go");
	return { commands, events, go: go!, hooks };
}

test("the sample-data preview command is not registered; only refresh is", async () => {
	const { commands, events } = await installPreview();
	assert.deepEqual([...commands.keys()], ["local-quotas-refresh"]);
	assert.equal(events.length, 1, "only the OpenCode Go usage source was published");
});

test("refresh is explicit, uses only the launch key, and does not accept command arguments", async () => {
	let keyReads = 0;
	let key: string | undefined;
	const requests: Array<[string, unknown]> = [];
	const { commands, events } = await installPreview({ readKey: () => { keyReads++; return key; }, transport: async (url, options) => {
		requests.push([url.pathname, options.headers]);
		const data = url.pathname.endsWith("/models") ? { models: [{ id: "fixture/model" }] } : options.method === "GET"
			? { files: [{ name: "fixture-index", provider: "codex", auth_index: "fixture-index", account_type: "oauth", disabled: false }] }
			: { status_code: 200, body: JSON.stringify({ rate_limit: { primary_window: { limit_window_seconds: 18_000, used_percent: 67 } } }) };
		return Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), { statusCode: 200 });
	} });
	const command = commands.get("local-quotas-refresh");
	assert.ok(command);
	assert.match(command.description ?? "", /Codex.*PROFILE/);
	assert.equal(keyReads, 0);
	assert.deepEqual(requests, []);
	const notices: string[][] = [];
	const ctx = localContext(notices) as unknown as Parameters<Command["handler"]>[1];
	await command.handler("https://example.invalid fixture-argument", ctx);
	assert.deepEqual(notices, [["Usage: /local-quotas-refresh (no arguments).", "warning"]]);
	assert.equal(keyReads, 0);
	await command.handler("", ctx);
	assert.deepEqual(notices[1], ["Local quota refresh failed: no management key. Set CLIPROXYAPI_MANAGEMENT_KEY or configure a management key in EasyCLIProxyAPI.", "warning"]);
	assert.deepEqual(requests, []);
	assert.deepEqual(events.slice(1), []);
	key = "fixture-key";
	await command.handler("", ctx);
	assert.equal(keyReads, 2);
	assert.deepEqual(requests, [
		["/v8/management/credentials", { authorization: "Bearer fixture-key", accept: "application/json" }],
		["/v8/management/credentials/models", { authorization: "Bearer fixture-key", accept: "application/json" }],
		["/v8/management/requests/api-call", { authorization: "Bearer fixture-key", accept: "application/json", "content-type": "application/json" }],
	]);
	assert.deepEqual(events.slice(1), [["gentle-pi:local-provider-quotas/v1", { scope: JSON.stringify(["local-quotas-fixture", "fixture/model"]), codex: { fetchedAt: now, partial: false, accounts: [{ name: "fixture", fiveHour: { usedPercent: 67, resetAt: null } }] }, antigravity: null }]]);
	assert.deepEqual(notices[2], ["Refreshed real local quotas in PROFILE → QUOTAS: Codex 1 account.", "info"]);
});

test("one refresh lists credentials once and publishes one Codex and Antigravity snapshot", async () => {
	const requests: string[] = [];
	const { commands, events } = await installPreview({ readKey: () => "fixture-key", transport: async (url, options, body) => {
		requests.push(options.method === "GET" ? url.searchParams.get("name") ?? "list" : JSON.parse(body!).auth_index);
		const relay = body && JSON.parse(body);
		const data = url.pathname.endsWith("/models") ? { models: [{ id: url.searchParams.get("name") === "fixture-codex" ? "fixture/model" : "fixture/gemini" }] } : options.method === "GET"
			? { files: [
				{ name: "fixture-codex", provider: "codex", auth_index: "fixture-codex", account_type: "oauth", disabled: false },
				...["fixture-ag-1", "fixture-ag-2"].map(auth_index => ({ name: auth_index, provider: "antigravity", type: "antigravity", account_type: "oauth", disabled: false, auth_index, project_id: "fixture-project" })),
			] }
			: relay.auth_index === "fixture-codex"
				? { status_code: 200, body: JSON.stringify({ rate_limit: { secondary_window: { limit_window_seconds: 604_800, used_percent: 12 } } }) }
				: relay.auth_index === "fixture-ag-2"
					? { status_code: 403, body: "{}" }
					: { status_code: 200, body: JSON.stringify({ groups: [{ displayName: "Gemini Models", buckets: [{ window: "weekly", remainingFraction: 0.4 }] }] }) };
		return Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), { statusCode: 200 });
	} });
	const notices: string[][] = [];
	const context = localContext(notices);
	const ctx = { ...context, modelRegistry: { getAll: () => [{ provider: "ecpa", id: "fixture/gemini", baseUrl: localBase }] } } as unknown as Parameters<Command["handler"]>[1];
	const sessionId = context.sessionManager.getSessionId();
	bindSessionProfile(sessionId, "team", { worker: { model: "ecpa/fixture/gemini" } });
	try { await commands.get("local-quotas-refresh")!.handler("", ctx); }
	finally { clearSessionProfileBinding(sessionId); }
	assert.deepEqual(requests, ["list", "fixture-codex", "fixture-ag-1", "fixture-ag-2", "fixture-codex", "fixture-ag-1", "fixture-ag-2"]);
	assert.deepEqual(events.slice(1), [["gentle-pi:local-provider-quotas/v1", {
		scope: JSON.stringify([sessionId, "fixture/gemini", "fixture/model"]),
		codex: { fetchedAt: now, partial: false, accounts: [{ name: "fixture", week: { usedPercent: 12, resetAt: null } }] },
		antigravity: { fetchedAt: now, partial: true, accounts: [{ name: "fixture", gemini: { week: { usedPercent: 60, resetAt: null } } }] },
	}]]);
	assert.deepEqual(notices, [["Refreshed real local quotas in PROFILE → QUOTAS: Codex 1 account, Antigravity 1 account (partial: some readings were omitted).", "info"]]);
});

test("refresh relays only positively identified native Claude OAuth accounts matching active aliases", async () => {
	const requests: Array<{ url: string; method: string | undefined; body: unknown }> = [];
	const entry = (name: string, fields: Record<string, unknown> = {}) => ({
		provider: "claude", type: "claude", account_type: "oauth", disabled: false, name, auth_index: name, ...fields,
	});
	const { commands, events } = await installPreview({ readKey: () => "fixture-key", transport: async (url, options, body) => {
		const relay = body === undefined ? undefined : JSON.parse(body);
		requests.push({ url: url.href, method: options.method, body: relay });
		const data = relay ? { status_code: 200, body: JSON.stringify({
			five_hour: { utilization: 0, resets_at: "2030-01-01T01:00:00.123456+00:00" },
			seven_day: { utilization: 87.5, resets_at: "2030-01-05T02:30:00Z" },
			seven_day_opus: { utilization: 100 }, seven_day_sonnet: { utilization: 1, resetsAt: "2030-01-06T02:30:00Z" },
			extra_usage: { utilization: 5 },
		}) } : url.pathname.endsWith("/models") ? { models: [{ id: url.searchParams.get("name") === "paid" ? "pay-fixture/claude-model" : "unused/claude-model" }] }
			: { files: [
				entry("paid", { email: "not-the-prefix@example.test", access_token: "must-not-forward" }), entry("unrelated"),
				entry("api-key", { account_type: "api_key" }), entry("unknown", { account_type: undefined }),
				entry("disabled", { disabled: true }), entry("conflicting", { type: "antigravity" }),
			] };
		return Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), { statusCode: 200 });
	} });
	const notices: string[][] = [];
	const ctx = localContext(notices, "pay-fixture/claude-model-high") as unknown as Parameters<Command["handler"]>[1];
	const command = commands.get("local-quotas-refresh")!;
	await command.handler("", ctx);
	assert.deepEqual(requests.map(({ url, method }) => [url, method]), [
		["http://127.0.0.1:8317/v8/management/credentials", "GET"],
		["http://127.0.0.1:8317/v8/management/credentials/models?name=paid", "GET"],
		["http://127.0.0.1:8317/v8/management/credentials/models?name=unrelated", "GET"],
		["http://127.0.0.1:8317/v8/management/requests/api-call", "POST"],
	]);
	assert.deepEqual(requests.map(({ body }) => body), [undefined, undefined, undefined, {
		auth_index: "paid", method: "GET", url: "https://api.anthropic.com/api/oauth/usage",
		header: { Authorization: "Bearer $TOKEN$", "Content-Type": "application/json", "anthropic-beta": "oauth-2025-04-20" },
	}]);
	assert.deepEqual(events.slice(1), [["gentle-pi:local-provider-quotas/v1", {
		scope: JSON.stringify(["local-quotas-fixture", "pay-fixture/claude-model-high"]), codex: null, antigravity: null,
		claude: { fetchedAt: now, partial: false, accounts: [{ name: "pay-fixture", fiveHour: { usedPercent: 0, resetAt: now + 3_600_123 },
			week: { usedPercent: 87.5, resetAt: Date.parse("2030-01-05T02:30:00Z") }, opusWeek: { usedPercent: 100, resetAt: null },
			sonnetWeek: { usedPercent: 1, resetAt: Date.parse("2030-01-06T02:30:00Z") } }] },
	}]]);
	assert.deepEqual(notices, [["Refreshed real local quotas in PROFILE → QUOTAS: Claude 1 account.", "info"]]);
	assert.match(command.description ?? "", /Claude OAuth/);
});

test("a different Claude model generation is not a quota alias variant", async () => {
	const requests: string[] = [];
	const { commands, events } = await installPreview({ readKey: () => "fixture-key", transport: async (url, options) => {
		requests.push(`${options.method} ${url.pathname}${url.search}`);
		const fixture = url.pathname.endsWith("/models") ? { models: [{ id: "paid-fixture/claude-opus-4" }] }
			: { files: [{ provider: "claude", account_type: "oauth", disabled: false, name: "paid", auth_index: "paid" }] };
		return Object.assign(Readable.from([Buffer.from(JSON.stringify(fixture))]), { statusCode: 200 });
	} });
	const notices: string[][] = [];
	const ctx = localContext(notices, "paid-fixture/claude-opus-4-5") as unknown as Parameters<Command["handler"]>[1];
	await commands.get("local-quotas-refresh")!.handler("", ctx);
	assert.deepEqual(requests, ["GET /v8/management/credentials", "GET /v8/management/credentials/models?name=paid"]);
	assert.deepEqual(events.slice(1), [["gentle-pi:local-provider-quotas/v1", {
		scope: JSON.stringify(["local-quotas-fixture", "paid-fixture/claude-opus-4-5"]), codex: null, antigravity: null,
	}]]);
	assert.deepEqual(notices, [["No local quota accounts match this session's models.", "info"]]);
});

test("without an injected reader, refresh prefers the environment key and falls back to EasyCLIProxyAPI's config", async () => {
	const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
	const { tmpdir } = await import("node:os");
	const { join } = await import("node:path");
	const home = mkdtempSync(join(tmpdir(), "ecpa-home-"));
	const saved = { HOME: process.env.HOME, KEY: process.env.CLIPROXYAPI_MANAGEMENT_KEY };
	const sent: unknown[] = [];
	try {
		mkdirSync(join(home, ".config", "ecpa-web"), { recursive: true });
		writeFileSync(join(home, ".config", "ecpa-web", "config.toml"), 'management-secret-key = "webui-fixture-file"\n');
		process.env.HOME = home;
		const { commands } = await installPreview({ transport: async (_url, options) => {
			sent.push((options.headers as Record<string, string>).authorization);
			return Object.assign(Readable.from([Buffer.from("{}")]), { statusCode: 401 });
		} });
		const notices: string[][] = [];
		const ctx = localContext(notices) as unknown as Parameters<Command["handler"]>[1];
		const command = commands.get("local-quotas-refresh")!;
		delete process.env.CLIPROXYAPI_MANAGEMENT_KEY;
		await command.handler("", ctx);
		process.env.CLIPROXYAPI_MANAGEMENT_KEY = "fixture-env";
		await command.handler("", ctx);
		assert.deepEqual(sent, ["Bearer webui-fixture-file", "Bearer fixture-env"]);
		assert.ok(notices.every(([message]) => !message.includes("fixture-file") && !message.includes("fixture-env")), "the key never reaches a notice");
	} finally {
		if (saved.HOME === undefined) delete process.env.HOME; else process.env.HOME = saved.HOME;
		if (saved.KEY === undefined) delete process.env.CLIPROXYAPI_MANAGEMENT_KEY; else process.env.CLIPROXYAPI_MANAGEMENT_KEY = saved.KEY;
		rmSync(home, { recursive: true, force: true });
	}
});

test("the local entry point keeps OpenCode Go on its documented endpoint and injected transport", async () => {
	const { go } = await installPreview();
	const requests: Request[] = [];
	const transport: typeof fetch = async (input, init) => {
		requests.push(new Request(input, init));
		const window = (percent: number) => ({ status: "ok", percent, resetsAt: "2030-01-01T05:00:00Z" });
		return Response.json({ usage: { rolling: window(20), weekly: window(30), monthly: window(40) } });
	};
	const now = Date.parse("2030-01-01T00:00:00Z");
	assert.equal(await go.fetch(undefined, transport, now), undefined);
	assert.deepEqual(requests, [], "the adapter still does not fetch without a key");
	const usage = await go.fetch("fixture-go-key", transport, now);
	assert.deepEqual(requests.map(request => [request.url, request.method, request.headers.get("authorization"), request.redirect]), [
		["https://opencode.ai/inference/go/v1/usage", "GET", "Bearer fixture-go-key", "error"],
	]);
	assert.deepEqual(usage?.limits[0]?.windows.map(window => [window.label, window.usedPercent]), [["5h", 20], ["week", 30], ["month", 40]]);
});


for (const [provider, endSession] of [["antigravity", false], ["claude", false], ["claude", true]] as const) test(`refresh does not publish if the ${provider} ${endSession ? "session ends" : "profile route changes"} while quota I/O is pending`, async t => {
	const notices: string[][] = [];
	const context = localContext(notices);
	const model = { provider: "ecpa", id: provider === "claude" ? "worker/claude-model" : "worker/gemini", baseUrl: localBase };
	const sessionId = context.sessionManager.getSessionId();
	bindSessionProfile(sessionId, "team", { worker: { model: `ecpa/${model.id}` } });
	t.after(() => clearSessionProfileBinding(sessionId));
	const { promise: started, resolve: signalStarted } = Promise.withResolvers<void>();
	const { promise: proceed, resolve: release } = Promise.withResolvers<void>();
	const paths: string[] = [];
	const { commands, events, hooks } = await installPreview({ readKey: () => "fixture-key", transport: async (url, _options, body) => {
		paths.push(url.pathname);
		const data = body ? (signalStarted(), await proceed, {
			status_code: 200, body: JSON.stringify(provider === "claude" ? { seven_day: { utilization: 60 } }
				: { groups: [{ displayName: "Gemini Models", buckets: [{ window: "weekly", remainingFraction: 0.4 }] }] }),
		}) : url.pathname.endsWith("/models") ? { models: [{ id: model.id }] } : {
			files: [{ name: "worker", provider, auth_index: "worker", account_type: "oauth", disabled: false, project_id: "fixture-project" }],
		};
		return Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), { statusCode: 200 });
	} });
	const ctx = { ...context, modelRegistry: { getAll: () => [model] } } as unknown as Parameters<Command["handler"]>[1];
	const refresh = commands.get("local-quotas-refresh")!.handler("", ctx);
	await Promise.race([started, refresh.then(() => assert.fail("refresh did not reach the relay"))]);
	if (endSession) {
		const shutdown = hooks.find(([name]) => name === "session_shutdown");
		assert.ok(shutdown);
		shutdown[1]();
	} else bindSessionProfile(sessionId, "solo", {});
	release();
	await refresh;
	assert.deepEqual(paths, ["/v8/management/credentials", "/v8/management/credentials/models", "/v8/management/requests/api-call"]);
	assert.deepEqual(events.slice(1), []);
	assert.deepEqual(notices, endSession ? [] : [["Local quota refresh discarded: the session's local models changed. Run /local-quotas-refresh again.", "info"]]);
});

test("no local model in the current session means no key access, network or quota publication", async () => {
	let calls = 0;
	const { commands, events } = await installPreview({ readKey: () => { calls++; return "fixture-key"; }, transport: async () => { calls++; throw new Error("unexpected network"); } });
	const notices: string[][] = [];
	const ctx = {
		cwd: process.cwd(), sessionManager: { getSessionId: () => "local-quota-empty" },
		model: { provider: "remote", id: "model", baseUrl: "https://cloud.example.test" },
		modelRegistry: { getAll: () => [{ provider: "ecpa", id: "unused/model", baseUrl: "http://127.0.0.1:8317/v1" }] },
		hasUI: true, ui: { notify: (...args: string[]) => notices.push(args) },
	} as unknown as Parameters<Command["handler"]>[1];
	await commands.get("local-quotas-refresh")!.handler("", ctx);
	assert.equal(calls, 0);
	assert.deepEqual(events.slice(1), []);
	assert.deepEqual(notices, [["No local EasyCLIProxyAPI models are used by this session's orchestrator or profile routes.", "info"]]);
});
