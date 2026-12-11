# View local provider quotas in Pi

From this checkout, open Pi with just Gentle Shell and the opt-in local quota extension:

```sh
pi --no-extensions -e ./extensions/gentle-shell.ts -e ./dev/local-provider-quotas.ts
```

Use fullscreen in a terminal at least 140 columns wide. If the **PROF** tab is hidden, open `/gentle:customize` and choose **Layout → Tabs: shown → Configure tabs → PROFILE: on**. The preview does not change these preferences for you.

## CPAMC demo (no credentials required)

Run `/local-quotas-preview`, then open **PROF → QUOTAS** in the Gentle Shell sidebar. The `cpamc · Demo (sample data)` rows appear in the same card below any visible live quota rows. The example shows 28% for `Sample 5h` and 61% for `Sample week`. You do not need to select a CPAMC model or profile role, configure an account, or supply a management key.

The CPAMC values are fixed examples, not account quotas or proof of a CPAMC integration. The command does not contact CPAMC, look up its credentials, change routing, or persist the preview. The sample is only in PROFILE; it is not added to `/gentle:usage`.

## Real local Codex and Antigravity (Gemini) quotas

With a trusted EasyCLIProxyAPI instance exposing the v8 management API at `http://127.0.0.1:8317`, no key setup is needed. When `CLIPROXYAPI_MANAGEMENT_KEY` is not set, the refresh reads the plaintext core management key that EasyCLIProxyAPI keeps as the top-level `management-secret-key` in `~/.config/ecpa-web/config.toml`. The key shown in the WebUI (`$2a$…`) is only its hash and does not work; hashed values in that file are ignored. To use a different core, set `CLIPROXYAPI_MANAGEMENT_KEY` in the environment of the process that launches Pi; it takes precedence. Do not paste the key into Pi, a command argument, or the shell history. Start Pi with the extension command above.

Run `/local-quotas-refresh` (no arguments), then open **PROF → QUOTAS**. One refresh lists the core's credentials once and reads both providers. `Codex` and `Antigravity` sections appear below any official quota rows and the separate demo, if enabled. Each account is headed by the part of its email before the `@` (for example `pelusa`), with its windows indented below:

```
Antigravity · partial · just now  % left
pelusa
  Gemini 5h   ▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰  98% 4h 46m
  Gemini week ▰▰▱▱▱▱▱▱▱▱▱▱▱▱▱▱  12% 1d 16h
```

The bar and percent show what is **left**: a full bar means plenty of quota. The percent turns yellow at 20% left or less and red at 5% or less. The reset time sits on the right edge. The account name is shown only on screen; it is not logged or saved. An account whose email part is not a plain short name is shown by position (`#2`) instead.

**Only accounts your models use.** When Pi has models served by the local core (any provider whose base URL is `127.0.0.1:8317`, such as `ecpa`), the refresh asks the core which model ids each credential serves (`/v8/management/credentials/models`) and keeps a credential only when one of Pi's models uses its prefix (`pelusa/gemini-4-hydrogen` serves `pelusa/gemini-4-hydrogen-high`). For Antigravity, only the model groups in use are shown, so an account used only for Gemini shows no `Claude/GPT` rows. Credentials without a prefix, and prefixes Pi has no model for, are hidden; hiding them does not mark the result partial. If the core cannot list a credential's models, that account is shown in full rather than hidden. Without any local-core model in Pi, every eligible account is shown.

Antigravity rows show the remaining share Google reports per model family: `Gemini` (Gemini models) and `Claude/GPT` (Claude and GPT models through Antigravity), each with its 5-hour and weekly window. The refresh reads enabled Antigravity OAuth credentials that carry a project id, at most sixteen, in parallel. Accounts that Google rejects (for example "Verify your account to continue") or that return no recognized window are omitted and mark the result **partial**. Unknown model groups are ignored. Gemini API keys and Gemini CLI credentials are not read.

Codex details: This works with an `ecpa` model or any other model. It shows only recognized 5-hour and weekly windows from enabled Codex credentials that the management listing identifies as OAuth. Entries without enough metadata to establish eligibility are skipped. The refresh checks at most eight eligible credentials serially. The results are marked **partial** if an eligible credential or a reported supported window is omitted. An absent optional window does not make a result partial. If no usable reading is returned, Pi reports the failure and keeps the previous display, if any; it never fills in sample data.

The extension contacts the management API only on explicit refresh. It sends the management key only to the fixed loopback address, follows no redirects, and does not display, log, or save the key or relay payloads. It does not read OAuth tokens: the local core supplies the OAuth authorization for a fixed Codex usage request. The core, not the extension, controls upstream redirects and OAuth behavior. Only use this with a local core you trust. Other providers (Claude, Kimi and others) are not supported by this refresh. The results live only in the current Pi runtime and do not enter `/gentle:usage`, quota warnings, or routing. Tests use simulated responses. The workflow was checked once against a live EasyCLIProxyAPI v0.3.133 instance (core 8.1.x).

## OpenCode Go

The local extension also loads the existing OpenCode Go adapter. With an already configured OpenCode Go model or profile role in scope, `/gentle:usage` can show its real Go quotas. The Go adapter uses Pi's existing OpenCode Go credential, when available, with `https://opencode.ai/inference/go/v1/usage`. This is independent of the CPAMC sample command.
