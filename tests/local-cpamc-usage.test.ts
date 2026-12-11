import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { parseUsageSource, type UsageSource } from "../lib/shell-usage.ts";

const EVENT = "local-cpamc:verified-quota/v1";
const SCHEMA = "local-cpamc.verified-quota/v1";
const fetchedAt = Date.parse("2030-01-01T00:00:00Z");
const rolling = { upstream: "codex", label: "5h", seconds: 18_000, usedPercent: 0, resetAt: fetchedAt + 18_000_000 };
const weekly = { upstream: "codex", label: "week", seconds: 604_800, usedPercent: 100, resetAt: fetchedAt + 604_800_000 };
const window = { upstream: "antigravity", label: "window", seconds: 0, usedPercent: 32.5, resetAt: fetchedAt + 3_600_000 };
const privateFixture = "fixture-private-field";
const payload = { schema: SCHEMA, fetchedAt, windows: [rolling, weekly, window] };

async function setup() {
	const { default: install } = await import("../dev/local-cpamc-usage.ts");
	const listeners = new Map<string, (payload: unknown) => void>();
	const sources: UsageSource[] = [];
	let fetchCalls = 0;
	const fetchFn: typeof fetch = async () => { fetchCalls++; throw new Error("cache source must not fetch"); };
	install({ events: {
		on(event: string, listener: (payload: unknown) => void) { listeners.set(event, listener); },
		emit(event: string, value: unknown) {
			assert.equal(event, "gentle-pi:usage-source/v1");
			const source = parseUsageSource(value);
			assert.ok(source);
			assert.equal(source.provider, "cpamc");
			sources.push(source);
		},
	} } as unknown as ExtensionAPI);
	assert.deepEqual([...listeners.keys()], [EVENT]);
	return {
		send: (value: unknown) => listeners.get(EVENT)!(value), sources,
		read: (key: string | undefined, now: number) => sources.at(-1)?.fetch(key, fetchFn, now),
		fetchCalls: () => fetchCalls,
	};
}

test("CPAMC publishes anonymous cache-only usage, preserving distinct windows and their timestamps", async () => {
	const { send, sources, read, fetchCalls } = await setup();
	assert.equal(sources.length, 0);
	const raw = { ...rolling, model: privateFixture, account: privateFixture, used: 300, budget: 3 };
	const second = { ...rolling, usedPercent: 20, resetAt: rolling.resetAt + 1000 };
	send({ ...payload, account: privateFixture, plan: privateFixture, windows: [raw, weekly, window, second] });
	assert.equal(sources.length, 1);
	raw.usedPercent = 75;
	const expected = { provider: "cpamc", plan: undefined, fetchedAt, limits: [
		{ name: "Codex", limitReached: false, windows: [
			{ label: "5h", windowSeconds: 18_000, usedPercent: 0, resetAt: rolling.resetAt },
			{ label: "week", windowSeconds: 604_800, usedPercent: 100, resetAt: weekly.resetAt },
			{ label: "5h", windowSeconds: 18_000, usedPercent: 20, resetAt: second.resetAt },
		] },
		{ name: "Antigravity", limitReached: false, windows: [
			{ label: "window", windowSeconds: 0, usedPercent: 32.5, resetAt: window.resetAt },
		] },
	] };
	const first = await read(privateFixture, fetchedAt + 10_000);
	assert.deepEqual(first, expected);
	first!.limits[0].windows[0].usedPercent = 80;
	assert.deepEqual(await read(undefined, fetchedAt + 60_000), expected);
	assert.equal(fetchCalls(), 0);
});

test("CPAMC accepts only bounded, wholly valid and strictly newer snapshots", async () => {
	const { send, sources, read, fetchCalls } = await setup();
	const malformed: unknown[] = [null, {}, { ...payload, schema: "wrong" }, { ...payload, windows: [] },
		{ ...payload, windows: {} }, { ...payload, windows: Array(10_000).fill(rolling) },
		...[NaN, Infinity, 0, -1, 1.5, "123", 8_640_000_000_000_001].map(fetchedAt => ({ ...payload, fetchedAt })),
		...[null, [], { ...rolling, upstream: "proxy-total" }, { ...rolling, upstream: "codex/model" },
			{ ...rolling, label: privateFixture }, { ...rolling, label: "week" }, { ...window, seconds: 3600 },
			...[NaN, Infinity, -1, 101, "0"].map(usedPercent => ({ ...rolling, usedPercent })),
			...[NaN, Infinity, 0, -1, 1.5, "123", 8_640_000_000_000_001].map(resetAt => ({ ...rolling, resetAt })),
		].map(bad => ({ ...payload, windows: [rolling, bad] })),
	];
	for (const value of malformed) send(value);
	assert.equal(sources.length, 0);
	assert.equal(await read(undefined, fetchedAt), undefined);
	send(payload);
	assert.equal(sources.length, 1);
	const first = await read(undefined, fetchedAt);
	for (const value of malformed) send(value && typeof value === "object" && "fetchedAt" in value && value.fetchedAt === fetchedAt ? { ...value, fetchedAt: fetchedAt + 1 } : value);
	for (const timestamp of [fetchedAt - 1, fetchedAt]) send({ ...payload, fetchedAt: timestamp, windows: [window] });
	assert.equal(sources.length, 1);
	assert.deepEqual(await read(undefined, fetchedAt + 300_000), first);
	send({ ...payload, fetchedAt: fetchedAt + 1, windows: [window] });
	assert.equal(sources.length, 2);
	assert.deepEqual(await read(undefined, fetchedAt + 300_000), { provider: "cpamc", plan: undefined, fetchedAt: fetchedAt + 1, limits: [
		{ name: "Antigravity", limitReached: false, windows: [{ label: "window", windowSeconds: 0, usedPercent: 32.5, resetAt: window.resetAt }] },
	] });
	assert.equal(fetchCalls(), 0);
});

test("CPAMC forwards the accepted per-window models binding and drops no valid binding", async () => {
	const { send, sources, read } = await setup();
	const bound = { ...rolling, models: ["gpt-5.5", "codex-mini"] };
	send({ ...payload, windows: [bound, window] });
	assert.equal(sources.length, 1);
	const snapshot = await read(undefined, fetchedAt);
	assert.deepEqual(snapshot?.limits[0].windows[0].models, ["gpt-5.5", "codex-mini"]);
	assert.equal("models" in (snapshot?.limits[1].windows[0] ?? {}), false);
	bound.models.push("late-model");
	assert.deepEqual((await read(undefined, fetchedAt))?.limits[0].windows[0].models, ["gpt-5.5", "codex-mini"]);
});

test("CPAMC rejects a malformed models binding without replacing the previous snapshot", async () => {
	const { send, sources, read } = await setup();
	send(payload);
	assert.equal(sources.length, 1);
	const first = await read(undefined, fetchedAt);
	const badBindings: unknown[] = ["gpt-5.5", [123], [""], ["bad model!"], ["x".repeat(129)], Array(33).fill("m"), [null]];
	for (const models of badBindings) {
		send({ ...payload, fetchedAt: fetchedAt + 1, windows: [{ ...rolling, models }] });
	}
	assert.equal(sources.length, 1);
	assert.deepEqual(await read(undefined, fetchedAt + 60_000), first);
});
