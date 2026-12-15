import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { createNekoStartupHeader, prepareNekoStartup } from '../../lib/neko-startup/neko-startup.ts';

// Manual checkout preview only; the shipped startup-banner owns normal startup.
export default function nekoStartup(pi: ExtensionAPI) {
  pi.on('session_start', async (_event, ctx) => {
    if (!ctx.hasUI || ctx.mode !== 'tui') return;
    const snapshot = await prepareNekoStartup(pi, ctx);
    ctx.ui.setHeader((tui) => createNekoStartupHeader(tui, snapshot));
  });
}
