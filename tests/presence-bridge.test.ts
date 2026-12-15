import { describe, expect, it } from "vitest";
import { PresenceBridge, parseBearingsTurnEvent } from "../src/index.ts";

describe("PresenceBridge", () => {
  it("parses valid pi:bearings:turn protocol:1 events and rejects mismatched sessions", () => {
    const bridge = new PresenceBridge({ awayFastPathMs: 900_000 });

    expect(parseBearingsTurnEvent(null)).toBeNull();
    expect(parseBearingsTurnEvent({ protocol: 2 })).toBeNull();

    const ignored = bridge.observeTurnEvent(
      {
        protocol: 1,
        source: "pi-bearings",
        sessionId: "other-sess",
        triggerSource: "peer_wake",
        humanIdleMs: 1_800_000,
        paneAttached: false,
        terminalFocused: false,
        timestamp: 1000,
      },
      "my-sess",
    );
    expect(ignored).toBeNull();
    expect(bridge.getLatestSnapshot()).toBeNull();

    const accepted = bridge.observeTurnEvent(
      {
        protocol: 1,
        source: "pi-bearings",
        sessionId: "my-sess",
        triggerSource: "human_interactive",
        humanIdleMs: 2_000,
        paneAttached: true,
        terminalFocused: true,
        timestamp: 2000,
      },
      "my-sess",
    );
    expect(accepted?.humanIdleMs).toBe(2_000);
    expect(bridge.assess({ hasUI: true, sessionId: "my-sess" }).away).toBe(false);
  });

  it("fast-paths when paneAttached === false, humanIdleMs >= threshold, background === true, or !hasUI", () => {
    const bridge = new PresenceBridge({ awayFastPathMs: 900_000 });

    // Background override
    expect(bridge.assess({ hasUI: true, background: true }).away).toBe(true);

    // Non-interactive
    expect(bridge.assess({ hasUI: false }).away).toBe(true);

    // Detached pane via pi:bearings:turn
    bridge.observeTurnEvent({
      protocol: 1,
      source: "pi-bearings",
      triggerSource: "human_interactive",
      humanIdleMs: 1_000,
      paneAttached: false,
      terminalFocused: false,
      timestamp: 3000,
    });
    const detached = bridge.assess({ hasUI: true });
    expect(detached.away).toBe(true);
    expect(detached.reason).toContain("pane detached");

    // Attached pane, but human idle >= 15m
    bridge.observeTurnEvent({
      protocol: 1,
      source: "pi-bearings",
      triggerSource: "peer_wake",
      humanIdleMs: 900_000,
      paneAttached: true,
      terminalFocused: false,
      timestamp: 4000,
    });
    const idle = bridge.assess({ hasUI: true });
    expect(idle.away).toBe(true);
    expect(idle.reason).toContain("human idle");
  });
});
