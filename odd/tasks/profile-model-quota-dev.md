# Development-only PROFILE quotas
Base: local `develop` at `230a9f40d`, feature branch `feat/profile-model-quota-dev`.
Delivery: local only, no push; forecast under 400 authored lines for T1.

## Specs
- S1: “quiero q hagamso una extension, o usemos la q teniemos de usage, o revisa en joker-pi a ver q extension usa, talvez la podemos usar aca tamb, asi nos da la cuota de los modelos. eso lo podriamoc conectar a nuetsro prof. pero eso solo seria para nosotros, asi q sacamos una rama solo de develop”
- S2: “es q uso cpamc o cpn no me acuerdo como lo llamabamos, y tamb opencode por api”
- S3: “me gustaria incluirlos”
- S4: “http://127.0.0.1:9317/ estan aca”

## Tasks
- [x] T1 — S1–S3: Opt-in OpenCode Go usage source for PROFILE; independent re-verify PASS (80 focused + 1 PROFILE). Risk: item 2 (API credential handling). Commit: b2e8a6d84 (local, no push).
- [x] T2 — S1–S4: Safe CPAMC quota integration using a verified source; publisher seam passes mocked checks; bridge focused/COMPOSED pass; independent T2 verification blocked by verifier quota (429). Risk: item 2 (event sanitization and management credential isolation). Commit: b2e8a6d84 (local, no push).

## Log
- L1. quiero q hagamso una extension, o usemos la q teniemos de usage, o revisa en joker-pi a ver q extension usa, talvez la podemos usar aca tamb, asi nos da la cuota de los modelos. eso lo podriamoc conectar a nuetsro prof. pero eso solo seria para nosotros, asi q sacamos una rama solo de develop
- L2. es q uso cpamc o cpn no me acuerdo como lo llamabamos, y tamb opencode por api
- L3. me gustaria incluirlos
- L4. http://127.0.0.1:9317/ estan aca
- L5. Develop worktree created and registered locally; public HTTP root answered 200; baseline 65 usage/profile-card tests passed. Exploration confirmed `opencode-go` and `cpamc`. OpenCode Go has a documented shared-allowance endpoint. The existing external CPAMC usage extension owns management access; no authoritative inference-key quota source was confirmed.
- L6. The Go adapter must live under `dev/`, outside Pi's package extension auto-discovery. Worker resumed with corrected allowed surfaces; no source writes in its first run.
- L7. CPAMC follow-up: the existing `fetchUsage` performs management calls and also reads Go, so do not use it as Gentle's scheduled fetch. To display upstream windows without taking credentials or guessing model/account binding, publish verified, sanitized data only after the external `/usage` reader's explicit refresh. Permission for external source edits requested.
- L8. User selected “Sí, conectar mi /usage local” for the exact `/home/cinlodev/Projects/cinlo-dotfiles/pi/extensions/cpamc-usage/index.ts` and `src/api.ts` files. Git inspection confirmed that extension directory had no changes. No authorization to commit or publish dotfiles.
- L9. T1 worker RED 75 pass / 4 fail, GREEN 79/79, PROFILE RED 0/1, GREEN 1/1. Parent corrected TypeScript Header iteration and reran both GREEN. With linked repo dependencies, typecheck had 27 identical diagnostics on base and candidate (both exit 1). Independent verifier passed opt-in and fallback behavior; scratch could not load Pi deps for the adapter/PROFILE tests, so proof is partial. Repository suite: 12,603 passed, 104 skipped, 1 failed (existing session-profile-v1-compat startup-none pin assertion, confirmed on clean develop with the same stage environment). Provider contract and runtime harness passed.
- L10. T2 external publisher verified on fake transport via the existing `/usage --text` command: RED 0/1 (no event), GREEN 1/1 (genuine 0/100, no raw identifiers or new requests, invalid-only sample leaves prior event intact). Event `local-cpamc:verified-quota/v1`, payload `{schema: 'local-cpamc.verified-quota/v1', fetchedAt, windows: [{upstream, label, seconds, usedPercent, resetAt}]}`. `upstream` is `codex` or `antigravity`; recognized labels and durations are `5h/18000`, `week/604800`, `window/0` respectively. Reset is epoch ms. `CLIPROXYAPI_BASE_URL` is unset in this shell, so for the supplied address use an explicit per-launch override rather than change the reader's default.
- L12. Parent fixed new `dev/local-cpamc-usage.ts` TS2322 by narrowing `seconds` to number; typecheck back to 27 diagnostics identical to clean-develop baseline (both exit 1, installed Pi 1.5.2 vs lockfile 1.8.0). Integrated focused set 82/82 pass; PROFILE Go+CPAMC pair 2/2 pass; `git diff --check` clean. Full suite: unit-tests 1 fail (pre-existing startup-none pin, also fails on clean develop), provider-contract PASS, runtime-harness PASS. Independent T2 verifier could not run: provider quota 429 (resets ~55 min); no findings, proof missing. No commits, no push, no live proxy calls.
- L11. T2 worker focused RED 26 passed / 3 failed, GREEN 29/29; PROFILE RED 0/1 and GREEN 1/1. Parent connected the actual external publisher and the actual bridge on one mocked Pi event bus: 1/1 pass, upstream rows reached the source intact without exposing account fields or generating new calls; an invalid-only subsequent read preserved the previous snapshot. The combined checks, final typecheck comparison, and independent T2 verification were launched.
- L13. Independent T2 re-verify PASS (mxfu9and-8-w5h2): scratch work+baseline 230a9f40d, focused 29/29, PROFILE CPAMC 1/1, diff-check clean; publisher inspected post-/usage only, sanitized windows, no keys/accounts; opt-in, cache-only, advisory, no extra proxy calls. No blockers.
- L14. Independent T1 re-verify PASS (mxfuasiq-9-knsa): 80/80 focused, PROFILE Go 1/1, diff-check clean; key only in Authorization header, redirect error, no logging. Both T1 and T2 verified; single feature commit follows (shared advisory set + composed tests make split artificial; ~525 authored lines for both providers requested together).
- L15. Committed b2e8a6d84 locally on feat/profile-model-quota-dev (10 files, 526 insertions). No push. External cinlo-dotfiles /usage publisher edits remain uncommitted by design.
