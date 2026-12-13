import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { readLocalClaudeQuota } from "../dev/local-claude-quota-client.ts";
import type { LocalCodexTransport } from "../dev/local-codex-quota-client.ts";

const now = Date.parse("2030-01-01T00:00:00Z");
const entry = (auth_index: string, fields = {}) => ({ provider: "claude", type: "claude", name: `${auth_index}.json`, disabled: false, account_type: "oauth", auth_index, ...fields });
const reply = (data: unknown, statusCode = 200) => Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), { statusCode });
const usage = (payload: unknown, status_code = 200) => ({ status_code, body: JSON.stringify(payload) });

test("Claude accepts only recognized utilization windows and legitimate reset times", async () => {
	const files = [entry("malformed"), entry("redirect"), entry("oversized"), entry("rejected"),
		entry("usable", { email: "fixture.01@example.test", account: "never@example.test" }), entry("unnamed", { account: "private@example.test" })];
	const reads: string[] = [];
	const transport: LocalCodexTransport = async (_url, _options, body) => {
		const { auth_index } = JSON.parse(body!);
		reads.push(auth_index);
		switch (auth_index) {
			case "malformed": return reply(usage({ five_hour: { utilization: "25" }, seven_day: { utilization: 101 }, seven_day_opus: { utilization: -1 }, extra_usage: { utilization: 0 } }));
			case "redirect": return reply(usage({ five_hour: { utilization: 0 } }), 302);
			case "oversized": return reply({ ...usage({ five_hour: { utilization: 0 } }), padding: "x".repeat(128 * 1024) });
			case "rejected": return reply(usage({ five_hour: { utilization: 0 } }, 403));
			case "usable": return reply(usage({ five_hour: { utilization: 22.5, resets_at: "2030-02-30T00:00:00Z" },
				seven_day: { utilization: 100, resets_at: 1 }, seven_day_opus: {}, seven_day_sonnet: null }, 201));
			default: return reply(usage({ seven_day_sonnet: { utilization: 5, resetsAt: "2030-01-01T01:00:00+00:00" } }));
		}
	};
	assert.deepEqual(await readLocalClaudeQuota(files, "fixture-key", transport, () => now, new Map(files.map(file => [file.auth_index, {}]))), {
		status: "success", reading: { fetchedAt: now, partial: true, accounts: [
			{ name: "fixture.01", fiveHour: { usedPercent: 22.5, resetAt: null }, week: { usedPercent: 100, resetAt: null } },
			{ sonnetWeek: { usedPercent: 5, resetAt: now + 3_600_000 } },
		] },
	});
	assert.deepEqual(reads, files.map(file => file.auth_index));
	assert.deepEqual(await readLocalClaudeQuota(files.slice(0, 1), "fixture-key", transport, () => now, new Map([["malformed", {}]])), { status: "failed" });
	assert.deepEqual(await readLocalClaudeQuota(files, "fixture-key", transport, () => now, new Map()), { status: "unavailable" });
	assert.deepEqual(reads, [...files.map(file => file.auth_index), "malformed"]);
});

test("Claude account reads are bounded and skip missing, rejected and ambiguous credentials", async () => {
	const files = [entry("unscoped"), entry("conflicting"), entry("conflicting", { account_type: "api_key", name: "other.json" }), entry("same-name-a", { name: "same.json" }),
		entry("same-name-b", { name: "same.json" }), entry("unsafe/index"), ...Array.from({ length: 9 }, (_, i) => entry(`fixture-${i}`))];
	const reads: string[] = [];
	const transport: LocalCodexTransport = async (_url, options, body) => {
		assert.equal(options.agent, false);
		assert.ok(options.signal instanceof AbortSignal);
		reads.push(JSON.parse(body!).auth_index);
		return reply(usage({ five_hour: { utilization: 0 } }));
	};
	const result = await readLocalClaudeQuota(files, "fixture-key", transport, () => now, new Map(files.slice(1).map(file => [file.auth_index, {}])));
	assert.deepEqual(reads, Array.from({ length: 8 }, (_, i) => `fixture-${i}`));
	assert.deepEqual(result, { status: "success", reading: { fetchedAt: now, partial: true, accounts: Array(8).fill({ fiveHour: { usedPercent: 0, resetAt: null } }) } });
});
