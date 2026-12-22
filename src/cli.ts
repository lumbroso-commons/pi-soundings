#!/usr/bin/env node
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  loadSoundingsPreferences,
  resolveRuntimeSeatAuthor,
} from "./config.ts";
import {
  SoundingBookStore,
  computeCounts,
  resolveOriginator,
} from "./store.ts";
import type { SoundingOption } from "./types.ts";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env?: Record<string, string | undefined>;
  cwd?: string;
  agentDir?: string;
  now?: () => number;
}

const HELP_TEXT = [
  "soundings — workspace Sounding Book CLI",
  "",
  "Usage:",
  "  soundings list [--actionable] [--cwd <dir>] [--json]",
  "  soundings get <soundingId> [--cwd <dir>] [--json]",
  "  soundings ask --question <text> --option <id:label> [--option ...] [--reversible] [--default <id>] [--reversal-plan <text>] [--recommended <id>] [--rationale <text>] [--author <seat>] [--cwd <dir>] [--json]",
  "  soundings answer <soundingId> --option <id> [--note <text>] [--cwd <dir>] [--json]",
  "  soundings prefs [--cwd <dir>] [--json]",
].join("\n");

function parseOptionPair(raw: string): SoundingOption | null {
  const colonIdx = raw.indexOf(":");
  if (colonIdx === -1) {
    const trimmed = raw.trim();
    return trimmed ? { id: trimmed, label: trimmed } : null;
  }
  const id = raw.slice(0, colonIdx).trim();
  const label = raw.slice(colonIdx + 1).trim();
  if (!id || !label) return null;
  return { id, label };
}

export function runSoundingsCli(argv: readonly string[], io: CliIo): number {
  const args = [...argv];
  const command = args[0];

  if (!command || command === "--help" || command === "-h" || command === "help") {
    io.stdout(`${HELP_TEXT}\n`);
    return 0;
  }

  let cwd = io.cwd ?? process.cwd();
  let json = false;
  let actionableOnly = false;
  let question = "";
  let reversible = false;
  let defaultId: string | undefined;
  let recommendedId: string | undefined;
  let rationale: string | undefined;
  let reversalPlan: string | undefined;
  let author: string | undefined;
  let chosenOption: string | undefined;
  let note: string | undefined;
  const rawOptions: string[] = [];
  const positionals: string[] = [];

  for (let i = 1; i < args.length; i++) {
    const tok = args[i]!;
    if (tok === "--json") {
      json = true;
    } else if (tok === "--actionable") {
      actionableOnly = true;
    } else if (tok === "--reversible") {
      reversible = true;
    } else if (tok === "--cwd" && i + 1 < args.length) {
      cwd = args[++i]!;
    } else if (tok === "--question" && i + 1 < args.length) {
      question = args[++i]!;
    } else if (tok === "--option" && i + 1 < args.length) {
      rawOptions.push(args[++i]!);
    } else if (tok === "--default" && i + 1 < args.length) {
      defaultId = args[++i]!;
    } else if (tok === "--recommended" && i + 1 < args.length) {
      recommendedId = args[++i]!;
    } else if (tok === "--rationale" && i + 1 < args.length) {
      rationale = args[++i]!;
    } else if (tok === "--reversal-plan" && i + 1 < args.length) {
      reversalPlan = args[++i]!;
    } else if (tok === "--author" && i + 1 < args.length) {
      author = args[++i]!;
    } else if (tok === "--note" && i + 1 < args.length) {
      note = args[++i]!;
    } else if (!tok.startsWith("-")) {
      positionals.push(tok);
    } else {
      io.stderr(`Unknown or incomplete flag: ${tok}\n`);
      return 1;
    }
  }

  const env = io.env ?? process.env;
  const resolvedCwd = path.resolve(cwd);
  const store = new SoundingBookStore({
    cwd: resolvedCwd,
    ...(io.agentDir !== undefined ? { agentDir: io.agentDir } : {}),
    env,
    ...(io.now !== undefined ? { now: io.now } : {}),
  });

  if (command === "prefs") {
    const prefs = loadSoundingsPreferences({
      cwd: resolvedCwd,
      ...(io.agentDir !== undefined ? { agentDir: io.agentDir } : {}),
      env,
    });
    io.stdout(`${JSON.stringify(prefs, null, 2)}\n`);
    return 0;
  }

  if (command === "list") {
    const all = store.listAll();
    const records = actionableOnly
      ? all.filter((r) => r.status === "pending" || r.status === "nisi")
      : all;
    const counts = computeCounts(all);
    if (json) {
      io.stdout(`${JSON.stringify({ counts, records }, null, 2)}\n`);
      return 0;
    }
    const lines = [
      `Sounding book (${resolvedCwd}): ${counts.pending} pending · ${counts.nisi} nisi · ${counts.absolute} absolute · ${counts.overridden} overridden`,
    ];
    for (const r of records) {
      const origin = resolveOriginator(r);
      const picked = r.chosenOptionLabel ? ` -> ${r.chosenOptionLabel}` : "";
      lines.push(`- [${origin.label} · ${r.status}] ${r.id}: ${r.question}${picked}`);
    }
    io.stdout(`${lines.join("\n")}\n`);
    return 0;
  }

  if (command === "get") {
    const id = positionals[0];
    if (!id) {
      io.stderr("Usage: soundings get <soundingId>\n");
      return 1;
    }
    const rec = store.get(id);
    if (!rec) {
      io.stderr(`Sounding "${id}" not found.\n`);
      return 1;
    }
    if (json) {
      io.stdout(`${JSON.stringify(rec, null, 2)}\n`);
    } else {
      const origin = resolveOriginator(rec);
      io.stdout(
        `[${origin.label} · ${rec.status}] ${rec.id}: ${rec.question}${rec.chosenOptionLabel ? ` -> ${rec.chosenOptionLabel}` : ""}\n`,
      );
    }
    return 0;
  }

  if (command === "answer") {
    const id = positionals[0];
    if (!id || !chosenOption) {
      // Allow --option <id> passed via rawOptions[0]
      if (id && rawOptions[0]) {
        chosenOption = rawOptions[0];
      } else {
        io.stderr("Usage: soundings answer <soundingId> --option <optionId> [--note <text>]\n");
        return 1;
      }
    }
    const outcome = store.answer(id, {
      optionId: chosenOption,
      ...(note !== undefined ? { note } : {}),
    });
    if (json) {
      io.stdout(`${JSON.stringify(outcome, null, 2)}\n`);
    } else {
      io.stdout(
        `${outcome.resolution}: ${outcome.record.id} -> ${outcome.record.chosenOptionLabel} [${outcome.record.status}]\n`,
      );
    }
    return 0;
  }

  if (command === "ask") {
    if (!question.trim() || rawOptions.length === 0) {
      io.stderr("Usage: soundings ask --question <text> --option <id:label> [--option ...]\n");
      return 1;
    }
    const options: SoundingOption[] = [];
    for (const pair of rawOptions) {
      const parsed = parseOptionPair(pair);
      if (!parsed || parsed.id === "__custom__") {
        io.stderr(`Invalid option "${pair}".\n`);
        return 1;
      }
      options.push(parsed);
    }
    const authoredBy = resolveRuntimeSeatAuthor(author, env);
    const created = store.create({
      source: "cli",
      requester: "soundings-cli",
      originatorKind: "worker",
      ...(authoredBy !== undefined ? { authoredBy } : {}),
      visibility: "workspace",
      question: question.trim(),
      options,
      ...(recommendedId ? { recommendedId } : {}),
      ...(rationale ? { rationale } : {}),
      reversible,
      ...(reversible && defaultId ? { reversibleDefaultId: defaultId } : {}),
      ...(reversalPlan ? { reversalPlan } : {}),
      timeoutMs: 120_000,
    });

    const finalRecord =
      reversible && defaultId && options.some((o) => o.id === defaultId)
        ? store.markDefaulted(created.id, defaultId)
        : created;

    if (json) {
      io.stdout(`${JSON.stringify(finalRecord, null, 2)}\n`);
    } else {
      io.stdout(`${finalRecord.id} [${finalRecord.status}]: ${finalRecord.question}\n`);
    }
    return 0;
  }

  io.stderr(`Unknown command "${command}". Run soundings --help.\n`);
  return 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const code = runSoundingsCli(process.argv.slice(2), {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
  });
  process.exitCode = code;
}
