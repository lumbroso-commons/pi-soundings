import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runSoundingsCli } from "../src/cli.ts";
import { SoundingsMcpServer } from "../src/mcp.ts";
import { SoundingBookStore } from "../src/store.ts";
import { createTempAgentDir } from "./helpers/mock-pi.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = createTempAgentDir();
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("soundings-mcp & soundings CLI (ADR-0005)", () => {
  it("SoundingsMcpServer implements initialize, tools/list, take_sounding, list_soundings, get_sounding, and polling wait=true", async () => {
    const agentDir = makeTempDir();
    const cwd = path.join(agentDir, "workspace");
    fs.mkdirSync(cwd, { recursive: true });

    const server = new SoundingsMcpServer({
      cwd,
      agentDir,
      env: { SEAT_ALIAS: "flatbed" },
      pollIntervalMs: 15,
    });

    const init = await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    });
    expect((init?.result as any).serverInfo.name).toBe("soundings-mcp");

    const listTools = await server.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    expect((listTools?.result as any).tools.map((t: any) => t.name)).toEqual([
      "take_sounding",
      "list_soundings",
      "get_sounding",
    ]);

    // Reversible sounding without wait -> adopts nisi provisionally & signs authoredBy="flatbed"
    const nisiCall = await server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "take_sounding",
        arguments: {
          question: "Use Vite base path '/'?",
          options: [
            { id: "root", label: "Use /" },
            { id: "sub", label: "Use /app/" },
          ],
          reversible: true,
          reversible_default_id: "root",
          reversal_plan: "Update vite.config.ts base option",
        },
      },
    });
    const nisiText = (nisiCall?.result as any).content[0].text as string;
    expect(nisiText).toContain("PROVISIONAL (nisi) DEFAULT ADOPTED");
    expect(nisiText).toContain('"authoredBy": "flatbed"');

    // Irreversible sounding with wait=true -> polls disk until Pi human answers via store
    const store = new SoundingBookStore({ cwd, agentDir });
    setTimeout(() => {
      const pending = store.listAll().find((r) => r.status === "pending");
      if (pending) {
        store.answer(pending.id, { optionId: "prod", note: "Approved via Pi tray" });
      }
    }, 30);

    const waitCall = await server.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "take_sounding",
        arguments: {
          question: "Deploy production migration?",
          options: [
            { id: "prod", label: "Deploy prod" },
            { id: "hold", label: "Hold" },
          ],
          reversible: false,
          wait: true,
          timeout_ms: 2_000,
        },
      },
    });
    const waitParsed = JSON.parse((waitCall?.result as any).content[0].text);
    expect(waitParsed.status).toBe("absolute");
    expect(waitParsed.resolvedBy).toBe("human");
    expect(waitParsed.chosenOptionId).toBe("prod");
    expect(waitParsed.note).toBe("Approved via Pi tray");

    // list_soundings + get_sounding
    const listed = await server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "list_soundings", arguments: {} },
    });
    const listParsed = JSON.parse((listed?.result as any).content[0].text);
    expect(listParsed.counts.total).toBe(2);

    const fetched = await server.handleMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "get_sounding", arguments: { sounding_id: waitParsed.id } },
    });
    const fetchedParsed = JSON.parse((fetched?.result as any).content[0].text);
    expect(fetchedParsed.id).toBe(waitParsed.id);
  });

  it("runSoundingsCli supports ask, list, get, answer, and prefs", () => {
    const agentDir = makeTempDir();
    const cwd = path.join(agentDir, "workspace");
    fs.mkdirSync(cwd, { recursive: true });

    const run = (argv: string[]) => {
      let stdout = "";
      let stderr = "";
      const code = runSoundingsCli(argv, {
        cwd,
        agentDir,
        env: { SEAT_ALIAS: "relay" },
        stdout: (s) => {
          stdout += s;
        },
        stderr: (s) => {
          stderr += s;
        },
      });
      return { code, stdout, stderr };
    };

    const askRes = run([
      "ask",
      "--question",
      "Keep JSONL trace?",
      "--option",
      "yes:Yes",
      "--option",
      "no:No",
      "--json",
    ]);
    expect(askRes.code).toBe(0);
    const created = JSON.parse(askRes.stdout);
    expect(created.status).toBe("pending");
    expect(created.authoredBy).toBe("relay");

    const listRes = run(["list", "--actionable", "--json"]);
    expect(listRes.code).toBe(0);
    expect(JSON.parse(listRes.stdout).records).toHaveLength(1);

    const ansRes = run([
      "answer",
      created.id,
      "--option",
      "yes",
      "--note",
      "CLI answer",
      "--json",
    ]);
    expect(ansRes.code).toBe(0);
    expect(JSON.parse(ansRes.stdout).record.status).toBe("absolute");

    const getRes = run(["get", created.id, "--json"]);
    expect(getRes.code).toBe(0);
    expect(JSON.parse(getRes.stdout).note).toBe("CLI answer");

    const prefsRes = run(["prefs"]);
    expect(prefsRes.code).toBe(0);
    expect(JSON.parse(prefsRes.stdout).showTimestamp).toBe("age");
    expect(JSON.parse(prefsRes.stdout).confirmEmptyMultiSelect).toBe(true);
  });

  it("supports multi-select, SND-<HANDLE> petnames, amend, and revoke across MCP and CLI", async () => {
    const agentDir = makeTempDir();
    const cwd = path.join(agentDir, "workspace");
    fs.mkdirSync(cwd, { recursive: true });

    const server = new SoundingsMcpServer({
      cwd,
      agentDir,
      env: { SEAT_ALIAS: "splice" },
      pollIntervalMs: 15,
    });

    const createRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: {
        name: "take_sounding",
        arguments: {
          question: "Which podcasts to ship?",
          petname: "public-podcasts",
          allow_multiple: true,
          options: [
            { id: "ep1", label: "Episode 1" },
            { id: "ep2", label: "Episode 2" },
          ],
          reversible: true,
          reversible_default_ids: ["ep1"],
        },
      },
    });
    const text = (createRes?.result as any).content[0].text as string;
    expect(text).toContain('"petname": "SND-PUBLIC-PODCASTS"');
    expect(text).toContain('"chosenOptionIds": [\n    "ep1"\n  ]');

    // Lookup via normalized petname in MCP get_sounding
    const getPet = await server.handleMessage({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "get_sounding", arguments: { sounding_id: "public-podcasts" } },
    });
    const petJson = JSON.parse((getPet?.result as any).content[0].text);
    expect(petJson.petname).toBe("SND-PUBLIC-PODCASTS");

    // CLI answer multi-select + amend + revoke
    const run = (argv: string[]) => {
      let stdout = "";
      let stderr = "";
      const code = runSoundingsCli(argv, {
        cwd,
        agentDir,
        stdout: (s) => {
          stdout += s;
        },
        stderr: (s) => {
          stderr += s;
        },
      });
      return { code, stdout, stderr };
    };

    const ans = run(["answer", "SND-PUBLIC-PODCASTS", "--option", "ep1", "--option", "ep2", "--json"]);
    expect(ans.code).toBe(0);
    expect(JSON.parse(ans.stdout).record.chosenOptionIds).toEqual(["ep1", "ep2"]);

    const amend = run([
      "amend",
      "SND-PUBLIC-PODCASTS",
      "--question",
      "Which podcasts to ship?",
      "--option",
      "ep1:Episode 1",
      "--option",
      "ep2:Episode 2",
      "--option",
      "ep3:Episode 3",
      "--allow-multiple",
      "--completed",
      "ep1",
      "--json",
    ]);
    expect(amend.code).toBe(0);
    const amended = JSON.parse(amend.stdout);
    expect(amended.supersedesId).toBe(petJson.id);
    expect(amended.amendmentDiff.unchangedApprovedIds).toEqual(["ep2"]);

    const revoke = run(["revoke", amended.id, "--note", "Hold ep3", "--json"]);
    expect(revoke.code).toBe(0);
    expect(JSON.parse(revoke.stdout).record.status).toBe("cancelled");
  });
});
