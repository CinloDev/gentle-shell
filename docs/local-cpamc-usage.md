# Local CPAMC usage in PROFILE

This development-only bridge is off unless explicitly loaded. From the Gentle Shell checkout, set `CPAMC_USAGE_PUBLISHER` to the absolute path of the existing local CPAMC extension that provides `/usage`. Load that publisher and the bridge in the **same Pi launch**:

```sh
CLIPROXYAPI_BASE_URL=http://127.0.0.1:9317 pi \
  --extension "$CPAMC_USAGE_PUBLISHER" \
  --extension ./dev/local-cpamc-usage.ts
```

If Gentle Shell is not already loaded, add it to that same launch:

```sh
CLIPROXYAPI_BASE_URL=http://127.0.0.1:9317 pi \
  --extension ./extensions/gentle-shell.ts \
  --extension "$CPAMC_USAGE_PUBLISHER" \
  --extension ./dev/local-cpamc-usage.ts
```

Use the per-launch URL above rather than the publisher's default. No install or settings change is needed. Omit the bridge flag to stop sharing readings with Gentle Shell.

Use a session model from `cpamc` or route a role in the active profile to `cpamc/<model>`. Run `/usage` deliberately in that Pi instance to refresh the publisher. A verified reading appears under **PROFILE → QUOTAS** for the scoped provider. Shell's own quota refresh can reread the cache, but cannot query CPAMC or make the reading newer. Until the first valid event there is no reading; rejected, empty, or stale events leave the previous reading intact.

Rows show only verified Codex or Antigravity usage windows, not per-model quotas or a proxy-wide balance. Each published window may also carry the validated model ids its account serves (Joker-style account→models mapping, read during the same explicit refresh); the bridge validates and forwards only that binding, and PROFILE paints it as muted secondary text under its own window row. Windows without a binding keep today's rows unchanged, as do the Go shared-allowance windows. No keys, management credentials, account identifiers, or private payload fields are included in the Shell reading. The bridge does not access credentials or the network and adds no polling. Even a 100% row is informational; actual model errors still trigger the usual fallback.
