# Neko startup header

Gentle Shell's stock startup extension shows Neko in fullscreen. **Session details** opens the project path and the full model ID when it differs from the summary. **Inventory** shows the tools and skills counts and, when Pi's startup listing can be folded, opens the original Context, Skills, Prompts, and Extensions sections. Both start closed and open independently. Scroll with the mouse wheel inside a long list. Regular mode still uses the classic header; `--verbose` keeps Pi's original resource listings.

**Warnings** starts closed. Open it to read the original text from warning-only startup diagnostics and extension warnings issued through Pi's startup event. Errors, mixed diagnostic blocks, and runtime notices stay native. When the fullscreen header cannot safely identify and fold a notice, Pi keeps displaying it normally.

**Updates** appears only when Pi reports available package updates. It starts open with Pi's original list and `pi update --extensions` instruction. Click either row to fold it independently. On a shorter terminal, scroll the transcript up if notices push the header out of view.

Successful interactive startup no longer prints a separate profile or model confirmation. Failed or partial application is still reported, as are manual profile changes.

## Optional checkout-only preview

The unshipped adapter in this directory is for previewing the renderer in isolation. Normal Gentle Shell startup does not use it.

1. Choose a separate Pi agent directory and a separate Gentle config directory outside this checkout. Do not use your regular `~/.pi/agent` or the paths used by your normal launcher. In the opt-in Pi directory's `settings.json`, set the following, using the absolute path to this checkout:

   ```json
   {
     "quietStartup": true,
     "packages": [
       {
         "source": "/absolute/path/to/gentle-shell",
         "extensions": ["!extensions/startup-banner.ts"]
       }
     ]
   }
   ```

   This keeps the other Gentle Shell extensions and package resources available while excluding its stock header. Merge with any settings you want **in the separate directory only**. Do not load another copy of Gentle Shell or `neko-banner.ts` in that setup; do not pass `-e <checkout>` (it bypasses the package filter). Check that project-level Pi settings don't load another header or override `quietStartup`. On a fresh agent directory, Gentle Shell may ask about Pi's duplicate built-in `codemode`. That is its normal setup prompt; decide there for the opt-in settings only. If your normal setup already uses Gentle Shell's `codemode`, the equivalent setting in the opt-in `settings.json` is `"extensions": ["-builtin:codemode"]`.

2. From the project you want to open, run this with shell-local paths pointing to your chosen directories. Use Pi directly, not the Gentle Shell launcher, which owns its own directory selection and provisioning:

   ```sh
   checkout=/absolute/path/to/gentle-shell
   neko_agent=/absolute/path/to/neko-agent
   neko_config=/absolute/path/to/neko-gentle-config
   PI_CODING_AGENT_DIR="$neko_agent" GENTLE_PI_AGENT_HOME="$neko_agent" \
     GENTLE_PI_CONFIG_HOME="$neko_config" \
     node "$checkout/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js" \
     --tui-mode fullscreen -e "$checkout/dev/neko-startup/neko-startup.ts"
   ```

   This invocation uses the Pi already available in this checkout (verified with Pi 1.5.2); it doesn't install anything. Configure model access and any profiles you need separately through their usual controls in the opt-in setup. With no model or profile configured, the header shows `model unavailable` and omits the profile. The alternate directories keep your normal settings intact. Other loaded extensions and Pi still have their usual project trust, startup and persistence behavior in the opted-in project. Start from a normal terminal, not an inherited agent/subagent shell.

3. In fullscreen, click **Session details** or **Inventory** below Neko. The standalone preview has no stock resource listing with `quietStartup`, so its Inventory shows the available context, templates, skills, and tools from the extension API instead. Neither row has a keyboard shortcut. For Pi's own startup resource listing, add `--verbose`; it overrides `quietStartup`. The preview doesn't intercept warnings, package updates, or profile or quota notices.

To stop opting in, start your normal Pi or Gentle Shell command as before. No registration, global environment changes, or changes to the normal agent directory are required.

## Focused checks

```sh
node --test dev/neko-startup/startup.test.mjs tests/startup-banner.test.ts
```

The original frame comes from `CAT_ANIM_FRAMES[0]` in the personal Neko-pi extension. `lib/neko-startup/frame-zero.ts` ships the ANSI artwork without importing the local animation module. The rest of the header uses the named colors from `design/system.md`, terminal cell spacing, and the terminal's configured monospace font. The native editor and footer retain Pi's own theme.
