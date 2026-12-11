import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import type { LocalCodexTransport } from "../dev/local-codex-quota-client.ts";
import { readLocalAntigravityQuota } from "../dev/local-antigravity-quota-client.ts";
import { parseLocalAntigravityDisplay } from "../lib/local-antigravity-quota-display.ts";

const origin = "http://127.0.0.1:8317";
const now = Date.parse("2030-01-01T00:00:00Z");
const reply = (data: unknown, statusCode = 200) => Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), { statusCode });
const ag = (auth_index: string, fields: Record<string, unknown> = {}) => ({ provider: "antigravity", type: "antigravity", account_type: "oauth", disabled: false, auth_index, project_id: "fixture-project-1", ...fields });
const bucket = (window: string, remainingFraction: unknown, resetTime?: string) => ({
	bucketId: `fixture-${window}`, displayName: window === "5h" ? "Five Hour Limit Remaining" : "Weekly Limit Remaining", window, remainingFraction, ...(resetTime ? { resetTime } : {}),
});
const gemini = (...buckets: unknown[]) => ({ displayName: "Gemini Models", description: "fixture", buckets });
const claude = (...buckets: unknown[]) => ({ displayName: "Claude and GPT models", description: "fixture", buckets });
const summary = (groups: unknown[], status_code = 200) => ({ status_code, header: {}, body: JSON.stringify({ groups }) });
const run = (files: unknown[], transport: LocalCodexTransport) => readLocalAntigravityQuota(files, "fixture-key", transport, () => now);
const relay = (auth_index: string, project: string) => ({
	auth_index, method: "POST", url: "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary",
	header: { Authorization: "Bearer $TOKEN$", "Content-Type": "application/json", "User-Agent": "antigravity/hub/2.23.0 darwin/arm64" },
	data: JSON.stringify({ project }),
});

test("sends one fixed quota request per enabled Antigravity OAuth credential with its project", async () => {
	const calls: unknown[] = [];
	const files = [
		ag("fixture-a"), ag("fixture-b", { project_id: undefined, metadata: { project_id: "fixture-project-2" } }),
		ag("disabled", { disabled: true }), ag("uncertain", { disabled: undefined }), ag("no-project", { project_id: undefined }), ag("bad-project", { project_id: "x/../y" }),
		{ provider: "codex", type: "codex", account_type: "oauth", disabled: false, auth_index: "codex" }, ag("api-key", { account_type: "api_key" }), ag("fixture-a"),
	];
	const result = await run(files, async (url, options, body) => {
		assert.ok(options.signal && !options.signal.aborted);
		calls.push([url.href, options.method, options.agent, options.headers, body && JSON.parse(body)]);
		return reply(summary([gemini(bucket("weekly", 0.25, "2030-01-03T00:00:00Z"), bucket("5h", 1)), claude(bucket("5h", "50%", "2030-01-01T02:00:00Z"))]));
	});
	const headers = { authorization: "Bearer fixture-key", accept: "application/json", "content-type": "application/json" };
	assert.deepEqual(calls, [
		[`${origin}/v8/management/requests/api-call`, "POST", false, headers, relay("fixture-a", "fixture-project-1")],
		[`${origin}/v8/management/requests/api-call`, "POST", false, headers, relay("fixture-b", "fixture-project-2")],
	]);
	const account = {
		gemini: { fiveHour: { usedPercent: 0, resetAt: null }, week: { usedPercent: 75, resetAt: Date.parse("2030-01-03T00:00:00Z") } },
		claudeGpt: { fiveHour: { usedPercent: 50, resetAt: Date.parse("2030-01-01T02:00:00Z") } },
	};
	assert.deepEqual(result, { status: "success", reading: { fetchedAt: now, partial: true, accounts: [account, account] } }, "eligible credentials without a usable project are omitted, so the reading is partial");
});

test("failed or malformed account answers are omitted and mark the reading partial", async () => {
	const answers: Record<string, () => ReturnType<typeof reply>> = {
		ok: () => reply(summary([gemini(bucket("5h", 0.9))])),
		verify: () => reply({ status_code: 403, body: JSON.stringify({ error: { code: 403, message: "Verify your account to continue." } }) }),
		relay: () => reply({}, 500),
		text: () => reply({ status_code: 200, body: "not JSON" }),
		unknown: () => reply(summary([{ displayName: "Future models", buckets: [bucket("5h", 0.5)] }])),
		bad: () => reply(summary([gemini(bucket("5h", 1.5), bucket("weekly", 0.5))])),
		raw: () => { throw new Error("fixture-key private relay detail"); },
	};
	const result = await run(Object.keys(answers).map(name => ag(name)), async (_url, _options, body) => answers[JSON.parse(body!).auth_index]());
	assert.deepEqual(result, { status: "success", reading: { fetchedAt: now, partial: true, accounts: [
		{ gemini: { fiveHour: { usedPercent: 10, resetAt: null } } },
		{ gemini: { week: { usedPercent: 50, resetAt: null } } },
	] } });
});

test("no eligible credentials or no usable answers never publish a reading", async () => {
	const calls: string[] = [];
	assert.deepEqual(await run([ag("disabled", { disabled: true }), { provider: "codex", disabled: false, auth_index: "codex" }], async url => { calls.push(url.href); return reply({}); }), { status: "unavailable" });
	assert.deepEqual(calls, []);
	assert.deepEqual(await run([ag("fixture-a")], async () => reply({ status_code: 403, body: "{}" })), { status: "unavailable" });
	assert.deepEqual(await run([ag("fixture-a")], async () => reply(summary([gemini(bucket("5h", "abc"))]))), { status: "unavailable" });
});

test("queries at most sixteen credentials and marks the rest partial", async () => {
	let calls = 0;
	const files = Array.from({ length: 17 }, (_, index) => ag(`fixture-${index}`));
	const result = await run(files, async () => { calls++; return reply(summary([gemini(bucket("weekly", 0.5))])); });
	assert.equal(calls, 16);
	assert.equal(result.status, "success");
	assert.equal(result.status === "success" && result.reading.accounts.length, 16);
	assert.equal(result.status === "success" && result.reading.partial, true);
});

test("the display seam renders Gemini and Claude/GPT windows per account and rejects malformed payloads", () => {
	const week = { usedPercent: 75, resetAt: now + 3_600_000 };
	const single = parseLocalAntigravityDisplay({ fetchedAt: now, partial: false, accounts: [{ gemini: { week }, claudeGpt: { fiveHour: { usedPercent: 0, resetAt: null } } }] });
	assert.deepEqual(single, { provider: "Local Antigravity", plan: "real", fetchedAt: now, limits: [
		{ name: "", limitReached: false, windows: [
			{ label: "Gemini week", windowSeconds: 604_800, usedPercent: 75, resetAt: now + 3_600_000 },
			{ label: "Claude/GPT 5h", windowSeconds: 18_000, usedPercent: 0, resetAt: null },
		] },
	] });
	const multiple = parseLocalAntigravityDisplay({ fetchedAt: now, partial: true, accounts: [{ gemini: { week } }, { claudeGpt: { week } }] });
	assert.equal(multiple?.plan, "real · partial");
	assert.deepEqual(multiple?.limits.map(limit => [limit.name, limit.windows.map(window => window.label)]), [["#1", ["week"]], ["#2", ["Claude/GPT week"]]], "a Gemini-only account drops the group name; Claude/GPT always keeps it");
	for (const accounts of [
		[], [{}], [{ gemini: {} }], [{ gemini: { week }, other: { week } }], [{ gemini: { week: { ...week, usedPercent: 101 } } }],
		[{ gemini: { week: { ...week, label: "injected" } } }], [{ gemini: { week: { ...week, resetAt: "injected" } } }], Array(17).fill({ gemini: { week } }),
	]) {
		assert.equal(parseLocalAntigravityDisplay({ fetchedAt: now, partial: false, accounts }), undefined, JSON.stringify(accounts).slice(0, 80));
	}
	assert.equal(parseLocalAntigravityDisplay({ fetchedAt: now, partial: false, accounts: [{ gemini: { week } }], provider: "x" }), undefined);
});
