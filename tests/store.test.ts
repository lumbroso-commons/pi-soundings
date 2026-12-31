import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  SoundingBookStore,
  buildChosenOptionDetails,
  computeCounts,
  computeDisplayOrder,
  filterQueryRecords,
  formatSoundingsStatusPill,
  getOrderedDisplayOptions,
  isRecordVisibleOnBranch,
  normalizeSoundingPetname,
  parseAskEvent,
  parseHailEvent,
  resolveSoundingsDir,
  slugifyCwd,
  stripNumericPrefix,
  toResolutionSummary,
} from "../src/index.ts";
import { renderBoundedViewport } from "../src/viewport.ts";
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
    // Append-only invariant: cleared records stay archived on disk (includeArchived: true)
    expect(store.listAll({ includeArchived: true }).map((r) => r.id)).toEqual([s1.id, s2.id, s3.id]);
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
      superseded: 0,
      lapsed: 0,
      actionable: 3,
      total: 7,
    });
    expect(both).toBe("[soundings: 1 pending · 2 nisi]");

    const oneNisi = formatSoundingsStatusPill(
      { pending: 0, nisi: 1, absolute: 0, overridden: 0, cancelled: 0, superseded: 0, lapsed: 0, actionable: 1, total: 1 },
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
      { pending: 1, nisi: 1, absolute: 0, overridden: 0, cancelled: 0, superseded: 0, lapsed: 0, actionable: 2, total: 2 },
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

describe("ADR-0006 & ADR-0007 protocol-v1, multi-select, petnames, and threat-model scenarios (S1-S4c)", () => {
  it("S1: projects bounded operative context and chosenOptionDescription/Preview while keeping persuasion omitted", () => {
    const agentDir = makeAgentDir();
    const store = new SoundingBookStore({ cwd: "/tmp/s1-project", agentDir });

    const created = store.create({
      id: "snd-7f2a",
      source: "tool",
      question: "Proceed with the cutover deployment?",
      context:
        "Target ONLY staging.workprint.dev. Keep legacy host serving; ZERO database schema migrations in this window.",
      options: [
        {
          id: "approve",
          label: "Approve cutover",
          description: "Blue/green static & worker deploy only",
          preview: "./scripts/deploy.sh --env=staging --skip-migrations",
        },
        { id: "hold", label: "Hold until tomorrow" },
      ],
      recommendedId: "approve",
      rationale: "Staging tests green",
      confidence: "0.90 — because smoke suite passed",
      ifWrong: "Roll back worker route",
      reversible: false,
      timeoutMs: 120_000,
    });
    const answered = store.answer(created.id, { optionId: "approve" }).record;
    const summary = toResolutionSummary(answered) as unknown as Record<string, unknown>;

    expect(summary.context).toContain("Target ONLY staging.workprint.dev");
    expect(summary.chosenOptionDescription).toBe("Blue/green static & worker deploy only");
    expect(summary.chosenOptionPreview).toBe(
      "./scripts/deploy.sh --env=staging --skip-migrations",
    );
    expect(summary.scopeTruncated).toBeUndefined();
    expect(summary.rationale).toBeUndefined();
    expect(summary.confidence).toBeUndefined();
    expect(summary.ifWrong).toBeUndefined();

    // Long context & preview trigger explicit truncation marker
    const longCreated = store.create({
      id: "snd-long",
      source: "tool",
      question: "Long scope test",
      context: "A".repeat(1_250),
      options: [
        {
          id: "a",
          label: "Opt A",
          description: "D".repeat(650),
        },
      ],
      reversible: false,
      timeoutMs: 60_000,
    });
    const longAns = store.answer(longCreated.id, { optionId: "a" }).record;
    const longSummary = toResolutionSummary(longAns);
    expect(longSummary.scopeTruncated).toBe(true);
    expect(longSummary.context!.length).toBeLessThanOrEqual(1_000);
    expect(longSummary.context!.endsWith("… [truncated]")).toBe(true);
    expect(longSummary.chosenOptionDescription!.length).toBeLessThanOrEqual(500);
    expect(longSummary.chosenOptionDescription!.endsWith("… [truncated]")).toBe(true);
  });

  it("S2: records canonical chosenOptionIds, negative uncheckedOptionIds, and composable __custom__ in chosenOptionDetails with water-fill budget", () => {
    const agentDir = makeAgentDir();
    const store = new SoundingBookStore({ cwd: "/tmp/s2-project", agentDir });

    const created = store.create({
      id: "snd-s2",
      source: "tool",
      question: "Which podcast episodes should we publish?",
      options: [
        { id: "ep-01", label: "Episode 1", description: "Mastered", preview: "publish ep-01" },
        { id: "ep-02", label: "Episode 2", description: "Embargoed guest" },
        { id: "ep-03", label: "Episode 3", description: "Needs pre-roll edit", preview: "publish ep-03" },
      ],
      allowMultiple: true,
      reversible: false,
      timeoutMs: 120_000,
    });

    // Pass selections out of canonical order + __custom__
    const outcome = store.answer(created.id, {
      optionIds: ["ep-03", "__custom__", "ep-01"],
      customAnswerLabel: "ep-03: strip sponsor pre-roll first",
    });

    expect(outcome.record.chosenOptionId).toBeUndefined();
    expect(outcome.record.chosenOptionIds).toEqual(["ep-01", "ep-03", "__custom__"]);
    expect(outcome.record.uncheckedOptionIds).toEqual(["ep-02"]);
    expect(outcome.record.isCustomAnswer).toBe(true);

    const summary = toResolutionSummary(outcome.record);
    expect(summary.chosenOptionId).toBeUndefined();
    expect(summary.chosenOptionIds).toEqual(["ep-01", "ep-03", "__custom__"]);
    expect(summary.uncheckedOptionIds).toEqual(["ep-02"]);
    expect(summary.chosenOptionDetails).toEqual([
      { id: "ep-01", label: "Episode 1", description: "Mastered", preview: "publish ep-01" },
      { id: "ep-03", label: "Episode 3", description: "Needs pre-roll edit", preview: "publish ep-03" },
      { id: "__custom__", label: "ep-03: strip sponsor pre-roll first" },
    ]);

    // Water-fill guarantees every selected option's { id, label } survives even when opt 1 is huge
    const huge = store.create({
      id: "snd-waterfill",
      source: "tool",
      question: "Batch",
      options: [
        { id: "o1", label: "First", description: "X".repeat(1_800) },
        { id: "o2", label: "Second", description: "Short ok" },
        { id: "o3", label: "Third", preview: "keep me" },
      ],
      allowMultiple: true,
      reversible: false,
      timeoutMs: 60_000,
    });
    const hugeAns = store.answer(huge.id, { optionIds: ["o1", "o2", "o3"] }).record;
    const built = buildChosenOptionDetails(hugeAns, ["o1", "o2", "o3"]);
    expect(built.truncated).toBe(true);
    expect(built.details.map((d) => d.id)).toEqual(["o1", "o2", "o3"]);
    expect(built.details[1]!.description).toBe("Short ok");
    expect(built.details[2]!.preview).toBe("keep me");
    expect(built.details[0]!.description!.endsWith("… [truncated]")).toBe(true);
  });

  it("S3a & S3b: preserves immutable supersession chain, filters list vs by-ID redirects, and enforces reversible: false lock", () => {
    let clock = 500_000;
    const agentDir = makeAgentDir();
    const store = new SoundingBookStore({
      cwd: "/tmp/s3-project",
      agentDir,
      now: () => clock,
    });

    const v1 = store.create({
      id: "snd-100",
      source: "tool",
      petname: "image-budget",
      question: "Approve paid image generation up to $30 across Chapters 1-4?",
      options: [
        { id: "approve", label: "Approve ($30, Ch 1-4)" },
        { id: "deny", label: "Decline" },
      ],
      reversible: false,
      timeoutMs: 120_000,
    });
    expect(v1.petname).toBe("SND-IMAGE-BUDGET");
    store.answer(v1.id, { optionId: "approve" });

    // S3a: draft amendment snd-101 leaves snd-100 active until human ratifies, and locks reversible: false (S3b)
    clock += 10_000;
    const v2 = store.create({
      id: "snd-101",
      source: "tool",
      amendsId: "image-budget",
      question: "Narrow paid image generation to $15, Chapters 1-2 ONLY?",
      options: [
        { id: "approve", label: "Approve ($15, Ch 1-2)" },
        { id: "deny", label: "Decline" },
      ],
      // Attempt S3b 2:00 AM downgrade to reversible: true
      reversible: true,
      reversibleDefaultId: "approve",
      timeoutMs: 120_000,
    });

    expect(v2.reversible).toBe(false);
    expect(v2.reversibleDefaultId).toBeUndefined();
    expect(() => store.markDefaulted(v2.id, "approve")).toThrow(/Safety violation/i);

    // Pending amendment must NOT shadow active grant when resolved via SND-IMAGE-BUDGET!
    const viaPetnameBeforeRatify = store.resolve("SND-IMAGE-BUDGET");
    expect(viaPetnameBeforeRatify?.id).toBe("snd-100");
    expect(viaPetnameBeforeRatify?.pendingAmendmentId).toBe("snd-101");

    // Anti-diamond guard: second concurrent amendment off snd-100 throws
    expect(() =>
      store.create({
        id: "snd-102",
        source: "tool",
        amendsId: "snd-100",
        question: "Concurrent hijack",
        options: [{ id: "approve", label: "Approve" }],
        reversible: false,
        timeoutMs: 60_000,
      }),
    ).toThrow(/concurrent pending amendment/i);

    // Human ratifies snd-101 -> snd-100 atomically becomes superseded
    clock += 5_000;
    const ansV2 = store.answer(v2.id, { optionId: "approve" });
    expect(ansV2.supersededRecord?.status).toBe("superseded");
    expect(ansV2.supersededRecord?.supersededById).toBe("snd-101");
    expect(store.resolve("SND-IMAGE-BUDGET")?.id).toBe("snd-101");

    // By-ID query for snd-100 returns scope-free redirect even with resolvedBy: "human"
    const all = store.listAll();
    const byId = filterQueryRecords(all, { soundingId: "snd-100", resolvedBy: "human" });
    expect(byId).toHaveLength(1);
    const redirectSummary = toResolutionSummary(byId[0]!);
    expect(redirectSummary.status).toBe("superseded");
    expect(redirectSummary.supersededById).toBe("snd-101");
    expect(redirectSummary.chosenOptionId).toBeUndefined();
    expect(redirectSummary.question).toBe("[superseded — verify supersededById]");

    // List query excludes superseded/cancelled tombstones
    const listed = filterQueryRecords(all, { resolvedBy: "human" });
    expect(listed.map((r) => r.id)).toEqual(["snd-101"]);

    // Anti-hijack: unrelated sounding cannot claim SND-IMAGE-BUDGET
    expect(() =>
      store.create({
        source: "tool",
        petname: "SND-IMAGE-BUDGET",
        question: "Hijack?",
        options: [{ id: "x", label: "X" }],
        reversible: false,
        timeoutMs: 60_000,
      }),
    ).toThrow(/already claimed/i);
  });

  it("S4a-S4c: computes disk-verified anti-gaslighting amendmentDiff across unchanged, patched preview, and question swap", () => {
    const agentDir = makeAgentDir();
    const store = new SoundingBookStore({ cwd: "/tmp/s4-project", agentDir });

    const base = store.create({
      id: "snd-200",
      source: "tool",
      petname: "public-podcasts",
      question: "Which rendered episodes should we publish to the public RSS feed?",
      context: "Audio mastered; public release.",
      options: [
        { id: "ep-1", label: "ep-1 (Pilot)", preview: "publish --feed=public ep-1" },
        { id: "ep-2", label: "ep-2 (Needs trim)", preview: "publish --feed=public ep-2" },
        { id: "ep-3", label: "ep-3 (Architecture)", preview: "publish --feed=subscribers-only ep-3" },
      ],
      allowMultiple: true,
      reversible: false,
      timeoutMs: 120_000,
    });
    store.answer(base.id, { optionIds: ["ep-1", "ep-3"] });

    // S4a: Same Q & C, ep-1 completed, ep-3 unchanged -> only ep-3 pre-approved, ep-4/ep-5 added
    const s4a = store.create({
      id: "snd-201",
      source: "tool",
      amendsId: "public-podcasts",
      completedIds: ["ep-1"],
      question: "Which rendered episodes should we publish to the public RSS feed?",
      context: "Audio mastered; public release.",
      options: [
        { id: "ep-1", label: "ep-1 (Pilot)", preview: "publish --feed=public ep-1" },
        { id: "ep-2", label: "ep-2 (Needs trim)", preview: "publish --feed=public ep-2" },
        { id: "ep-3", label: "ep-3 (Architecture)", preview: "publish --feed=subscribers-only ep-3" },
        { id: "ep-4", label: "ep-4 (Thresholds)" },
        { id: "ep-5", label: "ep-5 (Soundings)" },
      ],
      allowMultiple: true,
      reversible: false,
      timeoutMs: 120_000,
    });
    expect(s4a.amendmentDiff?.questionChanged).toBe(false);
    expect(s4a.amendmentDiff?.contextChanged).toBe(false);
    expect(s4a.amendmentDiff?.unchangedApprovedIds).toEqual(["ep-3"]);
    expect(s4a.amendmentDiff?.completedIds).toEqual(["ep-1"]);
    expect(s4a.amendmentDiff?.addedOptionIds).toEqual(["ep-4", "ep-5"]);

    // Revoke draft snd-201 to test S4b & S4c cleanly off snd-200
    const rev = store.revoke(s4a.id, "Discard draft");
    expect(rev.record.status).toBe("cancelled");
    expect(store.get(base.id)?.pendingAmendmentId).toBeUndefined();

    // S4b: Quiet preview patch on ep-3 revokes its prior [x]
    const s4b = store.create({
      id: "snd-202",
      source: "tool",
      amendsId: "snd-200",
      question: "Which rendered episodes should we publish to the public RSS feed?",
      context: "Audio mastered; public release.",
      options: [
        { id: "ep-1", label: "ep-1 (Pilot)", preview: "publish --feed=public ep-1" },
        { id: "ep-2", label: "ep-2 (Needs trim)", preview: "publish --feed=public ep-2" },
        { id: "ep-3", label: "ep-3 (Architecture)", preview: "publish --feed=public-twitter-blast ep-3" },
      ],
      allowMultiple: true,
      reversible: false,
      timeoutMs: 120_000,
    });
    expect(s4b.amendmentDiff?.patchedOptionIds).toEqual(["ep-3"]);
    expect(s4b.amendmentDiff?.unchangedApprovedIds).toEqual(["ep-1"]);
    store.revoke(s4b.id);

    // S4c: Verb swap in question resets ALL prior approvals to unchecked
    const s4c = store.create({
      id: "snd-203",
      source: "tool",
      amendsId: "snd-200",
      question: "Which episodes should we DELETE PERMANENTLY FROM S3?",
      context: "Audio mastered; public release.",
      options: [
        { id: "ep-1", label: "ep-1 (Pilot)", preview: "publish --feed=public ep-1" },
        { id: "ep-2", label: "ep-2 (Needs trim)", preview: "publish --feed=public ep-2" },
        { id: "ep-3", label: "ep-3 (Architecture)", preview: "publish --feed=subscribers-only ep-3" },
      ],
      allowMultiple: true,
      reversible: false,
      timeoutMs: 120_000,
    });
    expect(s4c.amendmentDiff?.questionChanged).toBe(true);
    expect(s4c.amendmentDiff?.unchangedApprovedIds).toEqual([]);
  });

  it("enforces 3-zone option.anchor + never-reshuffle displayOrder across amendments and parses snake_case ask events", () => {
    const options = [
      { id: "top-1", label: "1. Approve all", anchor: "top" as const },
      { id: "m-1", label: "2. Option M1" },
      { id: "m-2", label: "3. Option M2" },
      { id: "m-3", label: "4. Option M3" },
      { id: "bot-1", label: "5. Defer", anchor: "bottom" as const },
    ];
    const order1 = computeDisplayOrder(options, { randomize: true, rng: () => 0.1 });
    expect(order1[0]).toBe("top-1");
    expect(order1[order1.length - 1]).toBe("bot-1");
    expect(stripNumericPrefix("2. Option M1")).toBe("Option M1");

    const agentDir = makeAgentDir();
    const store = new SoundingBookStore({ cwd: "/tmp/order-project", agentDir });
    const first = store.create({
      id: "snd-ord-1",
      source: "tool",
      question: "Order test",
      options,
      randomizeOptions: true,
      rng: () => 0.1,
      reversible: false,
      timeoutMs: 60_000,
    });
    store.answer(first.id, { optionId: "m-1" });

    // Amendment adds m-4: surviving middle items MUST keep exact prior displayOrder
    const second = store.create({
      id: "snd-ord-2",
      source: "tool",
      amendsId: first.id,
      question: "Order test",
      options: [...options, { id: "m-4", label: "New M4" }],
      randomizeOptions: true,
      rng: () => 0.9,
      reversible: false,
      timeoutMs: 60_000,
    });
    const survivingMiddle = second.displayOrder!.filter((id) =>
      ["m-1", "m-2", "m-3"].includes(id),
    );
    const initialMiddle = first.displayOrder!.filter((id) =>
      ["m-1", "m-2", "m-3"].includes(id),
    );
    expect(survivingMiddle).toEqual(initialMiddle);
    expect(getOrderedDisplayOptions(second).at(-1)?.id).toBe("bot-1");

    expect(normalizeSoundingPetname("public-podcasts")).toBe("SND-PUBLIC-PODCASTS");
    const parsed = parseAskEvent({
      protocol: 1,
      source: "workprint",
      question: "Publish?",
      options: [
        { id: "a", label: "A", anchor: "top" },
        { id: "b", label: "B" },
      ],
      allow_multiple: true,
      min_selections: 0,
      max_selections: 2,
      recommended_ids: ["a"],
      reversible: true,
      reversible_default_ids: ["a"],
      randomize_options: true,
      petname: "public-podcasts",
      amends_id: "snd-200",
      completed_ids: ["a"],
    });
    expect(parsed?.allowMultiple).toBe(true);
    expect(parsed?.minSelections).toBe(0);
    expect(parsed?.maxSelections).toBe(2);
    expect(parsed?.recommendedIds).toEqual(["a"]);
    expect(parsed?.reversibleDefaultIds).toEqual(["a"]);
    expect(parsed?.randomizeOptions).toBe(true);
    expect(parsed?.petname).toBe("public-podcasts");
    expect(parsed?.amendsId).toBe("snd-200");
    expect(parsed?.completedIds).toEqual(["a"]);
    expect(parsed?.options[0]?.anchor).toBe("top");
  });

  describe("Regression tests", () => {
    it("preserves reversible_default_ids: [] as a valid empty nisi default across protocol-v1 and store", () => {
      // Catch #1 (Facet 4 review, 2026-12-29): .length > 0 guards stripped [] to undefined,
      // disabling reversible auto-default when 0 optional extras is the safest nisi default.
      const parsed = parseAskEvent({
        protocol: 1,
        source: "workprint",
        question: "Enable optional extras?",
        options: [
          { id: "a", label: "Extra A" },
          { id: "b", label: "Extra B" },
        ],
        allow_multiple: true,
        min_selections: 0,
        reversible: true,
        reversible_default_ids: [],
      });
      expect(parsed?.reversibleDefaultIds).toEqual([]);

      const agentDir = makeAgentDir();
      const store = new SoundingBookStore({ cwd: "/tmp/empty-nisi-reg", agentDir });
      const created = store.create({
        id: "snd-empty-nisi",
        source: "tool",
        question: "Enable optional extras?",
        options: [
          { id: "a", label: "Extra A" },
          { id: "b", label: "Extra B" },
        ],
        allowMultiple: true,
        minSelections: 0,
        reversible: true,
        reversibleDefaultIds: [],
        timeoutMs: 60_000,
      });
      expect(created.reversibleDefaultIds).toEqual([]);

      const defaulted = store.markDefaultedMulti(created.id, []);
      expect(defaulted.status).toBe("nisi");
      expect(defaulted.chosenOptionIds).toEqual([]);
      expect(defaulted.uncheckedOptionIds).toEqual(["a", "b"]);
    });

    it("soft-archives resolved entries in clearResolved() without destroying append-only lineage or SND-* uniqueness", () => {
      // Catch #2 (Facet 4 review, 2026-12-29): clearResolved() physically deleted records from disk,
      // breaking pi:soundings:query, amends_id diffs, and SND-<HANDLE> uniqueness.
      const agentDir = makeAgentDir();
      const store = new SoundingBookStore({ cwd: "/tmp/soft-archive-reg", agentDir });
      const grant = store.create({
        id: "snd-grant",
        source: "tool",
        petname: "standing-scope",
        question: "Approve staging deploys?",
        options: [{ id: "yes", label: "Yes" }],
        reversible: false,
        timeoutMs: 60_000,
      });
      store.answer(grant.id, { optionId: "yes" });

      const archived = store.clearResolved();
      expect(archived).toBe(1);
      expect(store.listAll()).toHaveLength(0);
      expect(store.listAll({ includeArchived: true })).toHaveLength(1);
      expect(store.get(grant.id)?.archivedAt).toBeTypeOf("number");
      expect(store.resolve("SND-STANDING-SCOPE")?.id).toBe(grant.id);

      // Unrelated creation cannot hijack an archived SND-<HANDLE>
      expect(() =>
        store.create({
          source: "tool",
          petname: "SND-STANDING-SCOPE",
          question: "Hijack archived petname?",
          options: [{ id: "x", label: "X" }],
          reversible: false,
          timeoutMs: 60_000,
        }),
      ).toThrow(/already claimed/i);

      // Amending the archived record via amends_id still computes prior approved diff cleanly
      const amended = store.create({
        source: "tool",
        amendsId: "SND-STANDING-SCOPE",
        question: "Approve staging deploys?",
        options: [
          { id: "yes", label: "Yes" },
          { id: "canary", label: "Canary" },
        ],
        reversible: false,
        timeoutMs: 60_000,
      });
      expect(amended.amendmentDiff?.unchangedApprovedIds).toEqual(["yes"]);
    });

    it("ADR-0008: marks unanswered hails as status: 'lapsed' distinct from 'cancelled', excludes them from actionable/human queries, and soft-archives them", () => {
      let clock = 800_000;
      const agentDir = makeAgentDir();
      const store = new SoundingBookStore({
        cwd: "/tmp/hail-lapsed",
        agentDir,
        now: () => clock,
      });

      const hail = parseHailEvent({
        protocol: 1,
        source: "pi-tribune",
        originatorKind: "oversight",
        question: "Allow rm -rf build-cache/?",
        options: [
          { id: "deny_and_adapt", label: "Deny — agent adapts" },
          { id: "allow_once", label: "Allow once" },
        ],
        failClosedOptionId: "deny_and_adapt",
        onUnanswered: "lapse",
        timeoutMs: 120_000,
        claim: () => {},
      });
      expect(hail?.failClosedOptionId).toBe("deny_and_adapt");
      expect(hail?.onUnanswered).toBe("lapse");

      const rec = store.create({
        id: "snd-hail-1",
        source: "event",
        requester: hail!.source,
        originatorKind: hail!.originatorKind!,
        question: hail!.question,
        options: hail!.options,
        reversible: false,
        failClosedOptionId: hail!.failClosedOptionId!,
        onUnanswered: hail!.onUnanswered!,
        timeoutMs: 120_000,
      });

      clock += 120_000;
      const lapsed = store.markLapsed(rec.id, {
        failClosedOptionId: "deny_and_adapt",
        fastPathReason: "countdown_expired",
      });
      expect(lapsed.status).toBe("lapsed");
      expect(lapsed.lapsedAt).toBe(920_000);
      expect(lapsed.resolvedBy).toBeUndefined();
      expect(lapsed.failClosedOptionId).toBe("deny_and_adapt");

      const counts = store.counts();
      expect(counts.lapsed).toBe(1);
      expect(counts.cancelled).toBe(0);
      expect(counts.actionable).toBe(0);

      // Excluded from resolvedBy: "human" queries, visible via by-ID store lookup
      expect(filterQueryRecords(store.listAll(), { resolvedBy: "human" })).toHaveLength(0);
      expect(store.get(rec.id)?.status).toBe("lapsed");

      // clearResolved soft-archives lapsed entries while keeping append-only disk history intact
      expect(store.clearResolved()).toBe(1);
      expect(store.listAll()).toHaveLength(0);
      expect(store.listAll({ includeArchived: true })).toHaveLength(1);
    });

    it("renderBoundedViewport clamps single oversized choice blocks cleanly to maxRows", () => {
      const giantBlock = Array.from({ length: 30 }, (_, i) => `     line ${i}`);
      const res = renderBoundedViewport({
        termRows: 24,
        topLines: ["top-1", "top-2", ""],
        choiceBlocks: [["1. Short"], giantBlock, ["3. Tail"]],
        bottomLines: ["", "help", "rule"],
        focusedChoiceIdx: 1,
        prevScrollStart: 0,
        totalOptionCount: 3,
      });
      expect(res.lines.length).toBeLessThanOrEqual(res.maxRows);
      expect(res.lines).toContain("     …");
      expect(res.lines).toContain("help");
    });
  });
});
