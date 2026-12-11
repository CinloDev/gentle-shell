import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import type { LocalCodexTransport } from "../dev/local-codex-quota-client.ts";

const origin = "http://127.0.0.1:8317";
const now = Date.parse("2030-01-01T00:00:00Z");
const entry = (auth_index: string, fields = {}) => ({ provider: "codex", disabled: false, account_type: "oauth", auth_index, ...fields });
const window = (limit_window_seconds: number, used_percent: unknown, reset = {}) => ({ limit_window_seconds, used_percent, ...reset });
const wrap = (primary_window: unknown, secondary_window?: unknown, status_code = 200) => ({ status_code, body: JSON.stringify({ rate_limit: { primary_window, secondary_window } }) });
const reply = (data: unknown, statusCode = 200) => Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), { statusCode });
const run = async (key: string | undefined, transport: LocalCodexTransport) => (await import("../dev/local-codex-quota-client.ts")).fetchLocalCodexQuota(key, transport, () => now);

test("missing or invalid management key never reaches even the fixture transport", async () => {
	const attempted: string[] = [];
	for (const key of [undefined, "", "   ", "fake\r\nkey", "x".repeat(4097)]) {
		assert.deepEqual(await run(key, async url => { attempted.push(url.href); return reply({ files: [] }); }), { status: "key-required" });
	}
	assert.deepEqual(attempted, []);
});

test("sends only fixed management requests for enabled Codex OAuth records and strips IDs from the reading", async () => {
	const calls: unknown[] = [];
	const files = [
		entry("fixture-index-a", { account_type: undefined, id_token: { chatgpt_account_id: "fixture-chat-id" }, token: "should-not-be-used" }),
		entry("fixture-index-b", { provider: undefined, type: "codex", id_token: { chatgpt_account_id: "bad\nmetadata" } }),
		entry("fixture-index-a"), entry("disabled", { disabled: true }), entry("uncertain", { disabled: undefined }),
		entry("other", { provider: "antigravity" }), entry("conflicting", { type: "antigravity" }),
		entry("api-key", { account_type: "api_key", id_token: { chatgpt_account_id: "not-oauth" } }), entry("unproven", { account_type: undefined }),
	];
	const reading = await run("fixture-key", async (url, options, body) => {
		assert.ok(options.signal && !options.signal.aborted);
		calls.push([url.href, options.method, options.agent, options.headers, body && JSON.parse(body)]);
		if (options.method === "GET") return reply({ files });
		return reply(wrap(window(604_800, 100, { reset_after_seconds: 60 }), window(18_000, 0, { reset_at: now / 1000 + 1800 })));
	});
	const relay = (auth_index: string, account?: string) => ({ auth_index, method: "GET", url: "https://chatgpt.com/backend-api/wham/usage", header: {
		Authorization: "Bearer $TOKEN$", "User-Agent": "gentle-shell-local-quota", ...(account ? { "ChatGPT-Account-Id": account } : {}),
	} });
	const headers = { authorization: "Bearer fixture-key", accept: "application/json" };
	assert.deepEqual(calls, [
		[`${origin}/v8/management/credentials`, "GET", false, headers, undefined],
		[`${origin}/v8/management/requests/api-call`, "POST", false, { ...headers, "content-type": "application/json" }, relay("fixture-index-a", "fixture-chat-id")],
		[`${origin}/v8/management/requests/api-call`, "POST", false, { ...headers, "content-type": "application/json" }, relay("fixture-index-b")],
	]);
	const account = { fiveHour: { usedPercent: 0, resetAt: now + 1_800_000 }, week: { usedPercent: 100, resetAt: now + 60_000 } };
	assert.deepEqual(reading, { status: "success", reading: { fetchedAt: now, partial: false, accounts: [account, account] } });
});

test("bad or empty lists, redirects, response size and raw transport failures cannot publish readings", async () => {
	for (const response of [
		() => reply({ files: [entry("not-requested")] }, 302),
		() => reply({ files: [entry("not-requested")] }, 401),
		() => reply({ credentials: [entry("not-requested")] }),
		() => reply({ files: [entry("disabled", { disabled: true }), entry("other", { type: "antigravity", provider: undefined })] }),
		() => reply({ files: [entry("fixture-index")], ignored: "x".repeat(512 * 1024) }),
		() => Object.assign(Readable.from([Buffer.from("not JSON")]), { statusCode: 200 }),
		() => { throw new Error("raw fixture-key error for fixture-index"); },
	]) {
		const calls: string[] = [];
		assert.deepEqual(await run("fixture-key", async url => { calls.push(url.href); return response(); }), { status: "unavailable" });
		assert.deepEqual(calls, [`${origin}/v8/management/credentials`]);
	}
});

test("independent account responses are bounded and only genuine supported windows reach the reading", async () => {
	const ids = ["redirect", "upstream-failure", "bad-wrapper", "too-big", "invalid", "duplicate-window", "valid", "at-cap", "over-cap"];
	const calls: string[] = [];
	let inFlight = 0;
	const result = await run("fixture-key", async (_url, _options, body) => {
		if (!body) return reply({ files: [entry("bad\nindex"), entry("x".repeat(129)), ...ids.map(id => entry(id))] });
		assert.equal(++inFlight, 1, "account requests may not overlap");
		try {
			await Promise.resolve();
			const id = JSON.parse(body).auth_index;
			calls.push(id);
			switch (id) {
				case "redirect": return reply(wrap(window(18_000, 33)), 307);
				case "upstream-failure": return reply(wrap(window(18_000, 33), undefined, 429));
				case "bad-wrapper": return reply({ status_code: 200, body: { rate_limit: { primary_window: window(18_000, 33) } } });
				case "too-big": return reply({ ...wrap(window(18_000, 33)), ignored: "x".repeat(128 * 1024) });
				case "invalid": return reply(wrap(window(18_000, 101), window(86400, 50)));
				case "duplicate-window": return reply(wrap(window(18_000, 0), window(18_000, 42)));
				case "valid": return reply(wrap(window(18_000, "20"), window(604_800, 54.5, { reset_at: "not-a-timestamp", reset_after_seconds: -10 })));
				default: return reply(wrap(window(18_000, 26, { reset_after_seconds: 120 })));
			}
		} finally { inFlight--; }
	});
	assert.deepEqual(calls, ids.slice(0, 8));
	assert.deepEqual(result, { status: "success", reading: { fetchedAt: now, partial: true, accounts: [
		{ week: { usedPercent: 54.5, resetAt: null } }, { fiveHour: { usedPercent: 26, resetAt: now + 120_000 } },
	] } });
});

test("marks a malformed reported window partial, but not an absent optional window", async () => {
	for (const [secondary, partial] of [[window(604_800, 101), true], [undefined, false], [null, false]] as const) {
		const calls: string[] = [];
		const result = await run("fixture-key", async (url, options) => {
			calls.push(url.pathname);
			return options.method === "GET" ? reply({ files: [entry("fixture-index")] }) : reply(wrap(window(18_000, 29), secondary));
		});
		assert.deepEqual(calls, ["/v8/management/credentials", "/v8/management/requests/api-call"]);
		assert.deepEqual(result, { status: "success", reading: { fetchedAt: now, partial, accounts: [{ fiveHour: { usedPercent: 29, resetAt: null } }] } });
	}
});

test("a stalled account body is aborted and cannot poison a later account", async () => {
	const requests: string[] = [];
	let aborted = false;
	const result = await run("fixture-key", async (_url, { signal }, body) => {
		if (!body) return reply({ files: [entry("stall"), entry("works")] });
		const id = JSON.parse(body).auth_index;
		requests.push(id);
		if (id !== "stall") {
			assert.equal(aborted, true, "the next account starts only once the stalled response is aborted");
			return reply(wrap(window(18_000, 36)));
		}
		const stalled = Object.assign(new Readable({ read() {} }), { statusCode: 200 });
		// AbortSignal.timeout is unref'd. Keep the test alive while the mock body is open.
		const keepAlive = setTimeout(() => stalled.destroy(new Error("fixture abort did not reach body")), 4_000);
		stalled.on("close", () => clearTimeout(keepAlive));
		assert.ok(signal && !signal.aborted);
		signal.addEventListener("abort", () => { aborted = true; }, { once: true });
		return stalled;
	});
	assert.deepEqual(requests, ["stall", "works"]);
	assert.equal(aborted, true, "the client aborts the stalled body rather than waiting for the fixture timeout");
	assert.deepEqual(result, { status: "success", reading: { fetchedAt: now, partial: true, accounts: [{ fiveHour: { usedPercent: 36, resetAt: null } }] } });
});
