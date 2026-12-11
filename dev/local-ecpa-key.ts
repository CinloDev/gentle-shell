import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const MAX_CONFIG_BYTES = 64 * 1024;

/**
 * EasyCLIProxyAPI (headless WebUI) keeps the plaintext core management key as the
 * top-level `management-secret-key` in `~/.config/ecpa-web/config.toml`; the core's
 * own config only holds its bcrypt hash. Returns undefined when absent or hashed.
 * The value is never logged; callers send it only to the fixed loopback core.
 */
export function readEasyCliProxyManagementKey(home = process.env.HOME || homedir()): string | undefined {
	const path = join(home, ".config", "ecpa-web", "config.toml");
	try {
		if (statSync(path).size > MAX_CONFIG_BYTES) return undefined;
		const topLevel = readFileSync(path, "utf8").split(/^\s*\[/m)[0];
		const match = topLevel.match(/^[ \t]*management-secret-key[ \t]*=[ \t]*(?:"([^"\\\r\n]*)"|'([^'\r\n]*)')[ \t]*(?:#.*)?$/m);
		const key = match?.[1] ?? match?.[2];
		if (!key || /^\$(?:2[aby]|argon2)/.test(key)) return undefined;
		return key;
	} catch {
		return undefined;
	}
}
