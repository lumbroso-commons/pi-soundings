import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const SOUNDINGS_PROTOCOL_VERSION = 1 as const;

export type SoundingResolutionOrigin = "human" | "reversible_default" | "queued_pending";
export type SoundingStatus = "pending" | "nisi" | "absolute" | "overridden" | "cancelled";

export default function piSoundingsExtension(pi: ExtensionAPI): void {
  pi.registerCommand("soundings", {
    description: "Open the sounding book: review pending questions and provisional (nisi) reversible defaults",
    handler: async (_args, ctx) => {
      const msg = "[pi-soundings v0.1.0] Ask without hanging. Proceed without guessing.";
      if (ctx.hasUI) ctx.ui.notify(msg, "info");
      else console.log(msg);
    },
  });
}
