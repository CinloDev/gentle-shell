# Neko Center Stage (personal opt-in)

This is an unshipped Pi extension for the `local/neko-startup-design` checkout. It replaces the startup header for an explicitly opted-in session, not the editor or the Gentle Shell launcher. The original Neko-pi frame is static; shorter or narrower terminals show a smaller rendering of that same frame, and very small terminals keep only the session summary. The summary describes startup; its branch/model/profile are not a live status bar.

## Launch without changing your normal setup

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

3. In fullscreen, click **Startup details** below Neko to show or hide the session and resource lists. If the list is long, scroll with the mouse wheel inside it. This row has no keyboard shortcut and isn't shown in regular mode. For Pi's own startup resource listing, add `--verbose`; it overrides `quietStartup`. Duplicate-skill diagnostics, package updates, and existing profile or quota notices remain owned by Pi or their original extensions. This extension doesn't generate or fetch any of them.

To stop opting in, start your normal Pi or Gentle Shell command as before. No registration, global environment changes, or changes to the normal agent directory are required.

## Focused checks

```sh
node --test dev/neko-startup/startup.test.mjs
```

The original frame comes from `CAT_ANIM_FRAMES[0]` in the personal Neko-pi extension. `frame-zero.ts` keeps its ANSI artwork without importing the local animation module or reading the user's home at startup. The rest of the header uses the named colors from `design/system.md`, terminal cell spacing, and the terminal's configured monospace font. The native editor and footer retain Pi's own theme.
