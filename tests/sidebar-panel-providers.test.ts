import assert from "node:assert/strict";
import test from "node:test";
import { onSidebarPanelProvidersChanged, registerSidebarPanelProvider, sidebarPanelProviders } from "../lib/sidebar-panel-providers.ts";

function demo(id = "example.demo") {
	return { id, label: "Demo panel", create: () => ({ rail: { render: () => ["Demo panel body"], invalidate() {} } }) };
}

test("a panel registered on one events facade is visible from another", () => {
	const shellEvents = {};
	const providerEvents = {};
	const unregister = registerSidebarPanelProvider(providerEvents, demo());
	try {
		assert.ok(sidebarPanelProviders(shellEvents).has("example.demo"));
	} finally {
		unregister();
	}
	assert.ok(!sidebarPanelProviders(shellEvents).has("example.demo"));
});

test("listeners on one facade fire when another facade registers", () => {
	const shellEvents = {};
	const providerEvents = {};
	let notified = 0;
	const stop = onSidebarPanelProvidersChanged(shellEvents, () => { notified++; });
	const unregister = registerSidebarPanelProvider(providerEvents, demo());
	try {
		assert.equal(notified, 1);
	} finally {
		unregister();
		stop();
	}
});

test("duplicate ids are rejected across facades", () => {
	const first = {};
	const second = {};
	const unregister = registerSidebarPanelProvider(first, demo());
	try {
		assert.throws(() => registerSidebarPanelProvider(second, demo()), /already registered/);
	} finally {
		unregister();
	}
});
