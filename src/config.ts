import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  SOUNDINGS_DEFAULT_IDLE_RESUME_MS,
  type SoundingsPreferences,
  type SoundingsTimestampMode,
} from "./types.ts";

export const DEFAULT_KEYSTROKE_SYNC_COOLDOWN_MS = 900_000;

export const DEFAULT_SOUNDINGS_PREFERENCES: SoundingsPreferences = {
  showAuthor: true,
  showTimestamp: "age",
  idleResumeMs: SOUNDINGS_DEFAULT_IDLE_RESUME_MS,
  enableDefer: true,
  allowOther: true,
  enableNote: true,
  crossSessionWatch: false,
  keystrokeSyncCooldownMs: DEFAULT_KEYSTROKE_SYNC_COOLDOWN_MS,
  randomizeOptions: false,
  confirmEmptyMultiSelect: true,
};

export interface LoadPreferencesOptions {
  cwd: string;
  agentDir?: string;
  env?: Record<string, string | undefined>;
  overrides?: Partial<SoundingsPreferences>;
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function resolveAgentBaseDir(
  options: Pick<LoadPreferencesOptions, "agentDir" | "env"> = {},
): string {
  if (options.agentDir && options.agentDir.trim().length > 0) {
    return options.agentDir;
  }
  const envDir = options.env?.PI_CODING_AGENT_DIR ?? process.env.PI_CODING_AGENT_DIR;
  if (envDir && envDir.trim().length > 0) {
    return envDir;
  }
  return path.join(os.homedir(), ".pi", "agent");
}

function readJsonObject(filePath: string): Record<string, unknown> | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return isRecordObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function applyRawPreferences(
  target: SoundingsPreferences,
  raw: Record<string, unknown> | null,
): void {
  if (!raw) return;

  if (typeof raw.showAuthor === "boolean") {
    target.showAuthor = raw.showAuthor;
  }
  if (
    raw.showTimestamp === "age" ||
    raw.showTimestamp === "clock" ||
    raw.showTimestamp === "off"
  ) {
    target.showTimestamp = raw.showTimestamp as SoundingsTimestampMode;
  }
  if (raw.idleResumeMs === null) {
    target.idleResumeMs = null;
  } else if (
    typeof raw.idleResumeMs === "number" &&
    Number.isFinite(raw.idleResumeMs) &&
    raw.idleResumeMs >= 0
  ) {
    target.idleResumeMs = raw.idleResumeMs;
  }
  if (typeof raw.enableDefer === "boolean") {
    target.enableDefer = raw.enableDefer;
  }
  if (typeof raw.allowOther === "boolean") {
    target.allowOther = raw.allowOther;
  }
  if (typeof raw.enableNote === "boolean") {
    target.enableNote = raw.enableNote;
  }
  if (typeof raw.crossSessionWatch === "boolean") {
    target.crossSessionWatch = raw.crossSessionWatch;
  }
  if (
    typeof raw.keystrokeSyncCooldownMs === "number" &&
    Number.isFinite(raw.keystrokeSyncCooldownMs) &&
    raw.keystrokeSyncCooldownMs >= 0
  ) {
    target.keystrokeSyncCooldownMs = raw.keystrokeSyncCooldownMs;
  }
  if (typeof raw.randomizeOptions === "boolean") {
    target.randomizeOptions = raw.randomizeOptions;
  }
  if (typeof raw.confirmEmptyMultiSelect === "boolean") {
    target.confirmEmptyMultiSelect = raw.confirmEmptyMultiSelect;
  }
}

export function loadSoundingsPreferences(
  options: LoadPreferencesOptions,
): SoundingsPreferences {
  const result: SoundingsPreferences = { ...DEFAULT_SOUNDINGS_PREFERENCES };
  const agentBase = resolveAgentBaseDir(options);
  const globalPath = path.join(agentBase, "soundings.json");
  const projectPath = path.join(path.resolve(options.cwd), ".pi", "soundings.json");

  applyRawPreferences(result, readJsonObject(globalPath));
  applyRawPreferences(result, readJsonObject(projectPath));

  if (options.overrides) {
    applyRawPreferences(result, options.overrides as Record<string, unknown>);
  }

  return result;
}

export function resolveRuntimeSeatAuthor(
  explicitAuthor?: string,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const candidates = [
    explicitAuthor,
    env.SEAT_ALIAS,
    env.PI_SEAT_ALIAS,
    env.SOUNDINGS_AUTHOR,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim().length > 0) {
      return c.trim();
    }
  }
  return undefined;
}
