# View local provider quotas in Pi

From this checkout, open Pi with Gentle AI (the profile owner), Gentle Shell, and the opt-in local quota extension:

```sh
pi --no-extensions -e ./extensions/gentle-ai.ts -e ./extensions/gentle-shell.ts -e ./dev/local-provider-quotas.ts
```

Use fullscreen in a terminal at least 140 columns wide. If the **PROF** tab is hidden, open `/gentle:customize` and choose **Layout → Tabs: shown → Configure tabs → PROFILE: on**. The preview does not change these preferences for you.

## CPAMC demo (no credentials required)

Run `/local-quotas-preview`, then open **PROF → QUOTAS** in the Gentle Shell sidebar. The `cpamc · Demo (sample data)` rows appear in the same card below any visible live quota rows. The example shows a `Sample` group with `5h` at 72% left and `week` at 39% left, in the same style as the local rows below. You do not need to select a CPAMC model or profile role, configure an account, or supply a management key.

The CPAMC values are fixed examples, not account quotas or proof of a CPAMC integration. The command does not contact CPAMC, look up its credentials, change routing, or persist the preview. The sample is only in PROFILE; it is not added to `/gentle:usage`.

## Real local Codex and Antigravity (Gemini) quotas

With a trusted EasyCLIProxyAPI instance exposing the v8 management API at `http://127.0.0.1:8317`, no key setup is needed. When `CLIPROXYAPI_MANAGEMENT_KEY` is not set, the refresh reads the plaintext core management key that EasyCLIProxyAPI keeps as the top-level `management-secret-key` in `~/.config/ecpa-web/config.toml`. The key shown in the WebUI (`$2a$…`) is only its hash and does not work; hashed values in that file are ignored. To use a different core, set `CLIPROXYAPI_MANAGEMENT_KEY` in the environment of the process that launches Pi; it takes precedence. Do not paste the key into Pi, a command argument, or the shell history. Start Pi with the extension command above.

Run `/local-quotas-refresh` (no arguments), then open **PROF → QUOTAS**. One refresh lists the core's credentials once and reads the matching Codex or Antigravity accounts. The local sections appear below any official quota rows and the separate demo, if enabled. Each account is headed by the part of its email before the `@` (for example `pelusa`), with its windows indented below:

```
Codex · just now                    % left
team.01
  5h ▰▰▰▰▰▰▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱  19%
──────────────────────────────────────────
Antigravity · partial · just now    % left
pelusa
  5h   ▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰  98% 4h 46m
  week ▰▰▰▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱  12% 1d 16h
```

Every provider in QUOTAS, including the `/gentle:usage` ones (`opencode-go`, `openai-codex`) and the demo, uses this same layout: a `% left` legend, the limit's group name (`Shared`, `Sample`) on its own row, and its windows (`5h`, `week`, `month`) indented below with wide bars showing what is left. A window's `↳ model, model` line stays under it, and routed providers still show only the models the profile names. Every provider name in QUOTAS (`opencode-go`, `Codex`, `Antigravity`, and so on) is painted in the theme's accent color with the rest of its header muted, and a thin rule separates one provider from the next. The window label (`5h`, `week`) sits right next to its bar, and the bar fills the rest of the row. The bar and percent show what is **left**: a full bar means plenty of quota. The percent turns yellow at 20% left or less and red at 5% or less. The reset time sits on the right edge. The account name is shown only on screen; it is not logged or saved. Each account is headed by its EasyCLIProxyAPI prefix, the name used in routes (for example `pelusa`). Without a single usable prefix it shows the email part before the `@`, and without a plain short one, its position (`#2`).

**Only models in use in this session.** The refresh starts with the live orchestrator (**MODEL**) and explicit agent routes in the active profile. Unused catalog entries and fallback models do not count. No local model in scope means no management request. Switching to a different set of local models hides the old rows; run `/local-quotas-refresh` again for the new scope.

The core reports which model ids each credential serves (`/v8/management/credentials/models`). An exact alias or a variant such as `pelusa/gemini-4-hydrogen-high` can match `pelusa/gemini-4-hydrogen`. If the core cannot verify an account's aliases, it is left out. Shared limits appear once: Codex reports one set of windows per account, and Antigravity reports one per matching family per account. An account used only for Gemini shows no `Claude/GPT` rows.

Antigravity rows show the remaining share Google reports per model family: Gemini models and `Claude/GPT` (Claude and GPT models through Antigravity), each with its 5-hour and weekly window. An account used only for Gemini labels its rows just `5h` and `week`. When an account also shows `Claude/GPT` rows, every row keeps its family name (`Gemini 5h`, `Claude/GPT week`). The refresh reads enabled Antigravity OAuth credentials that carry a project id, at most sixteen, in parallel. Accounts that Google rejects (for example "Verify your account to continue") or that return no recognized window are omitted and mark the result **partial**. Unknown model groups are ignored. Gemini API keys and Gemini CLI credentials are not read.

Codex shows only recognized 5-hour and weekly windows from matching enabled OAuth credentials. The refresh checks at most eight matching credentials serially. An absent optional window does not make a result partial. If the credential listing fails, existing readings remain visible only for the same session and model scope. When the listing succeeds, only accounts verified on that refresh are displayed; sample data is never used as a replacement.

The extension contacts the management API only on explicit refresh. It sends the management key only to the fixed loopback address, follows no redirects, and does not display, log, or save the key or relay payloads. It does not read OAuth tokens: the local core supplies the OAuth authorization for a fixed Codex usage request. The core, not the extension, controls upstream redirects and OAuth behavior. Only use this with a local core you trust. Other providers (Claude, Kimi and others) are not supported by this refresh. The results live only in the current Pi runtime and do not enter `/gentle:usage`, quota warnings, or routing. Tests use simulated responses. The workflow was checked once against a live EasyCLIProxyAPI v0.3.133 instance (core 8.1.x).

## OpenCode Go

The local extension also loads the existing OpenCode Go adapter. With an already configured OpenCode Go model or profile role in scope, `/gentle:usage` can show its real Go quotas. The Go adapter uses Pi's existing OpenCode Go credential, when available, with `https://opencode.ai/inference/go/v1/usage`. This is independent of the CPAMC sample command.
