# Local OpenCode Go usage in PROFILE

From this development checkout, launch Pi with Gentle Shell enabled and opt in for that launch only:

```sh
pi --extension ./dev/local-opencode-go-usage.ts
```

If Gentle Shell is not already loaded, launch both explicitly from the checkout with `pi --extension ./extensions/gentle-shell.ts --extension ./dev/local-opencode-go-usage.ts` instead. No install or settings change is needed. Omit the adapter flag to turn it off.

Use an `opencode-go` session model or route a role in the active profile to `opencode-go/<model>`. The existing Shell refresh shows the reading in **PROFILE → QUOTAS** (or `/gentle:usage`). The adapter uses the key Pi already resolves for `opencode-go`; it does not read credentials directly or accept an alternate URL. It sends that key only as a bearer header to `https://opencode.ai/inference/go/v1/usage`, refuses redirects, and does not log or store the key or raw response.

The [OpenCode Go usage endpoint](https://opencode.ai/docs/console/go#usage) reports shared 5-hour, weekly, and monthly plan allowances, not per-model quotas, billing balances, or Extra Usage capacity. A full window is advisory: it never changes routing or puts models on cooldown. Runtime failures still drive the usual fallback policy. Missing credentials, HTTP errors (including 401/403), and incomplete or invalid responses supply no new reading; Shell may show its last good snapshot. The source does not query OpenCode Zen or CPAMC.
