# Preview local provider quotas in Pi

From this checkout, open Pi with just Gentle Shell and the local preview extension:

```sh
pi --no-extensions -e ./extensions/gentle-shell.ts -e ./dev/local-provider-quotas.ts
```

Use fullscreen in a terminal at least 140 columns wide. If the **PROF** tab is hidden, open `/gentle:customize` and choose **Layout → Tabs: shown → Configure tabs → PROFILE: on**. The preview does not change these preferences for you.

Run `/local-quotas-preview`, then open **PROF → QUOTAS** in the Gentle Shell sidebar. The `cpamc · Demo (sample data)` rows appear in the same card below any visible live quota rows. The example shows 28% for `Sample 5h` and 61% for `Sample week`. You do not need to select a CPAMC model or profile role, configure an account, or supply a management key.

The CPAMC values are fixed examples, not account quotas or proof of a CPAMC integration. The command does not contact CPAMC, look up its credentials, change routing, or persist the preview. The sample is only in PROFILE; it is not added to `/gentle:usage`.

The local extension also loads the existing OpenCode Go adapter. With an already configured OpenCode Go model or profile role in scope, `/gentle:usage` can show its real Go quotas. The Go adapter uses Pi's existing OpenCode Go credential, when available, with `https://opencode.ai/inference/go/v1/usage`. This is independent of the CPAMC sample command.
