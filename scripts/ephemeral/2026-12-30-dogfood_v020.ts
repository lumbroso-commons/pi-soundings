/**
 * Context: End-to-end dogfood script for pi-soundings@0.2.0 across bare-Node CLI
 * (`src/cli.ts`), bare-Node MCP stdio server (`src/mcp.ts`), and `protocol: 1`
 * event bus contracts (`pi:soundings:hail`, `status: "lapsed"`, `SND-<HANDLE>`
 * petnames, `chosenOptionDetails` water-filling, `"superseded"` redirects, and
 * `clearResolved()` soft-archiving) in an isolated temp workspace.
 *
 * Run: node scripts/ephemeral/2026-12-30-dogfood_v020.ts
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import piSoundingsExtension, { SoundingBookStore } from "../../src/index.ts";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pi-soundings-dogfood-020-"));
const agentDir = path.join(tmpRoot, "agent");
const cwd = path.join(tmpRoot, "workspace");
fs.mkdirSync(agentDir, { recursive: true });
fs.mkdirSync(cwd, { recursive: true });

const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, SEAT_ALIAS: "fathom" };

function runCli(args: string[]): string {
  return execFileSync(process.execPath, ["src/cli.ts", ...args, "--cwd", cwd], {
    env,
    encoding: "utf8",
  });
}

async function runMcpRoundtrip(): Promise<void> {
  const child = spawn(process.execPath, [path.resolve("src/mcp.ts")], { env, cwd });
  child.stderr.pipe(process.stderr);
  const rl = createInterface({ input: child.stdout });
  const pending = new Map<number, (msg: any) => void>();

  rl.on("line", (line) => {
    const parsed = JSON.parse(line);
    if (typeof parsed.id === "number" && pending.has(parsed.id)) {
      pending.get(parsed.id)!(parsed);
      pending.delete(parsed.id);
    }
  });

  const rpc = (id: number, method: string, params?: Record<string, unknown>) =>
    new Promise<any>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`MCP rpc timeout on id=${id} ${method}`)), 3_000);
      pending.set(id, (msg) => {
        clearTimeout(t);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  const init = await rpc(1, "initialize", { protocolVersion: "2024-11-05" });
  assert.equal(init.result.serverInfo.version, "0.2.0");

  const emptyNisi = await rpc(2, "tools/call", {
    name: "take_sounding",
    arguments: {
      question: "Enable optional dogfood extras?",
      petname: "dogfood-extras",
      allow_multiple: true,
      min_selections: 0,
      reversible: true,
      reversible_default_ids: [],
      options: [
        { id: "trace", label: "Trace logs" },
        { id: "metrics", label: "Timing metrics" },
      ],
      cwd,
    },
  });
  const text = emptyNisi.result.content[0].text as string;
  assert.match(text, /"status": "nisi"/);
  assert.match(text, /"petname": "SND-DOGFOOD-EXTRAS"/);
  assert.match(text, /"chosenOptionIds": \[\]/);

  const got = await rpc(3, "tools/call", {
    name: "get_sounding",
    arguments: { sounding_id: "dogfood-extras", cwd },
  });
  const gotJson = JSON.parse(got.result.content[0].text);
  assert.equal(gotJson.petname, "SND-DOGFOOD-EXTRAS");

  rl.close();
  child.stdin.end();
  child.kill();
}

async function runHailAndQueryCheck(): Promise<void> {
  const listeners = new Map<string, Array<(d: unknown) => void>>();
  const emitted: Array<{ channel: string; data: unknown }> = [];
  const piMock: any = {
    on: () => {},
    registerTool: () => {},
    registerCommand: () => {},
    sendMessage: () => {},
    events: {
      on(ch: string, fn: (d: unknown) => void) {
        const list = listeners.get(ch) ?? [];
        list.push(fn);
        listeners.set(ch, list);
      },
      emit(ch: string, d: unknown) {
        emitted.push({ channel: ch, data: d });
        for (const fn of listeners.get(ch) ?? []) fn(d);
      },
    },
  };

  piSoundingsExtension(piMock, { agentDir, env: {} });
  let claimed: Promise<any> | undefined;
  // No activeCtx/UI -> fails closed immediately to "lapsed"
  piMock.events.emit("pi:soundings:hail", {
    protocol: 1,
    source: "pi-tribune",
    originatorKind: "oversight",
    question: "Allow destructive clean?",
    options: [
      { id: "deny_and_adapt", label: "Deny — agent adapts" },
      { id: "allow_once", label: "Allow once" },
    ],
    failClosedOptionId: "deny_and_adapt",
    onUnanswered: "lapse",
    claim: (p: Promise<any>) => {
      claimed = p;
    },
  });
  assert.ok(claimed, "pi:soundings:hail claim() should run synchronously");
  const hailRes = await claimed;
  assert.equal(hailRes.status, "lapsed");
  assert.equal(hailRes.chosenOptionId, "deny_and_adapt");
}

try {
  // 1. CLI flow: ask -> answer -> amend -> get -> revoke
  const created = JSON.parse(
    runCli([
      "ask",
      "--question",
      "Ship v0.2.0 targets?",
      "--option",
      "npm:Publish npm",
      "--option",
      "gh:GitHub Release",
      "--allow-multiple",
      "--petname",
      "release-targets",
      "--json",
    ]),
  );
  assert.equal(created.petname, "SND-RELEASE-TARGETS");

  const ans1 = JSON.parse(
    runCli(["answer", "SND-RELEASE-TARGETS", "--option", "npm", "--json"]),
  );
  assert.deepEqual(ans1.record.chosenOptionIds, ["npm"]);
  assert.deepEqual(ans1.record.uncheckedOptionIds, ["gh"]);

  const amendDraft = JSON.parse(
    runCli([
      "amend",
      "release-targets",
      "--question",
      "Ship v0.2.0 targets?",
      "--option",
      "npm:Publish npm",
      "--option",
      "gh:GitHub Release",
      "--option",
      "brew:Homebrew tap",
      "--allow-multiple",
      "--json",
    ]),
  );
  assert.deepEqual(amendDraft.amendmentDiff.unchangedApprovedIds, ["npm"]);

  // Anti-shadowing check: active grant still resolves before draft ratification
  const activeBefore = JSON.parse(runCli(["get", "SND-RELEASE-TARGETS", "--json"]));
  assert.equal(activeBefore.id, created.id);
  assert.equal(activeBefore.pendingAmendmentId, amendDraft.id);

  // Ratify amendment -> old record becomes superseded
  runCli(["answer", amendDraft.id, "--option", "npm", "--option", "gh", "--json"]);
  const oldSnapshot = JSON.parse(runCli(["get", created.id, "--json"]));
  assert.equal(oldSnapshot.status, "superseded");
  assert.equal(oldSnapshot.supersededById, amendDraft.id);

  // 2. Bare-Node MCP stdio server check
  await runMcpRoundtrip();

  // 3. Hail -> lapsed check + soft-archive check
  await runHailAndQueryCheck();

  const store = new SoundingBookStore({ cwd, agentDir });
  const archivedCount = store.clearResolved();
  assert.ok(archivedCount >= 2);
  assert.equal(store.listAll().filter((r) => r.status === "superseded").length, 0);
  assert.ok(store.listAll({ includeArchived: true }).some((r) => r.status === "superseded"));

  console.log("✅ pi-soundings@0.2.0 live dogfood passed (CLI + MCP stdio + hail/lapsed + soft-archive)");
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

/**
 * Outcome (2026-12-30):
 * - Ran `node scripts/ephemeral/2026-12-30-dogfood_v020.ts` on Node v22.19.0.
 * - Verified bare-Node `src/cli.ts` (`ask --allow-multiple --petname`, `answer`,
 *   `amend`, `get` anti-shadowing & supersession), bare-Node `src/mcp.ts` stdio
 *   JSON-RPC (`serverInfo.version: "0.2.0"`, `reversible_default_ids: []` empty nisi,
 *   `SND-*` lookup), `pi:soundings:hail` -> `status: "lapsed"`, and `clearResolved()`
 *   soft-archive (`includeArchived: true`) all passed end-to-end.
 */
