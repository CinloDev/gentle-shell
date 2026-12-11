import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { parseUsageSource } from "../lib/shell-usage.ts";

const key = "fixture-key-not-a-credential";
const endpoint = "https://opencode.ai/inference/go/v1/usage";
const now = Date.parse("2030-01-01T00:00:00Z");
const rolling = { status: "ok", percent: 0, resetsAt: "2030-01-01T05:00:00.123Z" };
const weekly = { status: "rate-limited", percent: 100, resetsAt: "2030-01-08T01:00:00+01:00" };
const monthly = { status: "ok", percent: 41, resetsAt: "2030-02-01T00:00:00Z" };
const payload = { usage: { rolling, weekly, monthly } };

async function registeredSource() {
	const { default: install } = await import("../dev/local-opencode-go-usage.ts");
	const hooks = new Map<string, () => void>();
	const emitted: { event: string; payload: unknown }[] = [];
	install({
		on: (event: string, hook: () => void) => hooks.set(event, hook),
		events: { emit: (event: string, payload: unknown) => emitted.push({ event, payload }) },
	} as unknown as ExtensionAPI);
	assert.deepEqual(emitted, [], "loading alone does not register a source");
	assert.deepEqual([...hooks.keys()], ["session_start"]);
	hooks.get("session_start")!();
	assert.equal(emitted.length, 1);
	assert.equal(emitted[0].event, "gentle-pi:usage-source/v1");
	const source = parseUsageSource(emitted[0].payload);
	assert.ok(source);
	assert.equal(source.provider, "opencode-go");
	return source;
}

test("OpenCode Go registers one source and reads shared 5h, week, and month without changing 0 or 100", async () => {
	const source = await registeredSource();
	const requests: Request[] = [];
	const usage = await source.fetch(key, async (input, init) => {
		requests.push(new Request(input, init));
		return Response.json({ ...payload, account: key });
	}, now);
	assert.equal(requests.length, 1);
	const [request] = requests;
	assert.equal(request.url, endpoint);
	assert.equal(request.method, "GET");
	assert.equal(request.body, null);
	assert.equal(request.redirect, "error");
	assert.equal(request.cache, "no-store");
	const headers: Array<[string, string]> = [];
	request.headers.forEach((value, name) => headers.push([name, value]));
	assert.deepEqual(headers, [["accept", "application/json"], ["authorization", `Bearer ${key}`]]);
	assert.deepEqual(usage, { provider: "opencode-go", plan: undefined, fetchedAt: now, limits: [{
		name: "Shared", limitReached: true, windows: [
			{ label: "5h", usedPercent: 0, windowSeconds: 18_000, resetAt: Date.parse(rolling.resetsAt) },
			{ label: "week", usedPercent: 100, windowSeconds: 604_800, resetAt: Date.parse(weekly.resetsAt) },
			{ label: "month", usedPercent: 41, windowSeconds: 0, resetAt: Date.parse(monthly.resetsAt) },
		],
	}] });
	const room = await source.fetch(key, async () => Response.json({ usage: { rolling, weekly: { ...weekly, status: "ok" }, monthly } }), now);
	assert.equal(room?.limits[0]?.limitReached, false, "status, not a percentage heuristic, reports rate-limiting");
});

test("OpenCode Go makes no request without a key; errors never become quota readings", async () => {
	const source = await registeredSource();
	let requests = 0;
	const counted = (respond: () => Response): typeof fetch => async () => { requests++; return respond(); };
	for (const absent of [undefined, ""]) {
		assert.equal(await source.fetch(absent, counted(() => Response.json(payload)), now), undefined);
	}
	assert.equal(requests, 0);
	for (const status of [302, 401, 403, 429, 500]) {
		const respond = () => Response.json(payload, { status, headers: { location: "https://example.invalid/usage" } });
		assert.equal(await source.fetch(key, counted(respond), now), undefined, String(status));
	}
	assert.equal(requests, 5, "no retry, redirect follow, or alternate URL");
	assert.equal(await source.fetch(key, async () => { throw new Error(key); }, now), undefined);
	assert.equal(await source.fetch(key, async () => new Response("not json"), now), undefined);
});

test("OpenCode Go rejects incomplete or invalid usage instead of filling in invented values", async () => {
	const source = await registeredSource();
	const malformed: unknown[] = [null, {}, { usage: { rolling, weekly } }];
	for (const window of [null, { ...rolling, status: "unknown" }, ...[-1, 101, 1.5, "0"].map(percent => ({ ...rolling, percent })),
		...[null, "tomorrow", "2030-01-01", "2030-01-01T05:00:00", "2030-02-30T05:00:00Z"].map(resetsAt => ({ ...rolling, resetsAt }))]) {
		malformed.push({ usage: { rolling: window, weekly, monthly } });
	}
	for (const bad of malformed) {
		assert.equal(await source.fetch(key, async () => Response.json(bad), now), undefined, JSON.stringify(bad));
	}
});
