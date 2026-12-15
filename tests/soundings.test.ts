import fs from "node:fs";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SOUNDINGS_PROTOCOL_VERSION,
  SOUNDINGS_STATUS_KEY,
  SoundingBookStore,
  TakeSoundingParamsSchema,
} from "../src/index.ts";
import { createMockPiHarness, createMockTheme } from "./helpers/mock-pi.ts";

const tempDirs: string[] = [];

function trackHarness(h: ReturnType<typeof createMockPiHarness>) {
  tempDirs.push(h.agentDir);
  return h;
}

afterEach(() => {
  vi.useRealTimers();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("pi-soundings end-to-end", () => {
  it("exports protocol v1, registers take_sounding + /soundings, and uses flat schema with zero anyOf", () => {
    expect(SOUNDINGS_PROTOCOL_VERSION).toBe(1);
    const h = trackHarness(createMockPiHarness());
    expect(h.tools.has("take_sounding")).toBe(true);
    expect(h.commands.has("soundings")).toBe(true);

    const serialized = JSON.stringify(TakeSoundingParamsSchema);
    expect(serialized).not.toContain("anyOf");
    expect(serialized).not.toContain("oneOf");
    expect(serialized).not.toContain("allOf");
  });

  it("queries pi:bearings:query on session_start for load-order independence", async () => {
    const h = trackHarness(createMockPiHarness());
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    const query = h.emittedEvents.find((e) => e.channel === "pi:bearings:query");
    expect(query).toBeDefined();
    expect((query?.data as any).protocol).toBe(1);
    expect((query?.data as any).requester).toBe("pi-soundings");
  });

  it("HARD SAFETY INVARIANT: never auto-defaults reversible: false even when reversible_default_id, away, or background: true are supplied", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // Even if pi-bearings reports detached + 2h idle AND caller mistakenly passed reversible_default_id
    h.emitBus("pi:bearings:turn", {
      protocol: 1,
      source: "pi-bearings",
      sessionId: h.sessionId,
      triggerSource: "peer_wake",
      humanIdleMs: 7_200_000,
      paneAttached: false,
      terminalFocused: false,
      timestamp: 1000,
    });

    const result = await h.executeTakeSounding({
      question: "Push force to main?",
      options: [
        { id: "force", label: "Force push" },
        { id: "abort", label: "Abort push" },
      ],
      reversible: false,
      reversible_default_id: "abort",
      timeout_ms: 100,
      background: true,
    });

    expect(result.details.status).toBe("pending");
    expect(result.details.resolvedBy).toBe("queued_pending");
    expect(result.details.reversible).toBe(false);
    expect(result.details.chosenOptionId).toBeUndefined();
    expect(result.content[0].text).toContain("QUEUED AS PENDING");
    expect(result.content[0].text).toContain("reversible: false");

    // Never emitted pi:soundings:defaulted
    expect(h.emittedEvents.some((e) => e.channel === "pi:soundings:defaulted")).toBe(false);
    expect(h.emittedEvents.some((e) => e.channel === "pi:soundings:asked")).toBe(true);

    // Status pill shows pending item
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe("· soundings: 1 pending");
  });

  it("HARD SAFETY INVARIANT: synchronous reversible: false waits for explicit human answer and never times out to default", async () => {
    vi.useFakeTimers();
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    h.setCustomDriver(async (session) => {
      // Advance far past timeout_ms: must NOT auto-default because reversible === false
      await vi.advanceTimersByTimeAsync(10_000);
      const rendered = session.render(80).join("\n");
      expect(rendered).toContain("irreversible");
      expect(rendered).not.toContain("nisi default in");

      // Human picks option 2 ("Keep data")
      session.sendKey("2");
    });

    const result = await h.executeTakeSounding({
      question: "Delete production database?",
      options: [
        { id: "delete", label: "Delete database" },
        { id: "keep", label: "Keep database" },
      ],
      reversible: false,
      reversible_default_id: "keep",
      timeout_ms: 2_000,
    });

    expect(result.details.status).toBe("absolute");
    expect(result.details.resolvedBy).toBe("human");
    expect(result.details.chosenOptionId).toBe("keep");
    expect(h.emittedEvents.some((e) => e.channel === "pi:soundings:defaulted")).toBe(false);
  });

  it("0ms away fast-path via pi:bearings:turn adopts nisi default with Strike #136/#168 label honesty", async () => {
    let clock = 500_000;
    const h = trackHarness(createMockPiHarness({ now: () => clock, hasUI: true }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // pi-bearings reports human detached & idle
    h.emitBus("pi:bearings:turn", {
      protocol: 1,
      source: "pi-bearings",
      sessionId: h.sessionId,
      triggerSource: "peer_wake",
      humanIdleMs: 1_200_000,
      paneAttached: false,
      terminalFocused: false,
      timestamp: clock,
    });

    const result = await h.executeTakeSounding({
      question: "Which JSON schema validator?",
      options: [
        { id: "zod", label: "Zod" },
        { id: "typebox", label: "TypeBox" },
      ],
      recommended_id: "typebox",
      reversible: true,
      reversible_default_id: "typebox",
      reversal_plan: "Replace schema wrapper in src/schema.ts",
      timeout_ms: 120_000,
    });

    expect(result.details.status).toBe("nisi");
    expect(result.details.resolvedBy).toBe("reversible_default");
    expect(result.details.chosenOptionId).toBe("typebox");
    expect(result.content[0].text).toContain("PROVISIONAL (nisi) DEFAULT ADOPTED — NOT HUMAN APPROVAL");
    expect(result.content[0].text).toContain("resolvedBy: reversible_default");
    expect(result.content[0].text).toContain("Replace schema wrapper in src/schema.ts");

    const defaultedEvt = h.emittedEvents.find((e) => e.channel === "pi:soundings:defaulted");
    expect(defaultedEvt).toBeDefined();
    expect((defaultedEvt?.data as any).status).toBe("nisi");
    expect((defaultedEvt?.data as any).resolvedBy).toBe("reversible_default");
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe("· soundings: 1 nisi");
  });

  it("countdown expiry in live TUI transitions cleanly to nisi provisional state", async () => {
    vi.useFakeTimers();
    let clock = 1_000_000;
    const h = trackHarness(
      createMockPiHarness({ now: () => clock, hasUI: true, mode: "tui" }),
    );
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // Human present
    h.emitBus("pi:bearings:turn", {
      protocol: 1,
      source: "pi-bearings",
      sessionId: h.sessionId,
      triggerSource: "human_interactive",
      humanIdleMs: 3_000,
      paneAttached: true,
      terminalFocused: true,
      timestamp: clock,
    });

    h.setCustomDriver(async (session) => {
      const initial = session.render(80).join("\n");
      expect(initial).toContain("nisi default in 0:03");
      await vi.advanceTimersByTimeAsync(3_100);
    });

    const result = await h.executeTakeSounding({
      question: "Log format?",
      options: [
        { id: "json", label: "JSON lines" },
        { id: "text", label: "Plain text" },
      ],
      reversible: true,
      reversible_default_id: "json",
      reversal_plan: "Toggle format flag in logger config",
      timeout_ms: 3_000,
    });

    expect(result.details.status).toBe("nisi");
    expect(result.details.resolvedBy).toBe("reversible_default");
    expect(result.details.chosenOptionId).toBe("json");
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe("· soundings: 1 nisi");
  });

  it("human selection with attached note via 'n' key resolves as human absolute and pauses countdown while typing", async () => {
    vi.useFakeTimers();
    let clock = 2_000_000;
    const h = trackHarness(
      createMockPiHarness({ now: () => clock, hasUI: true, mode: "tui" }),
    );
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    h.setCustomDriver(async (session) => {
      // Enter note mode and let 5s pass (> 2s timeout): countdown must pause during note typing
      session.sendKey("n");
      await vi.advanceTimersByTimeAsync(5_000);
      session.typeText("Keep latency minimal");
      session.sendKey("\r"); // Editor submit -> saves note and exits note mode
      // Move to option 1 and confirm
      session.sendKey("1");
    });

    const result = await h.executeTakeSounding({
      question: "Transport layer?",
      options: [
        { id: "unix", label: "Unix socket" },
        { id: "http", label: "Local HTTP" },
      ],
      reversible: true,
      reversible_default_id: "http",
      timeout_ms: 2_000,
    });

    expect(result.details.status).toBe("absolute");
    expect(result.details.resolvedBy).toBe("human");
    expect(result.details.chosenOptionId).toBe("unix");
    expect(result.details.note).toBe("Keep latency minimal");
    expect(result.content[0].text).toContain("resolvedBy: human");
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBeUndefined();
  });

  it("/soundings review tray batch-ratifies and overrides nisi defaults with notes and triggers followUp for overrides/answers", async () => {
    let clock = 3_000_000;
    const h = trackHarness(
      createMockPiHarness({ now: () => clock, hasUI: true, mode: "tui" }),
    );
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // Create 1 pending (irreversible, background) and 2 nisi (away fast-path) soundings
    h.emitBus("pi:bearings:turn", {
      protocol: 1,
      source: "pi-bearings",
      sessionId: h.sessionId,
      triggerSource: "peer_wake",
      humanIdleMs: 2_000_000,
      paneAttached: false,
      terminalFocused: false,
      timestamp: clock,
    });

    const rPending = await h.executeTakeSounding({
      question: "Target deploy environment?",
      options: [
        { id: "staging", label: "Staging" },
        { id: "prod", label: "Production" },
      ],
      reversible: false,
      background: true,
    });

    const rNisiRatify = await h.executeTakeSounding({
      question: "Lint rule severity?",
      options: [
        { id: "warn", label: "Warning" },
        { id: "error", label: "Error" },
      ],
      reversible: true,
      reversible_default_id: "warn",
      reversal_plan: "Flip rule in eslint config",
    });

    const rNisiOverride = await h.executeTakeSounding({
      question: "Storage backend?",
      options: [
        { id: "json", label: "JSON file" },
        { id: "sqlite", label: "SQLite" },
      ],
      reversible: true,
      reversible_default_id: "json",
      reversal_plan: "Migrate records from JSON file to SQLite table",
    });

    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe("· soundings: 1 pending · 2 nisi");

    // Open /soundings tray:
    // Card 1 (pending): pick option 1 ("Staging") -> auto-advances to Card 2
    // Card 2 (nisi): press 'r' to 1-key ratify -> auto-advances to Card 3
    // Card 3 (nisi): press 'n' to attach note, save note, pick option 2 ("SQLite" override) -> auto-advances to Submit
    // Submit tab: press Enter to commit batch
    h.setCustomDriver(async (session) => {
      const card1 = session.render(100).join("\n");
      expect(card1).toContain("Sounding Book");
      expect(card1).toContain("Target deploy environment?");
      session.sendKey("1"); // Answer pending -> Staging

      const card2 = session.render(100).join("\n");
      expect(card2).toContain("Lint rule severity?");
      session.sendKey("r"); // Ratify nisi -> warn

      const card3 = session.render(100).join("\n");
      expect(card3).toContain("Storage backend?");
      session.sendKey("n");
      session.typeText("Need concurrent writes");
      session.sendKey("\r"); // Save note
      session.sendKey("2"); // Override json -> sqlite

      const submitScreen = session.render(100).join("\n");
      expect(submitScreen).toContain("Batch Review Summary");
      expect(submitScreen).toContain("Press Enter to commit 3 disposition(s)");
      session.sendKey("\r");
    });

    await h.runCommand("soundings");

    // Status pill cleared!
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBeUndefined();

    // Verify store states
    const store = new SoundingBookStore({ cwd: h.cwd, agentDir: h.agentDir });
    expect(store.get(rPending.details.soundingId)?.status).toBe("absolute");
    expect(store.get(rPending.details.soundingId)?.chosenOptionId).toBe("staging");
    expect(store.get(rNisiRatify.details.soundingId)?.status).toBe("absolute");
    expect(store.get(rNisiRatify.details.soundingId)?.chosenOptionId).toBe("warn");

    const overridden = store.get(rNisiOverride.details.soundingId)!;
    expect(overridden.status).toBe("overridden");
    expect(overridden.overriddenFromOptionId).toBe("json");
    expect(overridden.chosenOptionId).toBe("sqlite");
    expect(overridden.note).toBe("Need concurrent writes");

    // Verify pi:soundings:answered events emitted for all 3
    const answeredEvents = h.emittedEvents.filter(
      (e) => e.channel === "pi:soundings:answered",
    );
    expect(answeredEvents).toHaveLength(3);
    expect((answeredEvents[1]?.data as any).resolution).toBe("ratified");
    expect((answeredEvents[2]?.data as any).resolution).toBe("overridden");
    expect((answeredEvents[2]?.data as any).previousOptionId).toBe("json");
    expect((answeredEvents[2]?.data as any).reversalPlan).toBe(
      "Migrate records from JSON file to SQLite table",
    );

    // Verify followUp notification delivered to session with reversal plan & note (excluding silent ratify)
    expect(h.sentMessages).toHaveLength(1);
    const followUp = h.sentMessages[0]!;
    expect(followUp.options?.deliverAs).toBe("followUp");
    expect(followUp.options?.triggerTurn).toBe(true);
    expect(String(followUp.message.content)).toContain("ANSWERED");
    expect(String(followUp.message.content)).toContain("OVERRIDDEN");
    expect(String(followUp.message.content)).toContain(
      "Migrate records from JSON file to SQLite table",
    );
    expect(String(followUp.message.content)).toContain("Need concurrent writes");
    expect(String(followUp.message.content)).not.toContain("RATIFIED");
  });

  it("handles programmatic pi:soundings:ask (e.g. from pi-tribune) and /soundings subcommands", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "rpc" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    h.emitBus("pi:soundings:ask", {
      protocol: 1,
      source: "pi-tribune",
      id: "trib-card-1",
      question: "Allow standing authorization for `npm test` in workspace?",
      options: [
        { id: "allow", label: "Allow permanently" },
        { id: "once", label: "Allow once" },
        { id: "deny", label: "Deny" },
      ],
      reversible: false,
      metadata: { kind: "standing_authorization", command: "npm test" },
    });

    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe("· soundings: 1 pending");
    const asked = h.emittedEvents.find((e) => e.channel === "pi:soundings:asked");
    expect((asked?.data as any).requester).toBe("pi-tribune");

    // Check /soundings status and /soundings list
    await h.runCommand("soundings", "status");
    expect(h.notifications.at(-1)?.message).toContain("1 pending");
    await h.runCommand("soundings", "list");
    expect(h.notifications.at(-1)?.message).toContain("trib-card-1");

    // Answer via RPC fallback tray
    h.setSelectImpl(async () => "Allow permanently");
    h.setInputImpl(async () => "Safe local verification command");
    await h.runCommand("soundings");

    const answered = h.emittedEvents.find((e) => e.channel === "pi:soundings:answered");
    expect((answered?.data as any).soundingId).toBe("trib-card-1");
    expect((answered?.data as any).chosenOptionId).toBe("allow");
    expect((answered?.data as any).metadata).toEqual({
      kind: "standing_authorization",
      command: "npm test",
    });

    await h.runCommand("soundings", "clear-resolved");
    expect(h.notifications.at(-1)?.message).toContain("Cleared 1 resolved sounding(s).");
  });

  it("handles cancellation via Esc or AbortSignal cleanly and clears timers/pill", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // Esc cancellation
    h.setCustomDriver(async (session) => {
      session.sendKey("\x1b");
    });

    const escResult = await h.executeTakeSounding({
      question: "Proceed with refactor?",
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
      reversible: true,
      reversible_default_id: "yes",
      timeout_ms: 10_000,
    });

    expect(escResult.details.status).toBe("cancelled");
    expect(escResult.details.resolvedBy).toBe("cancelled");
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBeUndefined();

    // AbortSignal cancellation
    const controller = new AbortController();
    h.setCustomDriver(async () => {
      controller.abort();
    });

    const abortResult = await h.executeTakeSounding(
      {
        question: "Aborted question?",
        options: [{ id: "a", label: "A" }],
        reversible: true,
        reversible_default_id: "a",
        timeout_ms: 10_000,
      },
      controller.signal,
    );

    expect(abortResult.details.status).toBe("cancelled");
    expect(abortResult.details.resolvedBy).toBe("cancelled");
  });

  it("queries pi:bearings:query synchronously inside take_sounding and respects branch switching on session_tree", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));

    // Emulate pi-bearings responding synchronously to pi:bearings:query
    h.pi.events.on("pi:bearings:query", () => {
      h.emitBus("pi:bearings:turn", {
        protocol: 1,
        source: "pi-bearings",
        sessionId: h.sessionId,
        triggerSource: "peer_wake",
        humanIdleMs: 950_000,
        paneAttached: true,
        terminalFocused: false,
        timestamp: 5000,
      });
    });

    h.setBranchState("entry-a2", [
      { id: "entry-root" } as SessionEntry,
      { id: "entry-a2" } as SessionEntry,
    ]);
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    const r = await h.executeTakeSounding({
      question: "Branch A reversible pick?",
      options: [
        { id: "a", label: "Option A" },
        { id: "b", label: "Option B" },
      ],
      reversible: true,
      reversible_default_id: "a",
      timeout_ms: 60_000,
    });
    expect(r.details.status).toBe("nisi");
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe("· soundings: 1 nisi");

    // Switch tree to Branch B (entry-a2 no longer in active branch)
    h.setBranchState("entry-b2", [
      { id: "entry-root" } as SessionEntry,
      { id: "entry-b2" } as SessionEntry,
    ]);
    await h.fire("session_tree", {
      type: "session_tree",
      newLeafId: "entry-b2",
      oldLeafId: "entry-a2",
    });
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBeUndefined();

    // Switch back to Branch A
    h.setBranchState("entry-a2", [
      { id: "entry-root" } as SessionEntry,
      { id: "entry-a2" } as SessionEntry,
    ]);
    await h.fire("session_tree", {
      type: "session_tree",
      newLeafId: "entry-a2",
      oldLeafId: "entry-b2",
    });
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe("· soundings: 1 nisi");
  });

  describe("Regression tests", () => {
    it("real-timer sub-second countdown settles without fake timers or unref exit-13", async () => {
      // Bug: timerId.unref?.() allowed Node to exit with code 13 (unsettled top-level await)
      // and fixed -1000ms ticks ignored sub-second timeouts.
      // Caught by Graphite 4 live dogfooding (2026-12-15).
      const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
      await h.fire("session_start", { type: "session_start", reason: "startup" });

      h.setCustomDriver(async () => {
        // Do not pick anything; let the 40ms real timer expire naturally
      });

      const result = await h.executeTakeSounding({
        question: "Quick real-timer timeout?",
        options: [
          { id: "fast", label: "Fast" },
          { id: "safe", label: "Safe" },
        ],
        reversible: true,
        reversible_default_id: "safe",
        timeout_ms: 40,
      });

      expect(result.details.status).toBe("nisi");
      expect(result.details.chosenOptionId).toBe("safe");
    });

    it("submitting /soundings clears stale humanIdleMs and emits pi:bearings:human-active so immediate follow-up take_sounding opens interactively", async () => {
      // Bug: after 45m absence, submitting /soundings bypassed Pi's input event so pi-bearings
      // kept reporting humanIdleMs = 45m, causing the follow-up take_sounding to fast-path in 0ms
      // right in front of the active human.
      // Caught by Graphite 4 live dogfooding (2026-12-15).
      let clock = 5_000_000;
      const h = trackHarness(
        createMockPiHarness({ now: () => clock, hasUI: true, mode: "tui" }),
      );
      await h.fire("session_start", { type: "session_start", reason: "startup" });

      // Human was away for 45m while a nisi card defaulted
      h.emitBus("pi:bearings:turn", {
        protocol: 1,
        source: "pi-bearings",
        sessionId: h.sessionId,
        triggerSource: "peer_wake",
        humanIdleMs: 2_700_000,
        paneAttached: true,
        terminalFocused: true,
        timestamp: clock,
      });

      const defaulted = await h.executeTakeSounding({
        question: "Compression format?",
        options: [
          { id: "gzip", label: "gzip" },
          { id: "zstd", label: "zstd" },
        ],
        reversible: true,
        reversible_default_id: "gzip",
        reversal_plan: "Recompress output artifacts with zstd",
      });
      expect(defaulted.details.status).toBe("nisi");

      // Human returns and overrides in /soundings
      clock += 1000;
      h.setCustomDriver(async (session) => {
        session.sendKey("2"); // override gzip -> zstd
        session.sendKey("\r"); // Submit
      });
      await h.runCommand("soundings");

      expect(
        h.emittedEvents.some((e) => e.channel === "pi:bearings:human-active"),
      ).toBe(true);
      expect(
        h.emittedEvents.some(
          (e) =>
            e.channel === "pi:bearings:trigger" &&
            (e.data as any).kind === "async_callback",
        ),
      ).toBe(true);

      // Even if pi-bearings hasn't updated its snapshot yet and still echoes 45m,
      // the next take_sounding on the reversal turn MUST open interactively (not 0ms fast-path).
      clock += 50;
      let modalOpened = false;
      h.setCustomDriver(async (session) => {
        modalOpened = true;
        session.sendKey("1");
      });

      const followUpAsk = await h.executeTakeSounding({
        question: "Keep intermediate .gz files during zstd migration?",
        options: [
          { id: "yes", label: "Keep" },
          { id: "no", label: "Delete" },
        ],
        reversible: true,
        reversible_default_id: "yes",
        timeout_ms: 5_000,
      });

      expect(modalOpened).toBe(true);
      expect(followUpAsk.details.resolvedBy).toBe("human");
    });

    it("detached tmux pane (paneAttached: false, hasUI: true) queues reversible: false safely as pending instead of hanging", async () => {
      // Bug: in a detached tmux session, ctx.hasUI is still true; calling take_sounding with
      // reversible: false and no background: true opened an infinite blocking modal.
      // Caught by Graphite 4 live dogfooding (2026-12-15).
      const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
      await h.fire("session_start", { type: "session_start", reason: "startup" });

      h.emitBus("pi:bearings:turn", {
        protocol: 1,
        source: "pi-bearings",
        sessionId: h.sessionId,
        triggerSource: "peer_wake",
        humanIdleMs: 600_000,
        paneAttached: false,
        terminalFocused: false,
        timestamp: 9_000_000,
      });

      let modalOpened = false;
      h.setCustomDriver(async () => {
        modalOpened = true;
      });

      const res = await h.executeTakeSounding({
        question: "Delete legacy production bucket?",
        options: [
          { id: "delete", label: "Delete" },
          { id: "keep", label: "Keep" },
        ],
        reversible: false,
      });

      expect(modalOpened).toBe(false);
      expect(res.details.status).toBe("pending");
      expect(res.details.resolvedBy).toBe("queued_pending");
      expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe("· soundings: 1 pending");
    });

    it("active navigation extends near-expiry countdown and 'd' defers cleanly to /soundings with note", async () => {
      // Bug: pressing ↑/↓ with <2s remaining didn't extend deadline, and there was no defer key ('d')
      // distinct from Esc cancellation.
      // Caught by Graphite 4 live dogfooding (2026-12-15).
      vi.useFakeTimers();
      const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
      await h.fire("session_start", { type: "session_start", reason: "startup" });

      h.setCustomDriver(async (session) => {
        // Advance 1.5s into a 2s timer (0.5s left), then press Down -> extends by 15s
        await vi.advanceTimersByTimeAsync(1_500);
        session.sendKey("\x1b[B"); // Down arrow
        // Advance 4s (would have timed out without extension!)
        await vi.advanceTimersByTimeAsync(4_000);
        // Attach note and press 'd' to defer to /soundings
        session.sendKey("n");
        session.typeText("Need to check staging logs first");
        session.sendKey("\r");
        session.sendKey("d");
      });

      const res = await h.executeTakeSounding({
        question: "Roll back migration?",
        options: [
          { id: "rollback", label: "Rollback" },
          { id: "forward", label: "Fix forward" },
        ],
        reversible: true,
        reversible_default_id: "rollback",
        timeout_ms: 2_000,
      });

      expect(res.details.status).toBe("pending");
      expect(res.details.resolvedBy).toBe("queued_pending");
      expect(res.details.note).toBe("Need to check staging logs first");
      expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe("· soundings: 1 pending");
    });
  });

  it("renders take_sounding tool calls and results cleanly without throwing", () => {
    const h = trackHarness(createMockPiHarness());
    const tool = h.tools.get("take_sounding") as any;
    const theme = createMockTheme();

    const callView = tool.renderCall(
      { question: "Pick backend", reversible: true },
      theme,
      {},
    );
    expect(callView.text).toContain("take_sounding");
    expect(callView.text).toContain("[reversible]");

    const nisiView = tool.renderResult(
      {
        content: [{ type: "text", text: "nisi" }],
        details: {
          soundingId: "snd-1",
          question: "Pick backend",
          status: "nisi",
          resolvedBy: "reversible_default",
          reversible: true,
          chosenOptionLabel: "SQLite",
        },
      },
      { expanded: false, isPartial: false },
      theme,
      {},
    );
    expect(nisiView.text).toContain("nisi SQLite");
  });

  it("Strike #150 UI hygiene: zero seat/personal names or glossy emoji in src/ UI strings", () => {
    const srcFiles = [
      "src/types.ts",
      "src/store.ts",
      "src/presence-bridge.ts",
      "src/tool.ts",
      "src/tray.ts",
      "src/index.ts",
    ];
    const forbidden = /\b(graphite|witness|fathom|mint|lumbroso)\b/i;
    const emojiPattern = /[\u{1F300}-\u{1FAFF}]/u;

    for (const file of srcFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content).not.toMatch(forbidden);
      expect(content).not.toMatch(emojiPattern);
    }
  });
});
