import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LOCAL_QUOTA_PREVIEW_REQUEST } from "../lib/profile-cards.ts";
import installLocalOpenCodeGoUsage from "./local-opencode-go-usage.ts";

export default function installLocalProviderQuotas(pi: ExtensionAPI): void {
	installLocalOpenCodeGoUsage(pi);
	pi.registerCommand("local-quotas-preview", {
		description: "Show CPAMC sample data in PROFILE → QUOTAS (not account quotas).",
		handler: async (_args, ctx) => {
			pi.events.emit(LOCAL_QUOTA_PREVIEW_REQUEST, null);
			if (ctx.hasUI) ctx.ui.notify("Showing CPAMC sample data in PROFILE → QUOTAS. These are not account quotas.", "info");
		},
	});
}
