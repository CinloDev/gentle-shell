import { request, type RequestOptions } from "node:http";
import { addAbortSignal, type Readable } from "node:stream";
import {
	CODEX_FIVE_HOUR_SECONDS, CODEX_WEEK_SECONDS, MAX_LOCAL_CODEX_ACCOUNTS,
	isLocalCodexEpochMs, isLocalCodexPercent, localAccountName, type LocalCodexAccount, type LocalCodexQuotaReading,
} from "../lib/local-codex-quota-display.ts";
import { CODEX_USAGE_URL } from "../lib/shell-usage.ts";

const CREDENTIALS = "/v8/management/credentials";
const API_CALL = "/v8/management/requests/api-call";
const CREDENTIAL_MODELS = "/v8/management/credentials/models";
const LOCAL_ORIGIN = "http://127.0.0.1:8317";
const REQUEST_TIMEOUT_MS = 3_000;
const MAX_LIST_BYTES = 512 * 1024;
const MAX_ACCOUNT_BYTES = 128 * 1024;

type LocalResponse = Readable & { statusCode?: number };
// Test seam for the two fixed loopback requests, not a user-configurable relay.
export type LocalCodexTransport = (url: URL, options: RequestOptions, body?: string) => Promise<LocalResponse>;
type RefreshResult = { status: "key-required" } | { status: "unavailable" } | { status: "success"; reading: LocalCodexQuotaReading };
type ReadResult = Exclude<RefreshResult, { status: "key-required" }>;
/** Credentials to read, keyed by auth_index; absent means every eligible credential. */
export type LocalCredentialFilter = ReadonlyMap<string, { groups?: ReadonlySet<string>; name?: string }>;

// Unlike fetch with a process-wide dispatcher, this goes directly to loopback.
// A fresh, non-shared agent does not use a global proxy, and node:http never follows redirects.
const directHttp: LocalCodexTransport = (url, options, body) => new Promise((resolve, reject) => {
	const req = request(url, options, resolve);
	req.once("error", reject);
	req.end(body);
});

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function validId(value: unknown): value is string {
	return typeof value === "string" && value.length > 0 && value.length <= 128 && !/[^A-Za-z0-9._-]/.test(value);
}

// Every path is one of the fixed management routes above; only the credential
// name query is caller data, and it is percent-encoded.
async function managementJson(path: string, key: string, transport: LocalCodexTransport, body?: string): Promise<Record<string, unknown> | undefined> {
	const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
	const headers: Record<string, string> = { authorization: `Bearer ${key}`, accept: "application/json" };
	if (body !== undefined) headers["content-type"] = "application/json";
	const limit = path === API_CALL ? MAX_ACCOUNT_BYTES : MAX_LIST_BYTES;
	try {
		const response = await transport(new URL(path, LOCAL_ORIGIN), { method: body === undefined ? "GET" : "POST", headers, signal, agent: false }, body);
		if (response.statusCode !== 200) {
			response.destroy();
			return undefined;
		}
		const chunks: Buffer[] = [];
		let bytes = 0;
		for await (const chunk of addAbortSignal(signal, response)) {
			const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			bytes += buffer.length;
			if (bytes > limit) return undefined;
			chunks.push(buffer);
		}
		return record(JSON.parse(Buffer.concat(chunks, bytes).toString("utf8")));
	} catch {
		// Neither authorization headers nor arbitrary relay errors escape this boundary.
		return undefined;
	}
}

function resetAt(raw: Record<string, unknown>, now: number, duration: number): number | null {
	const epoch = raw.reset_at;
	if (typeof epoch === "number" && Number.isSafeInteger(epoch) && isLocalCodexEpochMs(epoch * 1000)) return epoch * 1000;
	const after = raw.reset_after_seconds;
	if (typeof after !== "number" || !Number.isSafeInteger(after) || after < 0 || after > duration) return null;
	const fallback = now + after * 1000;
	return isLocalCodexEpochMs(fallback) ? fallback : null;
}

function readingFromRelay(wrapper: Record<string, unknown> | undefined, now: number): { account: LocalCodexAccount; partial: boolean } | undefined {
	if (wrapper?.status_code !== 200 || typeof wrapper.body !== "string") return undefined;
	try {
		const rates = record(record(JSON.parse(wrapper.body))?.rate_limit);
		const windows = [record(rates?.primary_window), record(rates?.secondary_window)];
		const account: LocalCodexAccount = {};
		let partial = false;
		for (const [key, duration] of [["fiveHour", CODEX_FIVE_HOUR_SECONDS], ["week", CODEX_WEEK_SECONDS]] as const) {
			const matching = windows.filter(window => window?.limit_window_seconds === duration);
			const window = matching[0];
			if (matching.length === 1 && window && isLocalCodexPercent(window.used_percent)) {
				account[key] = { usedPercent: window.used_percent, resetAt: resetAt(window, now, duration) };
			} else if (matching.length > 0) {
				partial = true;
			}
		}
		return account.fiveHour || account.week ? { account, partial } : undefined;
	} catch {
		return undefined;
	}
}

export function isUsableManagementKey(key: string | undefined): key is string {
	return !!key && key.length <= 4096 && !/[^!-~]/.test(key);
}

/** The one fixed credential listing shared by every local provider reader. */
export async function listLocalCredentials(key: string, transport = directHttp): Promise<unknown[] | undefined> {
	const list = await managementJson(CREDENTIALS, key, transport);
	return Array.isArray(list?.files) ? list.files : undefined;
}

/** Model ids one credential serves (`<prefix>/<model>` when it has a prefix); undefined when unknown. */
export async function localCredentialModels(key: string, name: unknown, transport = directHttp): Promise<string[] | undefined> {
	if (typeof name !== "string" || !name || name.length > 256 || /[\x00-\x1f\x7f]/.test(name)) return undefined;
	const models = (await managementJson(`${CREDENTIAL_MODELS}?name=${encodeURIComponent(name)}`, key, transport))?.models;
	if (!Array.isArray(models)) return undefined;
	return models.map(model => record(model)?.id).filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 256);
}

/** The fixed core relay; callers choose only a fixed upstream URL per provider. */
export function localApiCall(key: string, transport: LocalCodexTransport = directHttp, body: string): Promise<Record<string, unknown> | undefined> {
	return managementJson(API_CALL, key, transport, body);
}

export async function fetchLocalCodexQuota(key: string | undefined, transport = directHttp, now = Date.now): Promise<RefreshResult> {
	if (!isUsableManagementKey(key)) return { status: "key-required" };
	const files = await listLocalCredentials(key, transport);
	if (!files) return { status: "unavailable" };
	return readLocalCodexQuota(files, key, transport, now);
}

export async function readLocalCodexQuota(files: readonly unknown[], key: string, transport = directHttp, now = Date.now, filter?: LocalCredentialFilter): Promise<ReadResult> {
	const accounts: LocalCodexQuotaReading["accounts"] = [];
	const attempted = new Set<string>();
	let partial = false;
	for (const file of files) {
		const entry = record(file);
		if (!entry || entry.disabled !== false) continue;
		const { provider, type, auth_index, account_type } = entry;
		if ((provider ?? type) !== "codex" || (type !== undefined && type !== "codex")) continue;
		const accountId = record(entry.id_token)?.chatgpt_account_id;
		// Some listing records omit account_type but expose Codex OAuth identity metadata.
		if (account_type !== "oauth" && !(account_type === undefined && validId(accountId))) continue;
		if (!validId(auth_index)) { partial = true; continue; }
		if (attempted.has(auth_index) || (filter && !filter.has(auth_index))) continue;
		if (attempted.size >= MAX_LOCAL_CODEX_ACCOUNTS) { partial = true; break; }
		attempted.add(auth_index);
		const header: Record<string, string> = { Authorization: "Bearer $TOKEN$", "User-Agent": "gentle-shell-local-quota" };
		if (validId(accountId)) header["ChatGPT-Account-Id"] = accountId;
		const body = JSON.stringify({ auth_index, method: "GET", url: CODEX_USAGE_URL, header });
		const wrapper = await managementJson(API_CALL, key, transport, body);
		const result = readingFromRelay(wrapper, now());
		const name = filter?.get(auth_index)?.name ?? localAccountName(entry);
		if (result) accounts.push(name ? { name, ...result.account } : result.account);
		if (!result || result.partial) partial = true;
	}
	const fetchedAt = now();
	if (!accounts.length || !isLocalCodexEpochMs(fetchedAt)) return { status: "unavailable" };
	return { status: "success", reading: { fetchedAt, partial, accounts } };
}
