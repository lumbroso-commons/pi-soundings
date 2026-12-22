import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  SoundingBookStore,
  computeCounts,
  formatSoundingsStatusPill,
  isRecordVisibleOnBranch,
  resolveSoundingsDir,
  slugifyCwd,
} from "../src/index.ts";
import { createTempAgentDir } from "./helpers/mock-pi.ts";

const tempDirs: string[] = [];

function makeAgentDir(): string {
  const dir = createTempAgentDir();
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("SoundingBookStore", () => {
  it("persists soundings atomically under $PI_CODING_AGENT_DIR/soundings/<cwd-slug>.json with 0600 permissions", () => {
    let clock = 1_700_000_000_000;
    const agentDir = makeAgentDir();
    const storeDir = resolveSoundingsDir({ env: { PI_CODING_AGENT_DIR: agentDir } });
    expect(storeDir).toBe(path.join(agentDir, "soundings"));

    const store = new SoundingBookStore({
      cwd: "/tmp/example-project",
      env: { PI_CODING_AGENT_DIR: agentDir },
      now: () => clock,
    });

    expect(store.filePath).toBe(
      path.join(agentDir, "soundings", `${slugifyCwd("/tmp/example-project")}.json`),
    );

    const created = store.create({
      source: "tool",
      question: "Which cache driver?",
      options: [
        { id: "mem", label: "In-memory" },
        { id: "sqlite", label: "SQLite" },
      ],
      reversible: true,
      reversibleDefaultId: "mem",
      reversalPlan: "Swap adapter behind Cache interface",
      timeoutMs: 120_000,
    });

    expect(created.status).toBe("pending");
    const stat = fs.statSync(store.filePath);
    expect(stat.mode & 0o777).toBe(0o600);

    // Reload from disk in a fresh store instance
    const reloaded = new SoundingBookStore({
      cwd: "/tmp/example-project",
      env: { PI_CODING_AGENT_DIR: agentDir },
      now: () => clock,
    });
    expect(reloaded.get(created.id)?.question).toBe("Which cache driver?");
  });

  it("enforces store-level safety invariant: refuses to mark irreversible sounding as nisi default", () => {
    const agentDir = makeAgentDir();
    const store = new SoundingBookStore({
      cwd: "/tmp/safety-project",
      agentDir,
    });

    const irrev = store.create({
      source: "tool",
      question: "Drop production table?",
      options: [
        { id: "drop", label: "Drop table" },
        { id: "keep", label: "Keep table" },
      ],
      reversible: false,
      timeoutMs: 60_000,
    });

    expect(() => store.markDefaulted(irrev.id, "keep", "Keep table")).toThrow(
      /Safety violation/i,
    );
    expect(store.get(irrev.id)?.status).toBe("pending");
  });

  it("tracks pending -> nisi -> absolute (ratified) and nisi -> overridden transitions cleanly", () => {
    let clock = 100_000;
    const agentDir = makeAgentDir();
    const store = new SoundingBookStore({
      cwd: "/tmp/transitions-project",
      agentDir,
      now: () => clock,
    });

    const s1 = store.create({
      id: "snd-1",
      source: "tool",
      question: "Format style?",
      options: [
        { id: "prettier", label: "Prettier" },
        { id: "biome", label: "Biome" },
      ],
      reversible: true,
      reversibleDefaultId: "biome",
      timeoutMs: 60_000,
    });

    const s2 = store.create({
      id: "snd-2",
      source: "tool",
      question: "Test runner?",
      options: [
        { id: "vitest", label: "Vitest" },
        { id: "node", label: "node --test" },
      ],
      reversible: true,
      reversibleDefaultId: "node",
      reversalPlan: "Update package.json test script",
      timeoutMs: 60_000,
    });

    clock += 5_000;
    const d1 = store.markDefaulted(s1.id, "biome", "Biome");
    const d2 = store.markDefaulted(s2.id, "node", "node --test");
    expect(d1.status).toBe("nisi");
    expect(d1.resolvedBy).toBe("reversible_default");
    expect(d2.status).toBe("nisi");

    // Ratify s1 (same option id)
    clock += 10_000;
    const rat = store.answer(s1.id, { optionId: "biome", note: "Looks good" });
    expect(rat.resolution).toBe("ratified");
    expect(rat.record.status).toBe("absolute");
    expect(rat.record.resolvedBy).toBe("human");
    expect(rat.record.note).toBe("Looks good");

    // Override s2 (different option id)
    clock += 2_000;
    const ovr = store.answer(s2.id, {
      optionId: "vitest",
      note: "Prefer Vitest fake timers",
    });
    expect(ovr.resolution).toBe("overridden");
    expect(ovr.previousOptionId).toBe("node");
    expect(ovr.record.status).toBe("overridden");
    expect(ovr.record.overriddenFromOptionId).toBe("node");
    expect(ovr.record.chosenOptionId).toBe("vitest");
    expect(ovr.record.note).toBe("Prefer Vitest fake timers");

    // clearResolved removes absolute/overridden while keeping pending/nisi
    const s3 = store.create({
      id: "snd-3",
      source: "tool",
      question: "Pending item",
      options: [{ id: "a", label: "A" }],
      reversible: false,
      timeoutMs: 60_000,
    });

    const removed = store.clearResolved();
    expect(removed).toBe(2);
    expect(store.listAll().map((r) => r.id)).toEqual([s3.id]);
  });

  it("filters branch-anchored soundings against active session branch entries", () => {
    const agentDir = makeAgentDir();
    const store = new SoundingBookStore({ cwd: "/tmp/branch-project", agentDir });

    const onMain = store.create({
      id: "snd-main",
      sessionId: "sess-1",
      branchAnchorId: "entry-main-2",
      source: "tool",
      question: "Main branch question",
      options: [{ id: "a", label: "A" }],
      reversible: false,
      timeoutMs: 60_000,
    });
    const onAlt = store.create({
      id: "snd-alt",
      sessionId: "sess-1",
      branchAnchorId: "entry-alt-3",
      source: "tool",
      question: "Alt branch question",
      options: [{ id: "a", label: "A" }],
      reversible: false,
      timeoutMs: 60_000,
    });

    const mainBranch = new Set(["entry-1", "entry-main-2"]);
    expect(isRecordVisibleOnBranch(onMain, "sess-1", mainBranch)).toBe(true);
    expect(isRecordVisibleOnBranch(onAlt, "sess-1", mainBranch)).toBe(false);

    const visible = store.listForBranch("sess-1", mainBranch);
    expect(visible.map((r) => r.id)).toEqual(["snd-main"]);
  });

  it("formats status pill strictly as monochrome counts + snippet and returns undefined when zero actionable", () => {
    const emptyCounts = computeCounts([]);
    expect(formatSoundingsStatusPill(emptyCounts)).toBeUndefined();

    const both = formatSoundingsStatusPill({
      pending: 1,
      nisi: 2,
      absolute: 3,
      overridden: 1,
      cancelled: 0,
      actionable: 3,
      total: 7,
    });
    expect(both).toBe("[soundings: 1 pending · 2 nisi]");

    const oneNisi = formatSoundingsStatusPill(
      { pending: 0, nisi: 1, absolute: 0, overridden: 0, cancelled: 0, actionable: 1, total: 1 },
      [
        {
          id: "snd-1",
          createdAt: 100,
          updatedAt: 100,
          source: "tool",
          question: "Should nisi defaults write TECHNICAL-DEBT receipts?",
          options: [{ id: "a", label: "A" }],
          reversible: true,
          timeoutMs: 60_000,
          status: "nisi",
        },
      ],
    );
    expect(oneNisi).toBe('[soundings: 1 nisi ("Should nisi defaults writ…")]');

    // Regression: joined after pi-bearings's trailing "·" must never produce "· ·" double center point
    const joinedWithBearings = ["Written at 20:56:39 (1m ago) ·", oneNisi].join(" ");
    expect(joinedWithBearings).not.toContain("· ·");
    expect(joinedWithBearings).toBe(
      'Written at 20:56:39 (1m ago) · [soundings: 1 nisi ("Should nisi defaults writ…")]',
    );

    const multiLast = formatSoundingsStatusPill(
      { pending: 1, nisi: 1, absolute: 0, overridden: 0, cancelled: 0, actionable: 2, total: 2 },
      [
        {
          id: "snd-older",
          createdAt: 100,
          updatedAt: 100,
          source: "tool",
          question: "Older question",
          options: [{ id: "a", label: "A" }],
          reversible: true,
          timeoutMs: 60_000,
          status: "nisi",
        },
        {
          id: "snd-newer",
          createdAt: 150,
          updatedAt: 200,
          source: "tool",
          question: "Newer updated item",
          options: [{ id: "a", label: "A" }],
          reversible: false,
          timeoutMs: 60_000,
          status: "pending",
        },
      ],
    );
    expect(multiLast).toBe('[soundings: 1 pending · 1 nisi (last: "Newer updated item")]');
  });
});
