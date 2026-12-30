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
  "  soundings get <soundingIdOrPetname> [--cwd <dir>] [--json]",
  "  soundings ask --question <text> [--context <text>] --option <id:label> [--option ...] [--reversible] [--default <id>] [--reversal-plan <text>] [--recommended <id>] [--rationale <text>] [--allow-multiple] [--min-selections <n>] [--max-selections <n>] [--randomize] [--petname <handle>] [--amends <idOrPetname>] [--completed <id>] [--author <seat>] [--cwd <dir>] [--json]",
  "  soundings amend <soundingIdOrPetname> --question <text> [--context <text>] --option <id:label> [--option ...] [--completed <id>] [--reversible] [--author <seat>] [--cwd <dir>] [--json]",
  "  soundings answer <soundingIdOrPetname> --option <id> [--option <id> ...] [--note <text>] [--cwd <dir>] [--json]",
  "  soundings revoke <soundingIdOrPetname> [--note <text>] [--cwd <dir>] [--json]",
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
  let context: string | undefined;
  let reversible = false;
  let allowMultiple = false;
  let randomizeOptions = false;
  let minSelections: number | undefined;
  let maxSelections: number | undefined;
  let petname: string | undefined;
  let amendsId: string | undefined;
  let defaultId: string | undefined;
  let recommendedId: string | undefined;
  let rationale: string | undefined;
  let reversalPlan: string | undefined;
  let author: string | undefined;
  let note: string | undefined;
  const defaultIds: string[] = [];
  const recommendedIds: string[] = [];
  const completedIds: string[] = [];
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
    } else if (tok === "--allow-multiple") {
      allowMultiple = true;
    } else if (tok === "--randomize") {
      randomizeOptions = true;
    } else if (tok === "--cwd" && i + 1 < args.length) {
      cwd = args[++i]!;
    } else if (tok === "--question" && i + 1 < args.length) {
      question = args[++i]!;
    } else if (tok === "--context" && i + 1 < args.length) {
      context = args[++i]!;
    } else if (tok === "--option" && i + 1 < args.length) {
      rawOptions.push(args[++i]!);
    } else if (tok === "--default" && i + 1 < args.length) {
      const val = args[++i]!;
      defaultId ??= val;
      defaultIds.push(val);
    } else if (tok === "--recommended" && i + 1 < args.length) {
      const val = args[++i]!;
      recommendedId ??= val;
      recommendedIds.push(val);
    } else if (tok === "--rationale" && i + 1 < args.length) {
      rationale = args[++i]!;
    } else if (tok === "--reversal-plan" && i + 1 < args.length) {
      reversalPlan = args[++i]!;
    } else if (tok === "--author" && i + 1 < args.length) {
      author = args[++i]!;
    } else if (tok === "--note" && i + 1 < args.length) {
      note = args[++i]!;
    } else if (tok === "--petname" && i + 1 < args.length) {
      petname = args[++i]!;
    } else if ((tok === "--amends" || tok === "--amends-id") && i + 1 < args.length) {
      amendsId = args[++i]!;
    } else if (tok === "--completed" && i + 1 < args.length) {
      completedIds.push(args[++i]!);
    } else if (tok === "--min-selections" && i + 1 < args.length) {
      const parsed = Number(args[++i]!);
      if (Number.isFinite(parsed)) minSelections = parsed;
    } else if (tok === "--max-selections" && i + 1 < args.length) {
      const parsed = Number(args[++i]!);
      if (Number.isFinite(parsed)) maxSelections = parsed;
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
      `Sounding book (${resolvedCwd}): ${counts.pending} pending · ${counts.nisi} nisi · ${counts.absolute} absolute · ${counts.overridden} overridden · ${counts.superseded} superseded · ${counts.lapsed} lapsed`,
    ];
    for (const r of records) {
      const origin = resolveOriginator(r);
      const pickedLabel = r.chosenOptionLabels?.length
        ? r.chosenOptionLabels.join(", ")
        : r.chosenOptionLabel;
      const picked = pickedLabel ? ` -> ${pickedLabel}` : "";
      const petTag = r.petname ? `${r.petname} (${r.id})` : r.id;
      lines.push(`- [${origin.label} · ${r.status}] ${petTag}: ${r.question}${picked}`);
    }
    io.stdout(`${lines.join("\n")}\n`);
    return 0;
  }

  if (command === "get") {
    const id = positionals[0];
    if (!id) {
      io.stderr("Usage: soundings get <soundingIdOrPetname>\n");
      return 1;
    }
    const rec = store.resolve(id);
    if (!rec) {
      io.stderr(`Sounding "${id}" not found.\n`);
      return 1;
    }
    if (json) {
      io.stdout(`${JSON.stringify(rec, null, 2)}\n`);
    } else {
      const origin = resolveOriginator(rec);
      const pickedLabel = rec.chosenOptionLabels?.length
        ? rec.chosenOptionLabels.join(", ")
        : rec.chosenOptionLabel;
      io.stdout(
        `[${origin.label} · ${rec.status}] ${rec.petname ? `${rec.petname} (${rec.id})` : rec.id}: ${rec.question}${pickedLabel ? ` -> ${pickedLabel}` : ""}\n`,
      );
    }
    return 0;
  }

  if (command === "answer") {
    const id = positionals[0];
    if (!id || rawOptions.length === 0) {
      io.stderr("Usage: soundings answer <soundingIdOrPetname> --option <optionId> [--option ...] [--note <text>]\n");
      return 1;
    }
    const resolved = store.resolve(id);
    if (!resolved) {
      io.stderr(`Sounding "${id}" not found.\n`);
      return 1;
    }
    try {
      const outcome = resolved.allowMultiple
        ? store.answer(resolved.id, {
            optionIds: rawOptions,
            ...(note !== undefined ? { note } : {}),
          })
        : store.answer(resolved.id, {
            optionId: rawOptions[0]!,
            ...(note !== undefined ? { note } : {}),
          });
      if (json) {
        io.stdout(`${JSON.stringify(outcome, null, 2)}\n`);
      } else {
        const pickedLabel = outcome.record.chosenOptionLabels?.length
          ? outcome.record.chosenOptionLabels.join(", ")
          : outcome.record.chosenOptionLabel;
        io.stdout(
          `${outcome.resolution}: ${outcome.record.id} -> ${pickedLabel ?? "(none)"} [${outcome.record.status}]\n`,
        );
      }
      return 0;
    } catch (err) {
      io.stderr(`${err instanceof Error ? err.message : String(err)}\n`);
      return 1;
    }
  }

  if (command === "revoke") {
    const id = positionals[0];
    if (!id) {
      io.stderr("Usage: soundings revoke <soundingIdOrPetname> [--note <text>]\n");
      return 1;
    }
    try {
      const outcome = store.revoke(id, note);
      if (json) {
        io.stdout(`${JSON.stringify(outcome, null, 2)}\n`);
      } else {
        io.stdout(`revoked: ${outcome.record.id} [${outcome.record.status}]\n`);
      }
      return 0;
    } catch (err) {
      io.stderr(`${err instanceof Error ? err.message : String(err)}\n`);
      return 1;
    }
  }

  if (command === "ask" || command === "amend") {
    const targetAmend = command === "amend" ? positionals[0] ?? amendsId : amendsId;
    if (command === "amend" && !targetAmend) {
      io.stderr("Usage: soundings amend <soundingIdOrPetname> --question <text> --option <id:label> [--option ...]\n");
      return 1;
    }
    if (!question.trim() || rawOptions.length === 0) {
      io.stderr(
        `Usage: soundings ${command}${command === "amend" ? " <idOrPetname>" : ""} --question <text> --option <id:label> [--option ...]\n`,
      );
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
    try {
      const created = store.create({
        source: "cli",
        requester: "soundings-cli",
        originatorKind: "worker",
        ...(authoredBy !== undefined ? { authoredBy } : {}),
        visibility: "workspace",
        ...(petname !== undefined ? { petname } : {}),
        ...(targetAmend !== undefined ? { amendsId: targetAmend } : {}),
        ...(completedIds.length > 0 ? { completedIds } : {}),
        question: question.trim(),
        ...(context !== undefined ? { context } : {}),
        options,
        ...(recommendedId ? { recommendedId } : {}),
        ...(recommendedIds.length > 0 ? { recommendedIds } : {}),
        ...(rationale ? { rationale } : {}),
        reversible,
        ...(reversible && defaultId ? { reversibleDefaultId: defaultId } : {}),
        ...(reversible && defaultIds.length > 0 ? { reversibleDefaultIds: defaultIds } : {}),
        ...(reversalPlan ? { reversalPlan } : {}),
        ...(allowMultiple ? { allowMultiple: true } : {}),
        ...(minSelections !== undefined ? { minSelections } : {}),
        ...(maxSelections !== undefined ? { maxSelections } : {}),
        ...(randomizeOptions ? { randomizeOptions: true } : {}),
        timeoutMs: 120_000,
      });

      const finalRecord =
        created.reversible && created.allowMultiple && created.reversibleDefaultIds?.length
          ? store.markDefaultedMulti(created.id, created.reversibleDefaultIds)
          : created.reversible &&
              defaultId &&
              options.some((o) => o.id === defaultId)
            ? store.markDefaulted(created.id, defaultId)
            : created;

      if (json) {
        io.stdout(`${JSON.stringify(finalRecord, null, 2)}\n`);
      } else {
        io.stdout(`${finalRecord.id} [${finalRecord.status}]: ${finalRecord.question}\n`);
      }
      return 0;
    } catch (err) {
      io.stderr(`${err instanceof Error ? err.message : String(err)}\n`);
      return 1;
    }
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
