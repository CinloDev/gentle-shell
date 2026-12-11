import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { parseUsageSource, USAGE_SOURCE_EVENT } from "../lib/shell-usage.ts";

type Command = Parameters<ExtensionAPI["registerCommand"]>[1];

async function installPreview() {
	const { default: install } = await import("../dev/local-provider-quotas.ts");
	const hooks: Array<[string, () => void]> = [];
	const commands = new Map<string, Command>();
	const events: Array<[string, unknown]> = [];
	install({
		on: (event: string, handler: () => void) => hooks.push([event, handler]),
		registerCommand: (name: string, command: Command) => commands.set(name, command),
		events: { emit: (event: string, payload: unknown) => events.push([event, payload]) },
	} as unknown as ExtensionAPI);
	assert.deepEqual(events, [], "loading the extension alone does not publish anything");
	assert.deepEqual(hooks.map(([name]) => name), ["session_start"]);
	hooks[0][1]();
	assert.equal(events.length, 1, "only the existing OpenCode Go adapter registers on startup");
	assert.equal(events[0][0], USAGE_SOURCE_EVENT);
	const go = parseUsageSource(events[0][1]);
	assert.equal(go?.provider, "opencode-go");
	return { commands, events, go: go! };
}

test("the local quota preview command requests only a display fixture and confirms it is sample data", async () => {
	const { commands, events } = await installPreview();
	assert.deepEqual([...commands.keys()], ["local-quotas-preview"]);
	const command = commands.get("local-quotas-preview")!;
	assert.match(command.description ?? "", /CPAMC sample data.*PROFILE/);
	const notices: string[][] = [];
	const ctx = { hasUI: true, ui: { notify: (...args: string[]) => notices.push(args) } } as unknown as Parameters<Command["handler"]>[1];
	await command.handler("", ctx);
	assert.deepEqual(events.slice(1), [["gentle-pi:local-quota-preview/v1", null]], "no quota payload or live source registration");
	assert.deepEqual(notices, [["Showing CPAMC sample data in PROFILE → QUOTAS. These are not account quotas.", "info"]]);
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
