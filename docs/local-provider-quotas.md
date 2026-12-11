# View local provider quotas in Pi

From this checkout, open Pi with just Gentle Shell and the opt-in local quota extension:

```sh
pi --no-extensions -e ./extensions/gentle-shell.ts -e ./dev/local-provider-quotas.ts
```

Use fullscreen in a terminal at least 140 columns wide. If the **PROF** tab is hidden, open `/gentle:customize` and choose **Layout → Tabs: shown → Configure tabs → PROFILE: on**. The preview does not change these preferences for you.

## CPAMC demo (no credentials required)

Run `/local-quotas-preview`, then open **PROF → QUOTAS** in the Gentle Shell sidebar. The `cpamc · Demo (sample data)` rows appear in the same card below any visible live quota rows. The example shows 28% for `Sample 5h` and 61% for `Sample week`. You do not need to select a CPAMC model or profile role, configure an account, or supply a management key.

The CPAMC values are fixed examples, not account quotas or proof of a CPAMC integration. The command does not contact CPAMC, look up its credentials, change routing, or persist the preview. The sample is only in PROFILE; it is not added to `/gentle:usage`.

## Real local Codex OAuth quotas

With a trusted EasyCLIProxyAPI instance exposing the v8 management API at `http://127.0.0.1:8317`, supply a valid `CLIPROXYAPI_MANAGEMENT_KEY` in the environment of the process that launches Pi. Use a private launcher or your usual secret injection method; do not paste the key into Pi, a command argument, or the shell history. Start Pi with the extension command above.

Run `/local-quotas-refresh` (no arguments), then open **PROF → QUOTAS**. `Local Codex · real` appears below any official quota rows and the separate demo, if enabled. This works with an `ecpa` model or any other model. It shows only recognized 5-hour and weekly windows from enabled Codex credentials that the management listing identifies as OAuth. Entries without enough metadata to establish eligibility are skipped. Multiple results have anonymous numbers for that refresh, not account identifiers or model bindings. The refresh checks at most eight eligible credentials serially. The results are marked **partial** if an eligible credential or a reported supported window is omitted. An absent optional window does not make a result partial. If no usable reading is returned, Pi reports the failure and keeps the previous display, if any; it never fills in sample data.

The extension contacts the management API only on explicit refresh. It sends the management key only to the fixed loopback address, follows no redirects, and does not display, log, or save the key or relay payloads. It does not read OAuth tokens: the local core supplies the OAuth authorization for a fixed Codex usage request. The core, not the extension, controls upstream redirects and OAuth behavior. Only use this with a local core you trust. Antigravity and other providers are not supported by this refresh. The results live only in the current Pi runtime and do not enter `/gentle:usage`, quota warnings, or routing. Tests use simulated responses; this workflow has not been verified against a live authenticated service.

## OpenCode Go

The local extension also loads the existing OpenCode Go adapter. With an already configured OpenCode Go model or profile role in scope, `/gentle:usage` can show its real Go quotas. The Go adapter uses Pi's existing OpenCode Go credential, when available, with `https://opencode.ai/inference/go/v1/usage`. This is independent of the CPAMC sample command.
