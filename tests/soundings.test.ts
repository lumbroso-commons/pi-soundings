import fs from "node:fs";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SOUNDINGS_CUSTOM_OPTION_ID,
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

    // Status pill shows pending item with snippet
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
      '[soundings: 1 pending ("Push force to main?")]',
    );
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
    expect((defaultedEvt?.data as any).question).toBe("Which JSON schema validator?");
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
      '[soundings: 1 nisi ("Which JSON schema validat…")]',
    );
    expect(h.notifications.at(-1)?.type).toBe("warning");
    expect(h.notifications.at(-1)?.message).toContain("provisional (nisi)");
    expect(h.notifications.at(-1)?.message).toContain("TypeBox");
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
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
      '[soundings: 1 nisi ("Log format?")]',
    );
    expect(h.notifications.at(-1)?.type).toBe("warning");
    expect(h.notifications.at(-1)?.message).toContain("Countdown expired");
    expect(h.notifications.at(-1)?.message).toContain("JSON lines");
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

    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
      '[soundings: 1 pending · 2 nisi (last: "Storage backend?")]',
    );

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

    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
      '[soundings: 1 pending ([Oversight · pi-tribune] "Allow standing authorizat…")]',
    );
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
    expect((answered?.data as any).note).toBe("Safe local verification command");
    expect((answered?.data as any).metadata).toEqual({
      kind: "standing_authorization",
      command: "npm test",
    });

    // Accepts snake_case fields mirroring TakeSoundingParamsSchema on pi:soundings:ask
    h.emitBus("pi:soundings:ask", {
      protocol: 1,
      source: "pi-tribune",
      id: "trib-card-snake",
      question: "Allow snake_case fields?",
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
      recommended_id: "yes",
      reversible: true,
      reversible_default_id: "yes",
      reversal_plan: "Revert setting",
      timeout_ms: 45_000,
      allow_other: false,
      enable_note: false,
    });
    const askedSnake = h.emittedEvents
      .filter((e) => e.channel === "pi:soundings:asked")
      .at(-1)?.data as any;
    expect(askedSnake.soundingId).toBe("trib-card-snake");
    expect(askedSnake.reversibleDefaultId).toBe("yes");
    expect(askedSnake.allowOther).toBe(false);
    expect(askedSnake.enableNote).toBe(false);
    const snakeStore = new SoundingBookStore({ cwd: h.cwd, agentDir: h.agentDir });
    const snakeRec = snakeStore.get("trib-card-snake")!;
    expect(snakeRec.recommendedId).toBe("yes");
    expect(snakeRec.reversibleDefaultId).toBe("yes");
    expect(snakeRec.reversalPlan).toBe("Revert setting");
    expect(snakeRec.timeoutMs).toBe(45_000);
    expect(snakeRec.allowOther).toBe(false);
    expect(snakeRec.enableNote).toBe(false);

    // Clear resolved + cancel pending snake card
    snakeStore.cancel("trib-card-snake");
    await h.runCommand("soundings", "clear-resolved");
    expect(h.notifications.at(-1)?.message).toContain("Cleared 2 resolved sounding(s).");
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
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
      '[soundings: 1 nisi ("Branch A reversible pick?")]',
    );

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
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
      '[soundings: 1 nisi ("Branch A reversible pick?")]',
    );
  });

  it("ADR-0002 QST-OTHER-ESCAPE-HATCH: offers '0. Other' by default in take_sounding & /soundings and honors allow_other: false / enable_note: false", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // 1. Custom answer via 'o' hotkey in take_sounding
    h.setCustomDriver(async (session) => {
      const rendered = session.render(90).join("\n");
      expect(rendered).toContain("0. Other — write custom response");
      expect(rendered).toContain("0/o other");
      expect(rendered).toContain("n note");
      session.sendKey("o");
      session.typeText("Use Postgres with pgvector instead");
      session.sendKey("\r");
    });

    const customPick = await h.executeTakeSounding({
      question: "Vector store backend?",
      options: [
        { id: "qdrant", label: "Qdrant" },
        { id: "pinecone", label: "Pinecone" },
      ],
      reversible: true,
      reversible_default_id: "qdrant",
    });

    expect(customPick.details.status).toBe("absolute");
    expect(customPick.details.resolvedBy).toBe("human");
    expect(customPick.details.chosenOptionId).toBe(SOUNDINGS_CUSTOM_OPTION_ID);
    expect(customPick.details.chosenOptionLabel).toBe("Use Postgres with pgvector instead");
    expect(customPick.details.isCustomAnswer).toBe(true);
    expect(customPick.content[0].text).toContain("isCustomAnswer: true");

    const answeredEvt = h.emittedEvents.find((e) => e.channel === "pi:soundings:answered");
    expect((answeredEvt?.data as any).isCustomAnswer).toBe(true);
    expect((answeredEvt?.data as any).question).toBe("Vector store backend?");

    // 2. Custom 'Other' override inside /soundings tray
    await h.executeTakeSounding({
      question: "Retry backoff strategy?",
      options: [
        { id: "fixed", label: "Fixed 1s" },
        { id: "linear", label: "Linear" },
      ],
      reversible: true,
      reversible_default_id: "fixed",
      reversal_plan: "Swap backoff helper in client.ts",
      background: true,
    });

    h.setCustomDriver(async (session) => {
      const trayScreen = session.render(100).join("\n");
      expect(trayScreen).toContain("0. Other — write custom response");
      session.sendKey("0");
      session.typeText("Exponential with full jitter");
      session.sendKey("\r"); // Stages custom override & advances to Submit
      session.sendKey("\r"); // Submit batch
    });

    await h.runCommand("soundings");
    expect(h.sentMessages).toHaveLength(1);
    expect(String(h.sentMessages[0]!.message.content)).toContain(
      "Exponential with full jitter",
    );

    // 3. Opting out via allow_other: false and enable_note: false
    h.setCustomDriver(async (session) => {
      const closedBallot = session.render(90).join("\n");
      expect(closedBallot).not.toContain("0. Other — write custom response");
      expect(closedBallot).not.toContain("0/o other");
      expect(closedBallot).not.toContain("n note");
      // Hotkeys 'o' and 'n' are no-ops when disabled
      session.sendKey("o");
      session.sendKey("n");
      session.sendKey("2");
    });

    const closed = await h.executeTakeSounding({
      question: "Approve release?",
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
      reversible: false,
      allow_other: false,
      enable_note: false,
    });
    expect(closed.details.chosenOptionId).toBe("no");
    expect(closed.details.isCustomAnswer).toBeUndefined();
    expect(closed.details.note).toBeUndefined();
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
      expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
        '[soundings: 1 pending ("Delete legacy production…")]',
      );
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
      expect(res.content[0].text).toContain("Human deferred to /soundings");
      expect(res.content[0].text).not.toContain("No reversible default was declared");
      expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
        '[soundings: 1 pending ("Roll back migration?")]',
      );
    });

    it("peer-woken session with stale humanIdleMs (4d) still opens interactively when human is actively typing (lastKeystrokeAgeMs / onTerminalInput), while ignoring synthetic wake bursts", async () => {
      // Bug: pi-bearings humanIdleMs tracks time since last human-authored turn, which can be
      // days old in a peer-woken session even while the human is attached and typing.
      // Caught by Assay 5 live dogfooding (2026-12-15).
      let clock = 10_000_000;
      const h = trackHarness(
        createMockPiHarness({ now: () => clock, hasUI: true, mode: "tui" }),
      );
      await h.fire("session_start", { type: "session_start", reason: "startup" });

      // 1. Stale 4-day humanIdleMs, but pi:bearings:turn carries lastKeystrokeAgeMs: 0 -> present!
      h.emitBus("pi:bearings:turn", {
        protocol: 1,
        source: "pi-bearings",
        sessionId: h.sessionId,
        triggerSource: "peer_wake",
        humanIdleMs: 5688 * 60_000,
        paneAttached: true,
        terminalFocused: true,
        lastKeystrokeAgeMs: 0,
        timestamp: clock,
      });

      let modalOpened = false;
      h.setCustomDriver(async (session) => {
        modalOpened = true;
        session.sendKey("1");
      });

      const res1 = await h.executeTakeSounding({
        question: "Run ADHD dogfood turn?",
        options: [
          { id: "now", label: "Now" },
          { id: "later", label: "Later" },
        ],
        reversible: true,
        reversible_default_id: "now",
        timeout_ms: 5_000,
      });
      expect(modalOpened).toBe(true);
      expect(res1.details.resolvedBy).toBe("human");

      // 2. Live keystroke via onTerminalInput overrides stale humanIdleMs when lastKeystrokeAgeMs is omitted
      clock += 2_000;
      h.sendTerminalInput("abc");
      h.emitBus("pi:bearings:turn", {
        protocol: 1,
        source: "pi-bearings",
        sessionId: h.sessionId,
        triggerSource: "peer_wake",
        humanIdleMs: 5688 * 60_000,
        paneAttached: true,
        terminalFocused: true,
        timestamp: clock,
      });

      let modalOpened2 = false;
      h.setCustomDriver(async (session) => {
        modalOpened2 = true;
        session.sendKey("1");
      });

      const res2 = await h.executeTakeSounding({
        question: "Confirm with local keystroke?",
        options: [{ id: "ok", label: "OK" }],
        reversible: true,
        reversible_default_id: "ok",
        timeout_ms: 5_000,
      });
      expect(modalOpened2).toBe(true);
      expect(res2.details.resolvedBy).toBe("human");

      // 3. Synthetic tmux send-keys wake burst rolled back by input event -> still fast-paths when truly away
      clock += 2_000_000;
      const hAway = trackHarness(
        createMockPiHarness({ now: () => clock, hasUI: true, mode: "tui" }),
      );
      await hAway.fire("session_start", { type: "session_start", reason: "startup" });
      hAway.sendTerminalInput("[wake from peer]");
      await hAway.fire("input", {
        type: "input",
        source: "interactive",
        text: "[wake from peer] check inbox",
      });
      hAway.emitBus("pi:bearings:turn", {
        protocol: 1,
        source: "pi-bearings",
        sessionId: hAway.sessionId,
        triggerSource: "peer_wake",
        humanIdleMs: 3_600_000,
        paneAttached: true,
        terminalFocused: false,
        timestamp: clock,
      });

      let awayModalOpened = false;
      hAway.setCustomDriver(async () => {
        awayModalOpened = true;
      });
      const res3 = await hAway.executeTakeSounding({
        question: "Away fast-path after wake?",
        options: [{ id: "def", label: "Default" }],
        reversible: true,
        reversible_default_id: "def",
      });
      expect(awayModalOpened).toBe(false);
      expect(res3.details.status).toBe("nisi");
    });

    it("erasing a staged or prior note in /soundings clears it from Submit summary, store, event, and followUp", async () => {
      // Bug: staging an option snapshotted note into disposition; erasing note later left stale
      // note in disposition and store.answer().
      // Caught by Transit 6.3 review (2026-12-15).
      const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
      await h.fire("session_start", { type: "session_start", reason: "startup" });

      const pending = await h.executeTakeSounding({
        question: "Which report?",
        options: [
          { id: "summary", label: "Summary" },
          { id: "full", label: "Full" },
        ],
        reversible: false,
        background: true,
      });

      const nisiCard = await h.executeTakeSounding({
        question: "Pre-noted nisi?",
        options: [{ id: "keep", label: "Keep" }],
        reversible: true,
        reversible_default_id: "keep",
        background: true,
      });
      const store = new SoundingBookStore({ cwd: h.cwd, agentDir: h.agentDir });
      store.attachNote(nisiCard.details.soundingId, "Old note");

      h.setCustomDriver(async (session) => {
        // Card 1: attach "Draft", pick Summary (advances to Card 2), go Left, erase note, Tab to Submit
        session.sendKey("n");
        session.typeText("Draft");
        session.sendKey("\r");
        session.sendKey("1"); // stages Summary & advances to Card 2
        session.sendKey("\x1b[D"); // Left -> back to Card 1
        session.sendKey("n");
        for (let i = 0; i < 5; i++) session.sendKey("\x7f"); // backspace "Draft"
        session.sendKey("\r");
        session.sendKey("\t"); // Tab -> Card 2

        // Card 2: clear pre-existing "Old note", ratify ('r') -> advances to Submit
        session.sendKey("n");
        for (let i = 0; i < 8; i++) session.sendKey("\x7f"); // backspace "Old note"
        session.sendKey("\r");
        session.sendKey("r");

        const summary = session.render(100).join("\n");
        expect(summary).toContain('answer -> "Summary"');
        expect(summary).not.toContain("Draft");
        expect(summary).not.toContain("Old note");
        session.sendKey("\r");
      });

      await h.runCommand("soundings");

      expect(store.get(pending.details.soundingId)?.note).toBeUndefined();
      expect(store.get(nisiCard.details.soundingId)?.note).toBeUndefined();

      const answeredEvents = h.emittedEvents.filter(
        (e) => e.channel === "pi:soundings:answered",
      );
      expect((answeredEvents[0]?.data as any).note).toBeUndefined();
      expect((answeredEvents[1]?.data as any).note).toBeUndefined();

      // Card 2 (ratify with cleared note) must NOT trigger a note-only follow-up; only Card 1 appears
      expect(h.sentMessages).toHaveLength(1);
      const followText = String(h.sentMessages[0]!.message.content);
      expect(followText).not.toContain("Draft");
      expect(followText).not.toContain("Old note");
      expect(followText).not.toContain("RATIFIED");
    });

    it("prefers recommended_id over reversible_default_id for initial cursor, distinguishes reversible without default, and reserves __custom__", async () => {
      // Bugs: cursor picked array-first between recommend/default; reversible without default rendered
      // "irreversible"; __custom__ was not reserved in option validation.
      // Caught by Transit 6.3 review (2026-12-15).
      const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
      await h.fire("session_start", { type: "session_start", reason: "startup" });

      // 1. Default is index 0, recommend is index 1 -> Enter must pick index 1!
      h.setCustomDriver(async (session) => {
        session.sendKey("\r");
      });
      const recPick = await h.executeTakeSounding({
        question: "Cursor order check?",
        options: [
          { id: "def", label: "Default (first)" },
          { id: "rec", label: "Recommended (second)" },
        ],
        reversible: true,
        reversible_default_id: "def",
        recommended_id: "rec",
      });
      expect(recPick.details.chosenOptionId).toBe("rec");

      // 2. Reversible without reversible_default_id renders "explicit choice required (no auto-default)"
      h.setCustomDriver(async (session) => {
        const rendered = session.render(90).join("\n");
        expect(rendered).toContain("explicit choice required (no auto-default)");
        expect(rendered).not.toContain("irreversible");
        session.sendKey("1");
      });
      await h.executeTakeSounding({
        question: "Reversible without default?",
        options: [{ id: "a", label: "Option A" }],
        reversible: true,
      });

    // 3. __custom__ option id rejected at tool validation
      const reservedErr = await h.executeTakeSounding({
        question: "Reserved id check?",
        options: [{ id: "__custom__", label: "Spoofed custom" }],
        reversible: false,
      });
      expect((reservedErr as any).isError).toBe(true);
      expect(reservedErr.content[0].text).toContain("reserved");
    });
  });

  it("answers pi:soundings:query synchronously via reply callback and pi:soundings:state for pi-tribune Magistrate visibility", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    h.setBranchState("entry-1", [{ id: "entry-1" } as SessionEntry]);
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // Human-selected sounding
    h.setCustomDriver(async (session) => {
      session.sendKey("2");
    });
    const humanPick = await h.executeTakeSounding({
      question: "Which Peacock color?",
      options: [
        { id: "brass", label: "Brass" },
        { id: "plum", label: "Meridian Plum (#7A2859)" },
      ],
      reversible: true,
      reversible_default_id: "brass",
    });

    // Nisi provisional default (must NOT masquerade as resolvedBy: "human")
    const nisiPick = await h.executeTakeSounding({
      question: "Default formatter?",
      options: [{ id: "biome", label: "Biome" }],
      reversible: true,
      reversible_default_id: "biome",
      background: true,
    });

    // Synchronous emitWithReply query filtered to resolvedBy: "human"
    let replyResult: any;
    h.emitBus("pi:soundings:query", {
      protocol: 1,
      requester: "pi-tribune",
      resolvedBy: "human",
      reply: (res: unknown) => {
        replyResult = res;
      },
    });
    expect(replyResult).toBeDefined();
    expect(replyResult.protocol).toBe(1);
    expect(replyResult.records).toHaveLength(1);
    expect(replyResult.records[0]).toMatchObject({
      soundingId: humanPick.details.soundingId,
      question: "Which Peacock color?",
      status: "absolute",
      resolvedBy: "human",
      chosenOptionId: "plum",
      chosenOptionLabel: "Meridian Plum (#7A2859)",
    });

    // Query specific nisi card without reply callback -> emits pi:soundings:state
    h.emitBus("pi:soundings:query", {
      protocol: 1,
      requester: "pi-tribune",
      soundingId: nisiPick.details.soundingId,
    });
    const stateEvt = h.emittedEvents.find((e) => e.channel === "pi:soundings:state");
    expect(stateEvt).toBeDefined();
    expect((stateEvt?.data as any).records[0].resolvedBy).toBe("reversible_default");
  });

  it("ADR-0002 QST-ORRCF-CARD-FIELDS + ADR-0004 progressive disclosure: default compact card hides secondary details until '?' is pressed", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    const longRationale =
      "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty";

    h.setCustomDriver(async (session) => {
      const compact = session.render(80).join("\n");
      expect(compact).toContain("nisi default in ~2m");
      expect(compact).toContain("-> 1. Summary");
      expect(compact).toContain("Recommend 2. Full report");
      expect(compact).toContain("seventeen ei…");
      expect(compact).not.toContain("nineteen");
      expect(compact).toContain("? details");
      expect(compact).not.toContain("Confidence:");
      expect(compact).not.toContain("If wrong:");
      expect(compact).not.toContain("Preview:");
      expect(compact).not.toContain("Reversal plan if defaulted:");

      // Press '?' to toggle details open (and auto-pause countdown)
      session.sendKey("?");
      const expanded = session.render(80).join("\n");
      expect(expanded).toContain("paused while reviewing");
      expect(expanded).toContain("Confidence: 0.85 — because repro ran locally");
      expect(expanded).toContain("If wrong: flip to Summary if brief exceeds one page");
      expect(expanded).toContain("Context: Long background details");
      expect(expanded).toContain("Preview: Draft 1-page summary");
      expect(expanded).toContain("Reversal plan if defaulted: Swap to full report");
      expect(expanded).toContain("? less");
      session.sendKey("d");
    });

    const deferred = await h.executeTakeSounding({
      question: "Which report format?",
      context: "Long background details",
      options: [
        { id: "summary", label: "Summary", preview: "Draft 1-page summary" },
        { id: "full", label: "Full report" },
      ],
      recommended_id: "full",
      rationale: longRationale,
      confidence: "0.85 — because repro ran locally",
      if_wrong: "flip to Summary if brief exceeds one page",
      reversible: true,
      reversible_default_id: "summary",
      reversal_plan: "Swap to full report",
      timeout_ms: 120_000,
    });
    expect(deferred.details.status).toBe("pending");

    // When recommended_id === reversible_default_id, header merges them without repeating a Recommend line
    h.setCustomDriver(async (session) => {
      const merged = session.render(100).join("\n");
      expect(merged).toContain("-> 1. Summary (recommended)");
      expect(merged).toContain("Why: Concise summary fits");
      expect(merged).not.toContain("Recommend 1.");
      session.sendKey("1");
    });
    await h.executeTakeSounding({
      question: "Merged rec + default test?",
      options: [
        { id: "summary", label: "Summary" },
        { id: "full", label: "Full report" },
      ],
      recommended_id: "summary",
      reversible: true,
      reversible_default_id: "summary",
      rationale: "Concise summary fits",
      timeout_ms: 120_000,
    });

    // Verify /soundings review tray hides secondary details behind '?' until expanded
    h.setCustomDriver(async (session) => {
      const compactTray = session.render(80).join("\n");
      expect(compactTray).toContain("Recommend 2. Full report");
      expect(compactTray).not.toContain("Confidence:");
      session.sendKey("?");
      const expandedTray = session.render(80).join("\n");
      expect(expandedTray).toContain("Confidence: 0.85 — because repro ran locally");
      expect(expandedTray).toContain("If wrong: flip to Summary if brief exceeds one page");
      session.sendKey("\x1b");
    });
    await h.runCommand("soundings");
  });

  it("ADR-0004 QST-GESTURE-PAUSED-TIMEOUT: pauses on gesture (including exiting note), resumes only after idleResumeMs, and supports opt-out enable_defer: false", async () => {
    vi.useFakeTimers();
    const h = trackHarness(
      createMockPiHarness({
        hasUI: true,
        mode: "tui",
        idleResumeMs: 900_000, // 15m default
      }),
    );
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // 1. Gesture (Down, then n -> note -> Enter) stays paused for 10m without expiring,
    //    then resumes after 15m of zero gestures and adopts nisi default.
    h.setCustomDriver(async (session) => {
      // Navigate down -> pauses countdown calmly
      session.sendKey("\x1b[B");
      const pausedView = session.render(90).join("\n");
      expect(pausedView).toContain("paused while reviewing (resumes after 15m idle)");

      // Enter note, type, and exit note -> stays paused (does NOT resume bomb-clock!)
      session.sendKey("n");
      session.typeText("Checking files");
      session.sendKey("\r");
      const afterNoteExit = session.render(90).join("\n");
      expect(afterNoteExit).toContain("paused while reviewing");

      // Advance 10 minutes (< 15m idleResumeMs) -> still paused, has NOT defaulted!
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(session.render(90).join("\n")).toContain("paused while reviewing");

      // Advance another 5 minutes (hits 15m idle) -> resumes countdown (~2m) -> expires to nisi
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 125_000);
    });

    const resumed = await h.executeTakeSounding({
      question: "Pause then resume after 15m idle?",
      options: [
        { id: "a", label: "Option A" },
        { id: "b", label: "Option B" },
      ],
      reversible: true,
      reversible_default_id: "a",
      timeout_ms: 120_000,
    });
    expect(resumed.details.status).toBe("nisi");
    expect(resumed.details.chosenOptionId).toBe("a");

    // 2. Opting out of 'd' defer via enable_defer: false hides shortcut and ignores 'd'
    h.setCustomDriver(async (session) => {
      const view = session.render(90).join("\n");
      expect(view).not.toContain("d defer");
      session.sendKey("d"); // no-op when disabled
      session.sendKey("2"); // picks Option B
    });
    const noDefer = await h.executeTakeSounding({
      question: "No defer shortcut?",
      options: [
        { id: "a", label: "Option A" },
        { id: "b", label: "Option B" },
      ],
      reversible: false,
      enable_defer: false,
    });
    expect(noDefer.details.status).toBe("absolute");
    expect(noDefer.details.chosenOptionId).toBe("b");
  });

  it("ADR-0003 QST-ORIGINATOR-GROUPING: distinguishes and groups Worker vs Magistrate/Extension originators across pill, /soundings tray, and events", async () => {
    let clock = 50_000_000;
    const h = trackHarness(
      createMockPiHarness({ now: () => clock, hasUI: true, mode: "tui" }),
    );
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // 1. Magistrate asks first (chronologically #1, but should group AFTER Worker)
    h.emitBus("pi:soundings:ask", {
      protocol: 1,
      source: "pi-tribune",
      id: "mag-1",
      originatorRole: "magistrate",
      question: "Allow sibling-repo read-only inspection by stipulation?",
      options: [
        { id: "allow", label: "Stipulate allow" },
        { id: "ask", label: "Keep asking" },
      ],
      reversible: false,
    });

    // Single Magistrate card -> pill carries [Magistrate · pi-tribune] tag
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
      '[soundings: 1 pending ([Magistrate · pi-tribune] "Allow sibling-repo read-o…")]',
    );

    // 2. Worker asks second (chronologically #2, nisi default) -> should sort FIRST in Worker group
    clock += 10_000;
    const workerNisi = await h.executeTakeSounding({
      question: "Keep JSONL audit log?",
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
      reversible: true,
      reversible_default_id: "yes",
      background: true,
    });

    // Multi-originator pill includes compact breakdown (1 oversight/magistrate, 1 worker)
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toContain(
      "[soundings: 1 pending · 1 nisi (",
    );
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toContain("1 magistrate");
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toContain("1 worker");

    // Advance 2 hours to verify relative age on nisi card ("2h ago")
    clock += 2 * 3_600_000;

    h.setCustomDriver(async (session) => {
      // Card #1 MUST be the Worker nisi card (grouped first!) with relative age
      const card1 = session.render(100).join("\n");
      expect(card1).toContain("[Worker]");
      expect(card1).toContain("applied provisionally 2h ago");
      expect(card1).toContain("Keep JSONL audit log?");
      expect(card1).toContain("[Magistrate · pi-tribune]");
      session.sendKey("r"); // Ratify Worker card -> moves to Card #2 (Magistrate)

      // Card #2 MUST be the Magistrate card with its distinct originator badge
      const card2 = session.render(100).join("\n");
      expect(card2).toContain("[Magistrate · pi-tribune]");
      expect(card2).toContain("Allow sibling-repo read-only inspection by stipulation?");
      session.sendKey("1"); // Answer "Stipulate allow" -> moves to Submit

      const submitScreen = session.render(100).join("\n");
      expect(submitScreen).toContain("── Worker (1) ──");
      expect(submitScreen).toContain("── Magistrate · pi-tribune (1) ──");
      session.sendKey("\r");
    });

    await h.runCommand("soundings");

    // Verify pi:soundings:answered carries originatorKind + originatorLabel
    const answered = h.emittedEvents.filter((e) => e.channel === "pi:soundings:answered");
    expect((answered[0]?.data as any)).toMatchObject({
      soundingId: workerNisi.details.soundingId,
      originatorKind: "worker",
      originatorLabel: "Worker",
    });
    expect((answered[1]?.data as any)).toMatchObject({
      soundingId: "mag-1",
      originatorKind: "oversight",
      originatorLabel: "Magistrate · pi-tribune",
    });

    // Verify pi:soundings:query exposes originatorKind & originatorLabel too
    let qRes: any;
    h.emitBus("pi:soundings:query", {
      protocol: 1,
      requester: "pi-tribune",
      soundingId: "mag-1",
      reply: (r: unknown) => {
        qRes = r;
      },
    });
    expect(qRes.records[0]).toMatchObject({
      soundingId: "mag-1",
      originatorKind: "oversight",
      originatorLabel: "Magistrate · pi-tribune",
    });
  });

  it("publishes Sounding Book counts via pi:bearings:contribute (when_non_empty) and answers pi:bearings:providers:query", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // Initial startup emits clear (0 actionable)
    const contribs = () =>
      h.emittedEvents.filter((e) => e.channel === "pi:bearings:contribute").map((e) => e.data as any);

    expect(contribs().at(-1)).toMatchObject({
      protocol: 1,
      id: "pi-soundings",
      key: "pending",
      kind: "clear",
      summary: "",
      cadence: "when_non_empty",
    });

    // Enqueue 1 pending + 1 nisi -> emits set with counts & details
    await h.executeTakeSounding({
      question: "Irreversible choice?",
      options: [{ id: "a", label: "A" }],
      reversible: false,
      background: true,
    });
    await h.executeTakeSounding({
      question: "Reversible choice?",
      options: [{ id: "b", label: "B" }],
      reversible: true,
      reversible_default_id: "b",
      background: true,
    });

    expect(contribs().at(-1)).toMatchObject({
      protocol: 1,
      id: "pi-soundings",
      key: "pending",
      kind: "set",
      summary: "1_pending (1_nisi)",
      cadence: "when_non_empty",
      details: {
        pendingCount: 1,
        nisiCount: 1,
        absoluteCount: 0,
        overriddenCount: 0,
        cancelledCount: 0,
        totalCount: 2,
      },
    });

    // Responds to pi:bearings:providers:query
    const beforeQueryLen = contribs().length;
    h.emitBus("pi:bearings:providers:query", { protocol: 1, requester: "pi-bearings" });
    expect(contribs().length).toBe(beforeQueryLen + 1);
    expect(contribs().at(-1).summary).toBe("1_pending (1_nisi)");

    // Resolving both in /soundings emits kind: "clear"
    h.setCustomDriver(async (session) => {
      session.sendKey("1"); // answer pending
      session.sendKey("r"); // ratify nisi
      session.sendKey("\r"); // submit
    });
    await h.runCommand("soundings");

    expect(contribs().at(-1)).toMatchObject({
      protocol: 1,
      id: "pi-soundings",
      key: "pending",
      kind: "clear",
      summary: "",
      details: {
        pendingCount: 0,
        nisiCount: 0,
        absoluteCount: 2,
      },
    });
  });

  it("ADR-0005 Relay 6 regression: running /soundings after external disk resolution clears stale footer pill and updates bearings", async () => {
    // Bug: when another session resolved the workspace sounding on disk, openSoundingsTray()
    // notified "No pending or nisi soundings" and returned early WITHOUT refreshing the stale pill.
    // Caught live in workprint Relay 6 terminal (2026-12-22).
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    const created = await h.executeTakeSounding({
      question: "Activate the verified pipeline?",
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
      reversible: false,
      background: true,
    });
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
      '[soundings: 1 pending ("Activate the verified pip…")]',
    );

    // Another session answers it directly on disk
    const otherSessionStore = new SoundingBookStore({
      cwd: h.cwd,
      agentDir: h.agentDir,
    });
    otherSessionStore.answer(created.details.soundingId, { optionId: "yes" });

    // Running /soundings in this window notices 0 actionable AND immediately clears the stale pill
    await h.runCommand("soundings");
    expect(h.notifications.at(-1)?.message).toContain("No pending or nisi soundings");
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBeUndefined();

    const lastContrib = h.emittedEvents
      .filter((e) => e.channel === "pi:bearings:contribute")
      .map((e) => e.data as any)
      .at(-1);
    expect(lastContrib.kind).toBe("clear");
  });

  it("ADR-0005 QST-SEAT-SIGNATURE-AND-TIMESTAMPS: signs soundings from SEAT_ALIAS, renders inline author + age/clock, and honors soundings.json preferences", async () => {
    let clock = new Date(2026, 11, 22, 14, 5, 0).getTime();
    const h = trackHarness(
      createMockPiHarness({
        now: () => clock,
        hasUI: true,
        mode: "tui",
        env: { SEAT_ALIAS: "relay" },
      }),
    );
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // 1. Default preferences: showAuthor=true, showTimestamp="age" -> signs "relay" and renders "asked" age
    clock += 15 * 60_000;
    const pendingByRelay = await h.executeTakeSounding({
      question: "Deploy worker pool?",
      options: [
        { id: "go", label: "Deploy" },
        { id: "wait", label: "Wait" },
      ],
      reversible: false,
      background: true,
    });

    const store = new SoundingBookStore({ cwd: h.cwd, agentDir: h.agentDir });
    const saved = store.get(pendingByRelay.details.soundingId)!;
    expect(saved.authoredBy).toBe("relay");
    expect(saved.originatorLabel).toBe("Worker · relay");

    clock += 12 * 60_000;
    h.setCustomDriver(async (session) => {
      const trayText = session.render(100).join("\n");
      expect(trayText).toContain("[Worker · relay]");
      expect(trayText).toContain("asked 12m ago");
      session.sendKey("\x1b");
    });
    await h.runCommand("soundings");

    // 2. Write agent-dir soundings.json with showTimestamp="clock", showAuthor=false
    const fsPromises = await import("node:fs/promises");
    await fsPromises.writeFile(
      `${h.agentDir}/soundings.json`,
      JSON.stringify({ showAuthor: false, showTimestamp: "clock" }),
      "utf8",
    );

    h.setCustomDriver(async (session) => {
      const cardText = session.render(100).join("\n");
      expect(cardText).not.toContain("by relay");
      expect(cardText).toContain("asked at 14:32");
      session.sendKey("1");
    });
    await h.executeTakeSounding({
      question: "Confirm clock timestamp preference?",
      options: [{ id: "ok", label: "OK" }],
      reversible: false,
    });

    // 3. visibility: "session" hides record from another sessionId
    const priv = store.create({
      sessionId: "other-private-sess",
      source: "tool",
      visibility: "session",
      question: "Private to other session",
      options: [{ id: "x", label: "X" }],
      reversible: false,
      timeoutMs: 60_000,
    });
    expect(store.listForBranch(h.sessionId, undefined).some((r) => r.id === priv.id)).toBe(false);
    expect(store.listForBranch("other-private-sess", undefined).some((r) => r.id === priv.id)).toBe(
      true,
    );
  });

  it("ADR-0005 QST-CROSS-SESSION-SYNC: syncs pill on keystroke with 15m cooldown, on before_agent_start, and closes modal when resolved externally via opt-in watch", async () => {
    let clock = 80_000_000;
    const h = trackHarness(
      createMockPiHarness({
        now: () => clock,
        hasUI: true,
        mode: "tui",
      }),
    );
    await h.fire("session_start", { type: "session_start", reason: "startup" });
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBeUndefined();

    // External session creates a sounding on disk
    const externalStore = new SoundingBookStore({
      cwd: h.cwd,
      agentDir: h.agentDir,
      now: () => clock,
    });
    const extRec = externalStore.create({
      sessionId: "external-sess",
      source: "mcp",
      authoredBy: "flatbed",
      question: "Approve MCP handoff?",
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
      reversible: false,
      timeoutMs: 60_000,
    });

    // First real keystroke refreshes pill immediately
    clock += 1_000;
    h.sendTerminalInput("a");
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
      '[soundings: 1 pending ([Worker · flatbed] "Approve MCP handoff?")]',
    );

    // Within 15m cooldown, external resolution on disk does NOT trigger extra keystroke syncs
    clock += 30_000;
    externalStore.answer(extRec.id, { optionId: "yes" });
    h.sendTerminalInput("b");
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
      '[soundings: 1 pending ([Worker · flatbed] "Approve MCP handoff?")]',
    );

    // After 15m cooldown (or before_agent_start), sync picks up the disk change
    clock += 15 * 60_000;
    h.sendTerminalInput("c");
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBeUndefined();

    // Opt-in watch (/soundings watch on) closes an open modal if resolved externally
    await h.runCommand("soundings", "watch on");
    let modalStarted = false;
    h.setCustomDriver(async () => {
      modalStarted = true;
      // Another session resolves this open sounding while modal is visible
      setTimeout(() => {
        const list = externalStore.listActionable();
        if (list[0]) {
          externalStore.answer(list[0].id, { optionId: "opt_b" });
        }
      }, 30);
    });

    const extResolvedResult = await h.executeTakeSounding({
      question: "Wait until another window resolves?",
      options: [
        { id: "opt_a", label: "Option A" },
        { id: "opt_b", label: "Option B" },
      ],
      reversible: false,
    });
    expect(modalStarted).toBe(true);
    expect(extResolvedResult.details.status).toBe("absolute");
    expect(extResolvedResult.details.chosenOptionId).toBe("opt_b");
    expect(extResolvedResult.details.resolvedBy).toBe("human");
    await h.runCommand("soundings", "watch off");
  });

  it("consumes pi:bearings:human-presence (focus_in/keystroke) to sync book and unbinds duplicate onTerminalInput listener", async () => {
    let clock = 90_000_000;
    const h = trackHarness(
      createMockPiHarness({
        now: () => clock,
        hasUI: true,
        mode: "tui",
      }),
    );
    await h.fire("session_start", { type: "session_start", reason: "startup" });
    expect(h.terminalInputHandlerCount()).toBe(1);

    const externalStore = new SoundingBookStore({
      cwd: h.cwd,
      agentDir: h.agentDir,
      now: () => clock,
    });
    const rec = externalStore.create({
      sessionId: "relay-sess",
      source: "tool",
      authoredBy: "relay",
      question: "Cross-window focus check?",
      options: [{ id: "ok", label: "OK" }],
      reversible: false,
      timeoutMs: 60_000,
    });

    // pi-bearings emits focus_in -> syncs pill AND unbinds our duplicate onTerminalInput listener
    clock += 1_000;
    h.emitBus("pi:bearings:human-presence", {
      protocol: 1,
      source: "pi-bearings",
      sessionId: h.sessionId,
      kind: "focus_in",
      terminalFocused: true,
      lastKeystrokeAgeMs: 500,
      humanIdleMs: 3_600_000,
      timestamp: clock,
    });

    expect(h.terminalInputHandlerCount()).toBe(0);
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBe(
      '[soundings: 1 pending ([Worker · relay] "Cross-window focus check?")]',
    );

    // After 15m cooldown, keystroke event from pi-bearings clears pill when resolved on disk
    externalStore.answer(rec.id, { optionId: "ok" });
    clock += 15 * 60_000;
    h.emitBus("pi:bearings:human-presence", {
      protocol: 1,
      source: "pi-bearings",
      sessionId: h.sessionId,
      kind: "keystroke",
      terminalFocused: true,
      lastKeystrokeAgeMs: 0,
      humanIdleMs: 3_600_000,
      timestamp: clock,
    });
    expect(h.statusPills.get(SOUNDINGS_STATUS_KEY)).toBeUndefined();
  });

  it("exposes read-only list_soundings & get_sounding Pi tools (direct & codemode) so seats inspect soundings without reading protected files", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    expect(h.tools.has("list_soundings")).toBe(true);
    expect(h.tools.has("get_sounding")).toBe(true);
    const listTool = h.tools.get("list_soundings") as any;
    const getTool = h.tools.get("get_sounding") as any;
    expect(listTool.exposure).toBe("direct");
    expect(listTool.annotations?.readOnlyHint).toBe(true);
    expect(getTool.exposure).toBe("direct");
    expect(getTool.annotations?.readOnlyHint).toBe(true);
    expect(JSON.stringify(listTool.parameters)).not.toContain("anyOf");
    expect(JSON.stringify(getTool.parameters)).not.toContain("anyOf");

    const externalStore = new SoundingBookStore({ cwd: h.cwd, agentDir: h.agentDir });
    const relayRec = externalStore.create({
      sessionId: "relay-sess",
      source: "tool",
      authoredBy: "relay",
      question: "Promote ThinkThrough cutover?",
      options: [
        { id: "go", label: "Cut over" },
        { id: "hold", label: "Hold" },
      ],
      reversible: false,
      timeoutMs: 60_000,
    });
    externalStore.create({
      sessionId: "other-sess",
      source: "tool",
      authoredBy: "other",
      visibility: "session",
      question: "Secret private session sounding",
      options: [{ id: "a", label: "A" }],
      reversible: false,
      timeoutMs: 60_000,
    });

    const listRes = await h.executeTool("list_soundings", {
      actionable_only: true,
      authored_by: "relay",
    });
    expect(listRes.structuredContent.counts.pending).toBe(1);
    expect(listRes.structuredContent.records).toHaveLength(1);
    expect(listRes.structuredContent.records[0]).toMatchObject({
      soundingId: relayRec.id,
      authoredBy: "relay",
      originatorLabel: "Worker · relay",
      status: "pending",
    });

    const getRes = await h.executeTool("get_sounding", { sounding_id: relayRec.id });
    expect(getRes.isError).toBeUndefined();
    expect(getRes.structuredContent.question).toBe("Promote ThinkThrough cutover?");

    // Private session sounding from another sessionId is hidden from get_sounding too
    const privId = externalStore.listAll().find((r) => r.visibility === "session")!.id;
    const privRes = await h.executeTool("get_sounding", { sounding_id: privId });
    expect(privRes.isError).toBe(true);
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
      "src/config.ts",
      "src/protocol-v1.ts",
      "src/viewport.ts",
      "src/store.ts",
      "src/presence-bridge.ts",
      "src/tool.ts",
      "src/tray.ts",
      "src/mcp.ts",
      "src/cli.ts",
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

  it("ADR-0007 multi-select: starts unchecked, supports symmetric s/a toggles, composable 0. Other, confirmEmptyMultiSelect, and gesture-pause", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // 1. Fresh card with recommended_ids starts all [ ]; s & a toggle symmetrically; Space/1-9/0 compose cleanly
    h.setCustomDriver(async (session) => {
      const initial = session.render(100).join("\n");
      expect(initial).not.toContain("[x]");
      expect(initial).toContain("[ ] 1. Episode 1");
      expect(initial).toContain("[ ] 0. Other");

      // Toggle s twice -> selects recommended_ids then reverses back to empty
      session.sendKey("s");
      expect(session.render(100).join("\n")).toContain("[x] 1. Episode 1");
      session.sendKey("s");
      expect(session.render(100).join("\n")).not.toContain("[x]");

      // Toggle a twice -> selects all then reverses back to empty
      session.sendKey("a");
      expect(session.render(100).join("\n")).toContain("[x] 2. Episode 2");
      session.sendKey("a");
      expect(session.render(100).join("\n")).not.toContain("[x]");

      // Pick ep-1 via Space, ep-3 via '3', and composable 0. Other via '0'
      session.sendKey(" ");
      session.sendKey("3");
      session.sendKey("0");
      session.typeText("ep-3: strip sponsor pre-roll");
      session.sendKey("\r"); // attaches custom label & checks [x] 0. Other without submitting

      const withCustom = session.render(100).join("\n");
      expect(withCustom).toContain('[x] 0. Other: "ep-3: strip sponsor pre-roll"');
      expect(withCustom).toContain("[x] 1. Episode 1");
      expect(withCustom).toContain("[x] 3. Episode 3");
      // Countdown must have paused on gesture
      expect(withCustom).toContain("paused while reviewing");

      session.sendKey("\r"); // confirms batch
    });

    const multiRes = await h.executeTakeSounding({
      question: "Which episodes should publish?",
      allow_multiple: true,
      recommended_ids: ["ep-1"],
      reversible: true,
      reversible_default_ids: ["ep-1"],
      timeout_ms: 120_000,
      options: [
        { id: "ep-1", label: "Episode 1", preview: "publish ep-1" },
        { id: "ep-2", label: "Episode 2", preview: "publish ep-2" },
        { id: "ep-3", label: "Episode 3", preview: "publish ep-3" },
      ],
    });

    expect(multiRes.details.chosenOptionId).toBeUndefined();
    expect(multiRes.details.chosenOptionIds).toEqual(["ep-1", "ep-3", "__custom__"]);
    expect(multiRes.details.uncheckedOptionIds).toEqual(["ep-2"]);
    expect(multiRes.content[0].text).toContain("Review or amend anytime via /soundings.");

    // Verify pi:soundings:query returns chosenOptionDetails including __custom__
    let queryRes: any;
    h.emitBus("pi:soundings:query", {
      protocol: 1,
      requester: "pi-tribune",
      soundingId: multiRes.details.soundingId,
      resolvedBy: "human",
      reply: (r: unknown) => {
        queryRes = r;
      },
    });
    expect(queryRes.records[0].chosenOptionDetails).toEqual([
      { id: "ep-1", label: "Episode 1", preview: "publish ep-1" },
      { id: "ep-3", label: "Episode 3", preview: "publish ep-3" },
      { id: "__custom__", label: "ep-3: strip sponsor pre-roll" },
    ]);

    // 2. min_selections: 0 with confirmEmptyMultiSelect intercepts untouched Enter, then second Enter submits []
    h.setCustomDriver(async (session) => {
      session.sendKey("\r");
      const warnView = session.render(100).join("\n");
      expect(warnView).toContain("You didn't select any option — was this intentional?");
      session.sendKey("\r");
    });
    const emptyRes = await h.executeTakeSounding({
      question: "Any optional tags to apply?",
      allow_multiple: true,
      min_selections: 0,
      reversible: false,
      options: [
        { id: "t1", label: "Tag 1" },
        { id: "t2", label: "Tag 2" },
      ],
    });
    expect(emptyRes.details.chosenOptionIds).toEqual([]);
    expect(emptyRes.details.uncheckedOptionIds).toEqual(["t1", "t2"]);
  });

  it("ADR-0007 S4a & S4c + anchored randomization: renders completed/NEW/CHANGED delta cards, resets on verb swap, and preserves displayOrder", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // Seed parent sounding snd-podcasts (petname SND-PODCASTS)
    h.setCustomDriver(async (session) => {
      const rendered = session.render(100).join("\n");
      // Numeric prefix stripped when randomize_options: true, and top/bottom anchors stay pinned
      expect(rendered).toContain("Approve all");
      expect(rendered).not.toContain("1. 1. Approve all");
      session.sendKey("1");
      session.sendKey("2");
      session.sendKey("\r");
    });
    const base = await h.executeTakeSounding({
      question: "Stage episodes to INTERNAL PREVIEW?",
      petname: "podcasts",
      allow_multiple: true,
      randomize_options: true,
      reversible: false,
      options: [
        { id: "top-all", label: "1. Approve all", anchor: "top" },
        { id: "ep-1", label: "2. Episode 1", preview: "stage ep-1" },
        { id: "bot-hold", label: "3. Hold rest", anchor: "bottom" },
      ],
    });
    expect(base.details.petname).toBe("SND-PODCASTS");

    // S4c: Verb swap resets ALL checkboxes to [ ] and shows QUESTION / CONTEXT CHANGED + 'p' carry prior
    h.setCustomDriver(async (session) => {
      const resetView = session.render(100).join("\n");
      expect(resetView).toContain("QUESTION / CONTEXT CHANGED");
      expect(resetView).toContain("[prior ✓ under previous question]");
      expect(resetView).not.toContain("[x]");

      // Press 'p' to carry prior checks, then submit
      session.sendKey("p");
      expect(session.render(100).join("\n")).toContain("[x] 1. Approve all");
      session.sendKey("\r");
    });

    const amended = await h.executeTakeSounding({
      question: "DELETE episodes permanently from S3?",
      amends_id: "podcasts",
      allow_multiple: true,
      reversible: false,
      options: [
        { id: "top-all", label: "1. Approve all", anchor: "top" },
        { id: "ep-1", label: "2. Episode 1", preview: "stage ep-1" },
        { id: "ep-2", label: "4. Episode 2" },
        { id: "bot-hold", label: "3. Hold rest", anchor: "bottom" },
      ],
    });
    expect(amended.details.supersedesId).toBe(base.details.soundingId);
    expect(amended.details.revision).toBe(2);
    expect(amended.details.chosenOptionIds).toEqual(["top-all", "ep-1"]);
  });

  it("ADR-0006 & ADR-0007 /soundings tray: reviews multi-select nisi cards, amends active grants with humanEditDiff, and revokes with Event/followUp", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // Create a reversible multi-select nisi card in away/background mode
    const nisiMulti = await h.executeTakeSounding({
      question: "Which environments to deploy?",
      petname: "deploy-envs",
      allow_multiple: true,
      reversible: true,
      reversible_default_ids: ["staging"],
      reversal_plan: "Roll back worker",
      background: true,
      options: [
        { id: "staging", label: "Staging" },
        { id: "preview", label: "Preview" },
      ],
    });
    expect(nisiMulti.details.status).toBe("nisi");

    // Override in /soundings tray: add Preview via '2', submit batch
    h.setCustomDriver(async (session) => {
      const cardView = session.render(100).join("\n");
      expect(cardView).toContain("[x] 1. Staging");
      expect(cardView).toContain("[ ] 2. Preview");
      session.sendKey("2"); // checks Preview without advancing
      session.sendKey("\r"); // stages override -> [Staging, Preview] & advances to Submit
      const summary = session.render(100).join("\n");
      expect(summary).toContain("override -> [Staging, Preview]");
      session.sendKey("\r");
    });
    await h.runCommand("soundings");

    const store = new SoundingBookStore({ cwd: h.cwd, agentDir: h.agentDir });
    const afterOverride = store.get(nisiMulti.details.soundingId)!;
    expect(afterOverride.status).toBe("overridden");
    expect(afterOverride.chosenOptionIds).toEqual(["staging", "preview"]);

    // /soundings amend SND-DEPLOY-ENVS edits scope, captures humanEditDiff, and supersedes old record
    const inputs = [
      "Which environments to deploy in Phase 2?",
      "Staging only; no production traffic",
    ];
    h.setInputImpl(async () => inputs.shift());
    h.setCustomDriver(async (session) => {
      // Because question & context changed, S4c resets both checkboxes to [ ]; human explicitly picks 1 (Staging)
      const view = session.render(100).join("\n");
      expect(view).toContain("QUESTION / CONTEXT CHANGED");
      expect(view).not.toContain("[x]");
      session.sendKey("1");
      session.sendKey("\r");
      session.sendKey("\r");
    });
    await h.runCommand("soundings", "amend SND-DEPLOY-ENVS");

    const oldRec = store.get(nisiMulti.details.soundingId)!;
    expect(oldRec.status).toBe("superseded");
    expect(oldRec.supersededById).toBeDefined();
    const newRec = store.get(oldRec.supersededById!)!;
    expect(newRec.status).toBe("absolute");
    expect(newRec.chosenOptionIds).toEqual(["staging"]);
    expect(newRec.uncheckedOptionIds).toEqual(["preview"]);
    expect(newRec.humanEditDiff?.previousQuestion).toBe("Which environments to deploy?");

    // By-ID query for superseded record returns scope-free redirect; list query excludes superseded
    let redirectRes: any;
    h.emitBus("pi:soundings:query", {
      protocol: 1,
      requester: "pi-tribune",
      soundingId: oldRec.id,
      resolvedBy: "human",
      reply: (r: unknown) => {
        redirectRes = r;
      },
    });
    expect(redirectRes.records).toHaveLength(1);
    expect(redirectRes.records[0].status).toBe("superseded");
    expect(redirectRes.records[0].supersededById).toBe(newRec.id);
    expect(redirectRes.records[0].chosenOptionIds).toBeUndefined();

    // /soundings revoke SND-DEPLOY-ENVS cancels active grant, emits answered event, and sends followUp
    const prevMsgCount = h.sentMessages.length;
    await h.runCommand("soundings", "revoke SND-DEPLOY-ENVS Hold deploy");
    expect(store.get(newRec.id)?.status).toBe("cancelled");
    expect(h.sentMessages.length).toBe(prevMsgCount + 1);
    const lastAnswered = h.emittedEvents
      .filter((e) => e.channel === "pi:soundings:answered")
      .at(-1)?.data as any;
    expect(lastAnswered.status).toBe("cancelled");
    expect(lastAnswered.resolution).toBe("cancelled");
    expect(lastAnswered.petname).toBe("SND-DEPLOY-ENVS");
    expect(lastAnswered.previousOptionIds).toEqual(["staging"]);
  });

  it("Regression: reversible_default_ids: [] adopts empty nisi in away/background take_sounding and clear-resolved keeps pi:soundings:query working", async () => {
    // Catches #1 & #2 from Facet 4's principal seam review (2026-12-29):
    // 1) take_sounding with allow_multiple: true, min_selections: 0, reversible: true,
    //    reversible_default_ids: [] must adopt nisi: [] on away/background rather than queuing pending.
    // 2) /soundings clear-resolved must soft-archive without hiding standing grants from pi:soundings:query.
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    const emptyNisi = await h.executeTakeSounding({
      question: "Include any optional extras?",
      allow_multiple: true,
      min_selections: 0,
      reversible: true,
      reversible_default_ids: [],
      reversal_plan: "Enable extras later in /soundings",
      background: true,
      options: [
        { id: "ext-a", label: "Extra A" },
        { id: "ext-b", label: "Extra B" },
      ],
    });
    expect(emptyNisi.details.status).toBe("nisi");
    expect(emptyNisi.details.resolvedBy).toBe("reversible_default");
    expect(emptyNisi.details.chosenOptionIds).toEqual([]);
    expect(emptyNisi.details.uncheckedOptionIds).toEqual(["ext-a", "ext-b"]);

    // Answer an irreversible standing grant, run /soundings clear-resolved, and verify pi:soundings:query still finds it
    h.setCustomDriver(async (session) => {
      session.sendKey("1");
    });
    const grant = await h.executeTakeSounding({
      question: "Approve standing staging deploys?",
      petname: "staging-deploys",
      reversible: false,
      options: [{ id: "allow", label: "Allow staging" }],
    });
    await h.runCommand("soundings", "clear-resolved");

    let queryRes: any;
    h.emitBus("pi:soundings:query", {
      protocol: 1,
      requester: "pi-tribune",
      soundingId: "SND-STAGING-DEPLOYS",
      resolvedBy: "human",
      reply: (r: unknown) => {
        queryRes = r;
      },
    });
    expect(queryRes.records).toHaveLength(1);
    expect(queryRes.records[0].soundingId).toBe(grant.details.soundingId);
    expect(queryRes.records[0].chosenOptionId).toBe("allow");
  });

  it("ADR-0008 pi:soundings:hail: synchronous claim(), interactive answer with note, countdown & away 'lapsed', Esc 'cancelled', and 'park'", async () => {
    const h = trackHarness(createMockPiHarness({ hasUI: true, mode: "tui" }));
    await h.fire("session_start", { type: "session_start", reason: "startup" });

    // 1. Mismatched sessionId does not invoke claim()
    let mismatchedClaimed = false;
    h.emitBus("pi:soundings:hail", {
      protocol: 1,
      source: "pi-tribune",
      sessionId: "other-session",
      question: "Wrong session?",
      options: [{ id: "deny_and_adapt", label: "Deny — agent adapts" }],
      claim: () => {
        mismatchedClaimed = true;
      },
    });
    expect(mismatchedClaimed).toBe(false);

    // 2. Interactive answer with 'n' note -> status: "answered", book status: "absolute", queryable
    h.setCustomDriver(async (session) => {
      const rendered = session.render(100).join("\n");
      expect(rendered).toContain("Hail");
      expect(rendered).toContain("fail-closed in");
      expect(rendered).toContain("Deny — agent adapts [fail-closed]");
      session.sendKey("n");
      session.typeText("Approved for cache clean");
      session.sendKey("\r");
      session.sendKey("2"); // Allow once
    });

    let claimed1: Promise<any> | undefined;
    h.emitBus("pi:soundings:hail", {
      protocol: 1,
      source: "pi-tribune",
      originatorKind: "oversight",
      originatorLabel: "Magistrate · pi-tribune",
      question: "Allow rm -rf build-cache/?",
      context: "Workspace clean requested",
      options: [
        { id: "deny_and_adapt", label: "Deny — agent adapts" },
        { id: "allow_once", label: "Allow once" },
        { id: "allow_remember", label: "Allow & remember this rule" },
        { id: "deny_and_stop", label: "Deny & stop" },
      ],
      timeoutMs: 120_000,
      failClosedOptionId: "deny_and_adapt",
      onUnanswered: "lapse",
      claim: (p: Promise<any>) => {
        claimed1 = p;
      },
    });
    expect(claimed1).toBeDefined();
    const res1 = await claimed1!;
    expect(res1.status).toBe("answered");
    expect(res1.chosenOptionId).toBe("allow_once");
    expect(res1.note).toBe("Approved for cache clean");

    const store = new SoundingBookStore({ cwd: h.cwd, agentDir: h.agentDir });
    expect(store.get(res1.soundingId)?.status).toBe("absolute");
    expect(store.get(res1.soundingId)?.resolvedBy).toBe("human");

    // 3. Countdown expiry under onUnanswered: "lapse" -> status: "lapsed", not in human query or actionable
    h.setCustomDriver(async () => {
      // Do nothing -> countdown expires in ~40ms
    });
    let claimedTimeout: Promise<any> | undefined;
    h.emitBus("pi:soundings:hail", {
      protocol: 1,
      source: "pi-tribune",
      originatorKind: "oversight",
      question: "Unanswered timed hail?",
      options: [
        { id: "deny_and_adapt", label: "Deny — agent adapts" },
        { id: "allow_once", label: "Allow once" },
      ],
      timeoutMs: 40,
      failClosedOptionId: "deny_and_adapt",
      onUnanswered: "lapse",
      claim: (p: Promise<any>) => {
        claimedTimeout = p;
      },
    });
    const resTimeout = await claimedTimeout!;
    expect(resTimeout.status).toBe("lapsed");
    expect(resTimeout.chosenOptionId).toBe("deny_and_adapt");
    expect(resTimeout.fastPathReason).toBe("countdown_expired");
    expect(store.get(resTimeout.soundingId)?.status).toBe("lapsed");
    expect(store.counts().actionable).toBe(0);
    expect(store.counts().lapsed).toBe(1);

    let lapsedQueryRes: any;
    h.emitBus("pi:soundings:query", {
      protocol: 1,
      requester: "pi-tribune",
      soundingId: resTimeout.soundingId,
      resolvedBy: "human",
      reply: (r: unknown) => {
        lapsedQueryRes = r;
      },
    });
    expect(lapsedQueryRes.records).toEqual([]);

    // 4. Esc cancellation -> status: "cancelled" (distinct from "lapsed")
    h.setCustomDriver(async (session) => {
      session.sendKey("\x1b");
    });
    let claimedEsc: Promise<any> | undefined;
    h.emitBus("pi:soundings:hail", {
      protocol: 1,
      source: "pi-tribune",
      question: "Cancel via Esc?",
      options: [
        { id: "deny_and_adapt", label: "Deny — agent adapts" },
        { id: "allow_once", label: "Allow once" },
      ],
      timeoutMs: 120_000,
      failClosedOptionId: "deny_and_adapt",
      onUnanswered: "lapse",
      claim: (p: Promise<any>) => {
        claimedEsc = p;
      },
    });
    const resEsc = await claimedEsc!;
    expect(resEsc.status).toBe("cancelled");
    expect(store.get(resEsc.soundingId)?.status).toBe("cancelled");

    // 5. Away fast-path under onUnanswered: "lapse" -> immediate "lapsed" without mounting UI; "park" -> "parked"
    h.emitBus("pi:bearings:turn", {
      protocol: 1,
      source: "pi-bearings",
      sessionId: h.sessionId,
      triggerSource: "peer_wake",
      humanIdleMs: 1_800_000,
      paneAttached: false,
      terminalFocused: false,
      timestamp: Date.now(),
    });
    let modalMountedAway = false;
    h.setCustomDriver(async () => {
      modalMountedAway = true;
    });

    let claimedAwayLapse: Promise<any> | undefined;
    h.emitBus("pi:soundings:hail", {
      protocol: 1,
      source: "pi-tribune",
      question: "Away fail-closed hail?",
      options: [{ id: "deny_and_adapt", label: "Deny — agent adapts" }],
      failClosedOptionId: "deny_and_adapt",
      onUnanswered: "lapse",
      claim: (p: Promise<any>) => {
        claimedAwayLapse = p;
      },
    });
    const resAwayLapse = await claimedAwayLapse!;
    expect(modalMountedAway).toBe(false);
    expect(resAwayLapse.status).toBe("lapsed");
    expect(store.get(resAwayLapse.soundingId)?.status).toBe("lapsed");

    let claimedAwayPark: Promise<any> | undefined;
    h.emitBus("pi:soundings:hail", {
      protocol: 1,
      source: "pi-tribune",
      question: "Away parked hail?",
      options: [{ id: "deny_and_adapt", label: "Deny — agent adapts" }],
      failClosedOptionId: "deny_and_adapt",
      onUnanswered: "park",
      claim: (p: Promise<any>) => {
        claimedAwayPark = p;
      },
    });
    const resAwayPark = await claimedAwayPark!;
    expect(resAwayPark.status).toBe("parked");
    expect(store.get(resAwayPark.soundingId)?.status).toBe("pending");
  });

  describe("Regression tests: tall checklist viewport & reachable submit (v0.2.1)", () => {
    function build35Episodes() {
      return Array.from({ length: 35 }, (_, idx) => {
        const n = idx + 1;
        return {
          id: `ep-${n}`,
          label: `Episode ${n}`,
          description: `Edited master for episode ${n} — ready for review`,
        };
      });
    }

    it("keeps take_sounding bounded to terminal.rows across 35 options, scrolls #26..#35 via Down/PgDn/End, and submits via pinned Submit row", async () => {
      // Bug (v0.2.0, SND-PUBLIC-PODCASTS 35-item live report): unbounded lines[] overflowed
      // terminal.rows past option #25, hiding #26..#35, 0. Other, and the bottom help/submit bar.
      for (const termRows of [30, 60]) {
        const h = trackHarness(
          createMockPiHarness({ hasUI: true, mode: "tui", terminalRows: termRows }),
        );
        await h.fire("session_start", { type: "session_start", reason: "startup" });

        const maxAllowedLines = Math.max(18, termRows - 5);
        h.setCustomDriver(async (session) => {
          const initial = session.render(120);
          expect(initial.length).toBeLessThanOrEqual(maxAllowedLines);
          const initialText = initial.join("\n");
          expect(initialText).toContain("Episode 1");
          expect(initialText).toContain("↓");
          expect(initialText).toContain("[ ✓ Submit selection (0 checked) ]");
          expect(initialText).toContain("Enter confirm");

          // Navigate past #25 to #30 -> #30 scrolls visibly into the bounded window
          for (let i = 0; i < 29; i++) {
            session.sendKey("\x1b[B"); // Down
          }
          const mid = session.render(120);
          expect(mid.length).toBeLessThanOrEqual(maxAllowedLines);
          const midText = mid.join("\n");
          expect(midText).toContain("> [ ] 30. Episode 30");
          expect(midText).toContain("↑");
          expect(midText).toContain("[ ✓ Submit selection (0 checked) ]");

          // Narrow-width (32 cols) invariant: every rendered line including scroll bars must fit <= 32 cols
          const narrow = session.render(32);
          for (const line of narrow) {
            expect(visibleWidth(line)).toBeLessThanOrEqual(32);
          }

          // Toggle #30, PgDn toward bottom, End to pinned Submit row, Enter to submit
          session.sendKey(" ");
          session.sendKey("\x1b[6~"); // PgDn
          const afterPgDn = session.render(120);
          expect(afterPgDn.length).toBeLessThanOrEqual(maxAllowedLines);
          expect(afterPgDn.join("\n")).toContain("[ ✓ Submit selection (1 checked) ]");

          session.sendKey("\x1b[F"); // End -> focuses pinned Submit row
          const atSubmit = session.render(120);
          expect(atSubmit.length).toBeLessThanOrEqual(maxAllowedLines);
          expect(atSubmit.join("\n")).toContain("> [ ✓ Submit selection (1 checked) ]");
          session.sendKey("\r");
        });

        const res = await h.executeTakeSounding({
          question: "Which of the 35 episodes should publish?",
          allow_multiple: true,
          reversible: false,
          options: build35Episodes(),
        });
        expect(res.details.status).toBe("absolute");
        expect(res.details.chosenOptionIds).toEqual(["ep-30"]);
        expect(res.details.uncheckedOptionIds).toHaveLength(34);
      }
    });

    it("keeps /soundings tray bounded to 30 rows on a 35-item multi-select card and commits in one Enter on [ ✓ Submit selection ]", async () => {
      const h = trackHarness(
        createMockPiHarness({ hasUI: true, mode: "tui", terminalRows: 30 }),
      );
      await h.fire("session_start", { type: "session_start", reason: "startup" });

      const queued = await h.executeTakeSounding({
        question: "Publish subset from 35-item SND-PUBLIC-PODCASTS?",
        petname: "public-podcasts",
        allow_multiple: true,
        reversible: false,
        background: true,
        options: build35Episodes(),
      });
      expect(queued.details.status).toBe("pending");

      h.setCustomDriver(async (session) => {
        const initial = session.render(120);
        expect(initial.length).toBeLessThanOrEqual(25);
        expect(initial.join("\n")).toContain("[ ✓ Submit selection (0 checked) ]");

        // Jump down past #25 to #34 via PgDn steps + Down, check #34, then End -> Submit
        for (let i = 0; i < 33; i++) {
          session.sendKey("\x1b[B");
        }
        const at34 = session.render(120);
        expect(at34.length).toBeLessThanOrEqual(25);
        expect(at34.join("\n")).toContain("> [ ] 34. Episode 34");
        for (const line of session.render(32)) {
          expect(visibleWidth(line)).toBeLessThanOrEqual(32);
        }
        session.sendKey(" ");

        session.sendKey("\x1b[F"); // End -> pinned Submit row
        const atSubmit = session.render(120);
        expect(atSubmit.length).toBeLessThanOrEqual(25);
        expect(atSubmit.join("\n")).toContain("> [ ✓ Submit selection (1 checked) ]");
        session.sendKey("\r"); // 1-step commit on single-card /soundings tray
      });

      await h.runCommand("soundings");

      const store = new SoundingBookStore({ cwd: h.cwd, agentDir: h.agentDir });
      const resolved = store.get(queued.details.soundingId)!;
      expect(resolved.status).toBe("absolute");
      expect(resolved.chosenOptionIds).toEqual(["ep-34"]);
      expect(resolved.uncheckedOptionIds).toHaveLength(34);
    });
  });
});
