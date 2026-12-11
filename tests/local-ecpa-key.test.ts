import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readEasyCliProxyManagementKey } from "../dev/local-ecpa-key.ts";

function withConfig(text: string | undefined, run: (home: string) => void): void {
	const home = mkdtempSync(join(tmpdir(), "ecpa-key-"));
	try {
		if (text !== undefined) {
			mkdirSync(join(home, ".config", "ecpa-web"), { recursive: true });
			writeFileSync(join(home, ".config", "ecpa-web", "config.toml"), text);
		}
		run(home);
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
}

test("reads the plaintext top-level management key EasyCLIProxyAPI keeps for its core", () => {
	withConfig('version = 1\nmanagement-secret-key = "webui-fixture123"\n\n[webui]\npassword-hash = "pbkdf2-sha256$x"\n', home => {
		assert.equal(readEasyCliProxyManagementKey(home), "webui-fixture123");
	});
	withConfig("management-secret-key = 'webui-literal'\n", home => {
		assert.equal(readEasyCliProxyManagementKey(home), "webui-literal");
	});
});

test("returns nothing for a missing file, missing key, hashed value, or a key inside a table", () => {
	withConfig(undefined, home => assert.equal(readEasyCliProxyManagementKey(home), undefined));
	withConfig('version = 1\n', home => assert.equal(readEasyCliProxyManagementKey(home), undefined));
	withConfig('management-secret-key = ""\n', home => assert.equal(readEasyCliProxyManagementKey(home), undefined));
	withConfig('management-secret-key = "$2a$10$abcdefghijklmnopqrstuv"\n', home => assert.equal(readEasyCliProxyManagementKey(home), undefined));
	withConfig('management-secret-key = "$argon2id$v=19$m=1"\n', home => assert.equal(readEasyCliProxyManagementKey(home), undefined));
	withConfig('[webui]\nmanagement-secret-key = "webui-nested"\n', home => assert.equal(readEasyCliProxyManagementKey(home), undefined));
	withConfig(`management-secret-key = "webui-x"\n# ${"x".repeat(70_000)}\n`, home => assert.equal(readEasyCliProxyManagementKey(home), undefined, "oversized config is ignored"));
});
