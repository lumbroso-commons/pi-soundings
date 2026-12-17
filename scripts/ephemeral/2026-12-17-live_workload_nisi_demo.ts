/**
 * Cross-package live workload simulation & verification script for:
 *   pi-bearings (v0.1.0) <-> pi-soundings (v0.1.2 / ADR-0004) <-> pi-tribune (querySoundingResolution + queryRecentSoundingResolutions)
 *
 * Context: Executed under provisional (nisi) choice `ephemeral_workload` (snd-mxrxdkhr-14f7bc)
 * to demonstrate:
 *   1. Detached/away `pi:bearings:turn` -> 0ms fast-path to `nisi` provisional default mid-workload
 *   2. Real `pi-tribune` `querySoundingResolution` / `queryRecentSoundingResolutions` ignoring `nisi`
 *      (never masquerading as human approval)
 *   3. Workload artifact written under the provisional default (`format: jsonl`)
 *   4. Human returns, opens `/soundings` (alongside a Magistrate `pi:soundings:ask` card grouped separately),
 *      overrides the `nisi` default -> `csv`, triggers `followUp` + `reversal_plan` execution,
 *      and `pi-tribune`'s `queryRecentSoundingResolutions` immediately sees `resolvedBy: "human"`.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEventBus } from "@earendil-works/pi-coding-agent";
import piBearingsExtension from "../../../pi-bearings/src/index.ts";
import {
  queryRecentSoundingResolutions,
  querySoundingResolution,
} from "../../../pi-tribune/src/magistrate/soundings-contract.ts";
import piSoundingsExtension from "../../src/index.ts";

function createSharedExtensionHost(opts: { cwd: string; agentDir: string; sessionId: string }) {
  const events = createEventBus();
  const handlers = new Map<string, Array<(event: unknown, ctx: any) => Promise<any> | any>>();
  const tools = new Map<string, any>();
  const commands = new Map<string, any>();
  const statusPills = new Map<string, string | undefined>();
  const sentMessages: Array<{ message: any; options?: any }> = [];
  const notifications: Array<{ message: string; type?: string }> = [];

  let clock = 1_797_500_000_000;
  let customDriver: ((session: { render: (w?: number) => string[]; sendKey: (k: string) => void }) => Promise<void> | void) | undefined;

  const ctx = {
    mode: "tui",
    hasUI: true,
    cwd: opts.cwd,
    sessionManager: {
      getSessionId: () => opts.sessionId,
      getLeafId: () => "entry-demo-1",
      getBranch: () => [{ id: "entry-demo-1" }],
    },
    ui: {
      notify: (message: string, type?: string) => {
        notifications.push(type ? { message, type } : { message });
      },
      setStatus: (k: string, v: string | undefined) => {
        statusPills.set(k, v);
      },
      onTerminalInput: () => () => {},
      theme: {
        fg: (_c: string, t: string) => t,
        bg: (_c: string, t: string) => t,
        bold: (t: string) => t,
      },
      custom: async (factory: any) =>
        new Promise((resolve) => {
          let settled = false;
          let comp: any;
          const done = (val: unknown) => {
            if (settled) return;
            settled = true;
            comp?.dispose?.();
            resolve(val);
          };
          comp = factory({ requestRender: () => {} }, ctx.ui.theme, {}, done);
          const session = {
            render: (w = 80) => comp.render(w),
            sendKey: (k: string) => comp.handleInput?.(k),
          };
          if (customDriver) void customDriver(session);
        }),
    },
  };

  function makePi() {
    return {
      events,
      on(event: string, fn: (e: unknown, c: any) => unknown) {
        const list = handlers.get(event) ?? [];
        list.push(fn);
        handlers.set(event, list);
        return () => {};
      },
      registerTool(def: any) {
        tools.set(def.name, def);
      },
      registerCommand(name: string, def: any) {
        commands.set(name, def);
      },
      sendMessage(message: any, options?: any) {
        sentMessages.push({ message, options });
      },
      appendEntry() {},
      exec: async () => ({ stdout: "0::1:1\n", stderr: "", code: 0 }),
    } as any;
  }

  piBearingsExtension(makePi(), { now: () => clock, env: { TMUX: "/tmp/tmux-mock,1,0", TMUX_PANE: "%1" } });
  piSoundingsExtension(makePi(), { now: () => clock, agentDir: opts.agentDir });

  return {
    events,
    statusPills,
    sentMessages,
    notifications,
    advanceClock(ms: number) {
      clock += ms;
    },
    setCustomDriver(fn: typeof customDriver) {
      customDriver = fn;
    },
    async fire(eventName: string, payload: unknown) {
      const list = handlers.get(eventName) ?? [];
      for (const fn of list) {
        await fn(payload, ctx);
      }
    },
    async runTakeSounding(params: Record<string, unknown>) {
      const tool = tools.get("take_sounding");
      assert.ok(tool, "take_sounding must be registered");
      return tool.execute("call-demo", params, undefined, undefined, ctx);
    },
    async runSoundings(args = "") {
      const cmd = commands.get("soundings");
      assert.ok(cmd, "/soundings must be registered");
      return cmd.handler(args, ctx);
    },
  };
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pi-soundings-live-demo-"));
  const cwd = path.join(tempRoot, "workspace");
  const agentDir = path.join(tempRoot, "agent");
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(agentDir, { recursive: true });

  try {
    const host = createSharedExtensionHost({ cwd, agentDir, sessionId: "sess-live-demo" });
    await host.fire("session_start", { type: "session_start", reason: "startup" });

    // 1. Peer wake arrives while tmux pane is detached -> pi-bearings emits paneAttached: false
    await host.fire("before_agent_start", {
      type: "before_agent_start",
      messageType: "user",
      prompt: "[wake from graphite] run nightly export workload",
      systemPrompt: "SYS",
      systemPromptOptions: {},
    });

    // 2. Worker asks a reversible format question mid-workload -> 0ms fast-path to nisi ("jsonl")
    const exportAsk = await host.runTakeSounding({
      question: "Export metrics format?",
      options: [
        { id: "jsonl", label: "JSON Lines (.jsonl)" },
        { id: "csv", label: "CSV (.csv)" },
      ],
      recommended_id: "jsonl",
      rationale: "Preserves nested metadata without schema loss",
      reversible: true,
      reversible_default_id: "jsonl",
      reversal_plan: "Convert metrics.jsonl to metrics.csv and remove metrics.jsonl",
    });

    assert.equal(exportAsk.details.status, "nisi");
    assert.equal(exportAsk.details.resolvedBy, "reversible_default");
    assert.equal(exportAsk.details.chosenOptionId, "jsonl");

    // Simulate real workload artifact written under provisional nisi default
    const jsonlOut = path.join(cwd, "metrics.jsonl");
    fs.writeFileSync(jsonlOut, '{"metric":"latency_ms","value":42}\n', "utf8");

    // 3. Real pi-tribune Witness Probe check: MUST NOT see nisi default as human approval!
    const beforeHumanGet = await querySoundingResolution(host.events, exportAsk.details.soundingId);
    const beforeHumanList = await queryRecentSoundingResolutions(host.events);
    assert.equal(beforeHumanGet, undefined, "nisi default must never satisfy sounding_resolution_get");
    assert.equal(beforeHumanList.length, 0, "nisi default must never appear in sounding_resolution_list");

    // 4. pi-tribune Magistrate posts a non-blocking policy card via pi:soundings:ask
    host.events.emit("pi:soundings:ask", {
      protocol: 1,
      source: "pi-tribune",
      id: "mag-policy-demo",
      originatorRole: "magistrate",
      question: "Stipulate read-only sibling checks in this workspace?",
      options: [
        { id: "allow", label: "Stipulate allow" },
        { id: "ask", label: "Keep asking" },
      ],
      reversible: false,
    });

    // Footer pill distinguishes multi-originator counts cleanly
    const pill = host.statusPills.get("pi-soundings");
    assert.ok(pill?.includes("1 worker") && pill?.includes("1 magistrate"), `unexpected pill: ${pill}`);

    // 5. Human returns 2h later, opens /soundings, overrides Worker nisi -> CSV, answers Magistrate -> allow
    host.advanceClock(2 * 3_600_000);
    let sawWorkerAge = false;
    let sawMagistrateBadge = false;

    host.setCustomDriver(async (session) => {
      const card1 = session.render(100).join("\n");
      sawWorkerAge = card1.includes("[Worker]") && card1.includes("applied provisionally 2h ago");
      session.sendKey("2"); // Override jsonl -> csv

      const card2 = session.render(100).join("\n");
      sawMagistrateBadge = card2.includes("[Magistrate · pi-tribune]");
      session.sendKey("1"); // Answer allow

      session.sendKey("\r"); // Submit batch
    });

    await host.runSoundings();
    assert.equal(sawWorkerAge, true, "expected [Worker] + relative nisi age on Card 1");
    assert.equal(sawMagistrateBadge, true, "expected [Magistrate · pi-tribune] badge on Card 2");
    assert.equal(host.sentMessages.length, 1);
    assert.ok(String(host.sentMessages[0]!.message.content).includes("Convert metrics.jsonl to metrics.csv"));

    // 6. Execute reversal plan under override, then verify pi-tribune probes see resolvedBy: "human"
    fs.unlinkSync(jsonlOut);
    const csvOut = path.join(cwd, "metrics.csv");
    fs.writeFileSync(csvOut, "metric,value\nlatency_ms,42\n", "utf8");
    assert.equal(fs.existsSync(jsonlOut), false);
    assert.equal(fs.existsSync(csvOut), true);

    const afterHumanList = await queryRecentSoundingResolutions(host.events);
    assert.equal(afterHumanList.length, 2);
    assert.equal(afterHumanList.every((r) => r.resolvedBy === "human"), true);

    const overriddenLookup = await querySoundingResolution(host.events, exportAsk.details.soundingId);
    assert.equal(overriddenLookup?.status, "overridden");
    assert.equal(overriddenLookup?.chosenOptionId, "csv");

    console.log(
      JSON.stringify(
        {
          ok: true,
          soundingId: exportAsk.details.soundingId,
          provisionalDefault: "jsonl",
          overriddenTo: overriddenLookup?.chosenOptionId,
          pillObserved: pill,
          recentHumanCountForTribune: afterHumanList.length,
        },
        null,
        2,
      ),
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

await main();

/*
 * Outcome (2026-12-17):
 *   Executed via `node --experimental-strip-types scripts/ephemeral/2026-12-17-live_workload_nisi_demo.ts`.
 *   All assertions passed against real pi-bearings, pi-soundings, and pi-tribune modules:
 *   {
 *     "ok": true,
 *     "soundingId": "snd-mxrd38jk-b48dcc",
 *     "provisionalDefault": "jsonl",
 *     "overriddenTo": "csv",
 *     "pillObserved": "· soundings: 1 pending · 1 nisi (1 worker, 1 magistrate) (last: \"Stipulate read-only sib…\")",
 *     "recentHumanCountForTribune": 2
 *   }
 *   Verifies: away fast-path -> nisi workload -> pi-tribune probe safety -> originator grouping -> override reversal -> human resolution visibility.
 */
