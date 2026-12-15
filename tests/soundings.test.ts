import { describe, expect, it } from "vitest";
import piSoundingsExtension, { SOUNDINGS_PROTOCOL_VERSION } from "../src/index.ts";

describe("pi-soundings scaffold", () => {
  it("exports protocol v1 and registers /soundings command", () => {
    expect(SOUNDINGS_PROTOCOL_VERSION).toBe(1);
    const registered: string[] = [];
    piSoundingsExtension({
      registerCommand(name: string) {
        registered.push(name);
      },
    } as never);
    expect(registered).toEqual(["soundings"]);
  });
});
