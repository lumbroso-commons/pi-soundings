import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { PresenceBridge, parseBearingsTurnEvent } from "./presence-bridge.ts";
import {
  SoundingBookStore,
  computeCounts,
  emitAnsweredEvent,
  emitAskedEvent,
  emitDefaultedEvent,
  formatSoundingsStatusPill,
  getBranchEntryIds,
  isRecordVisibleOnBranch,
  refreshSoundingsStatusPill,
  resolveSoundingsDir,
  slugifyCwd,
} from "./store.ts";
import { formatCountdownMmSs, registerTakeSoundingTool } from "./tool.ts";
import {
  applyTrayDispositions,
  formatFollowUpNotification,
  formatSoundingsList,
  formatSoundingsSummary,
  openSoundingsTray,
  registerSoundingsCommand,
} from "./tray.ts";
import {
  SOUNDINGS_AWAY_IDLE_MS,
  SOUNDINGS_DEFAULT_TIMEOUT_MS,
  SOUNDINGS_PROTOCOL_VERSION,
  SOUNDINGS_STATUS_KEY,
  SOUNDINGS_VERSION,
  SoundingOptionSchema,
  TakeSoundingParamsSchema,
  type BearingsTurnSnapshot,
  type PresenceAssessment,
  type SoundingBookCounts,
  type SoundingBookFile,
  type SoundingOption,
  type SoundingRecord,
  type SoundingResolutionOrigin,
  type SoundingResolutionVerb,
  type SoundingStatus,
  type SoundingsAnsweredEvent,
  type SoundingsAskEvent,
  type SoundingsAskedEvent,
  type SoundingsDefaultedEvent,
  type TakeSoundingInput,
  type TakeSoundingToolDetails,
} from "./types.ts";

export {
  SOUNDINGS_AWAY_IDLE_MS,
  SOUNDINGS_DEFAULT_TIMEOUT_MS,
  SOUNDINGS_PROTOCOL_VERSION,
  SOUNDINGS_STATUS_KEY,
  SOUNDINGS_VERSION,
  SoundingOptionSchema,
  TakeSoundingParamsSchema,
  type BearingsTurnSnapshot,
  type PresenceAssessment,
  type SoundingBookCounts,
  type SoundingBookFile,
  type SoundingOption,
  type SoundingRecord,
  type SoundingResolutionOrigin,
  type SoundingResolutionVerb,
  type SoundingStatus,
  type SoundingsAnsweredEvent,
  type SoundingsAskEvent,
  type SoundingsAskedEvent,
  type SoundingsDefaultedEvent,
  type TakeSoundingInput,
  type TakeSoundingToolDetails,
};

export {
  PresenceBridge,
  parseBearingsTurnEvent,
  type AssessPresenceInput,
  type PresenceBridgeOptions,
} from "./presence-bridge.ts";

export {
  SoundingBookStore,
  computeCounts,
  emitAnsweredEvent,
  emitAskedEvent,
  emitDefaultedEvent,
  formatSoundingsStatusPill,
  getBranchEntryIds,
  isRecordVisibleOnBranch,
  refreshSoundingsStatusPill,
  resolveSoundingsDir,
  slugifyCwd,
  type AnswerSoundingOutcome,
  type AnswerSoundingParams,
  type CreateSoundingParams,
  type SoundingStoreOptions,
} from "./store.ts";

export { formatCountdownMmSs, registerTakeSoundingTool, type RegisterToolDeps } from "./tool.ts";

export {
  applyTrayDispositions,
  formatFollowUpNotification,
  formatSoundingsList,
  formatSoundingsSummary,
  openSoundingsTray,
  registerSoundingsCommand,
  type AppliedDisposition,
  type ApplyDispositionsResult,
  type RegisterCommandDeps,
  type TrayDisposition,
} from "./tray.ts";

export interface PiSoundingsOptions {
  now?: () => number;
  agentDir?: string;
  env?: Record<string, string | undefined>;
  awayFastPathMs?: number;
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseAskEvent(raw: unknown): SoundingsAskEvent | null {
  if (!isRecordObject(raw)) return null;
  if (raw.protocol !== SOUNDINGS_PROTOCOL_VERSION) return null;
  if (typeof raw.source !== "string" || raw.source.trim().length === 0) return null;
  if (typeof raw.question !== "string" || raw.question.trim().length === 0) return null;
  if (!Array.isArray(raw.options) || raw.options.length === 0) return null;

  const options: SoundingOption[] = [];
  const seenIds = new Set<string>();
  for (const item of raw.options) {
    if (!isRecordObject(item)) return null;
    if (typeof item.id !== "string" || item.id.trim().length === 0) return null;
    if (typeof item.label !== "string" || item.label.trim().length === 0) return null;
    if (seenIds.has(item.id)) return null;
    seenIds.add(item.id);
    options.push({
      id: item.id,
      label: item.label,
      ...(typeof item.description === "string" ? { description: item.description } : {}),
      ...(typeof item.preview === "string" ? { preview: item.preview } : {}),
    });
  }

  const recommendedId =
    typeof raw.recommendedId === "string" && seenIds.has(raw.recommendedId)
      ? raw.recommendedId
      : undefined;
  const reversibleDefaultId =
    typeof raw.reversibleDefaultId === "string" &&
    raw.reversible === true &&
    seenIds.has(raw.reversibleDefaultId)
      ? raw.reversibleDefaultId
      : undefined;

  return {
    protocol: 1,
    source: raw.source,
    ...(typeof raw.id === "string" ? { id: raw.id } : {}),
    ...(typeof raw.sessionId === "string" ? { sessionId: raw.sessionId } : {}),
    question: raw.question,
    ...(typeof raw.context === "string" ? { context: raw.context } : {}),
    options,
    ...(recommendedId !== undefined ? { recommendedId } : {}),
    reversible: raw.reversible === true,
    ...(reversibleDefaultId !== undefined ? { reversibleDefaultId } : {}),
    ...(typeof raw.reversalPlan === "string" ? { reversalPlan: raw.reversalPlan } : {}),
    ...(typeof raw.timeoutMs === "number" && Number.isFinite(raw.timeoutMs)
      ? { timeoutMs: raw.timeoutMs }
      : {}),
    ...(isRecordObject(raw.metadata) ? { metadata: raw.metadata } : {}),
  };
}

export default function piSoundingsExtension(
  pi: ExtensionAPI,
  options: PiSoundingsOptions = {},
): void {
  const now = options.now ?? (() => Date.now());
  const presence = new PresenceBridge({
    now,
    ...(options.awayFastPathMs !== undefined
      ? { awayFastPathMs: options.awayFastPathMs }
      : {}),
  });

  const storesByCwd = new Map<string, SoundingBookStore>();
  let activeCtx: ExtensionContext | undefined;

  function getStore(cwd: string): SoundingBookStore {
    const key = cwd || process.cwd();
    let store = storesByCwd.get(key);
    if (!store) {
      store = new SoundingBookStore({
        cwd: key,
        ...(options.agentDir !== undefined ? { agentDir: options.agentDir } : {}),
        ...(options.env !== undefined ? { env: options.env } : {}),
        now,
      });
      storesByCwd.set(key, store);
    }
    return store;
  }

  function currentSessionId(): string | undefined {
    return activeCtx?.sessionManager?.getSessionId?.();
  }

  // Subscribe passively to pi:bearings:turn (protocol: 1)
  pi.events?.on?.("pi:bearings:turn", (raw: unknown) => {
    presence.observeTurnEvent(raw, currentSessionId());
  });

  // Subscribe to programmatic intake pi:soundings:ask (protocol: 1)
  pi.events?.on?.("pi:soundings:ask", (raw: unknown) => {
    const ask = parseAskEvent(raw);
    if (!ask) return;

    const sessionId = currentSessionId();
    if (ask.sessionId && sessionId && ask.sessionId !== sessionId) {
      return;
    }

    const cwd = activeCtx?.cwd ?? process.cwd();
    const store = getStore(cwd);
    const branchAnchorId = activeCtx?.sessionManager?.getLeafId?.() ?? null;

    const record = store.create({
      ...(ask.id !== undefined ? { id: ask.id } : {}),
      ...(ask.sessionId !== undefined
        ? { sessionId: ask.sessionId }
        : sessionId !== undefined
          ? { sessionId }
          : {}),
      branchAnchorId,
      source: "event",
      requester: ask.source,
      question: ask.question,
      ...(ask.context !== undefined ? { context: ask.context } : {}),
      options: ask.options,
      ...(ask.recommendedId !== undefined ? { recommendedId: ask.recommendedId } : {}),
      reversible: ask.reversible,
      ...(ask.reversible && ask.reversibleDefaultId !== undefined
        ? { reversibleDefaultId: ask.reversibleDefaultId }
        : {}),
      ...(ask.reversalPlan !== undefined ? { reversalPlan: ask.reversalPlan } : {}),
      timeoutMs: ask.timeoutMs ?? SOUNDINGS_DEFAULT_TIMEOUT_MS,
      ...(ask.metadata !== undefined ? { metadata: ask.metadata } : {}),
    });

    emitAskedEvent(pi, record, now());
    refreshSoundingsStatusPill(activeCtx, store);
  });

  // Lifecycle hooks
  pi.on("session_start", async (_event, ctx) => {
    activeCtx = ctx;
    const store = getStore(ctx.cwd);
    refreshSoundingsStatusPill(ctx, store);
    presence.query(pi, ctx.sessionManager?.getSessionId?.());
  });

  pi.on("session_tree", async (_event, ctx) => {
    activeCtx = ctx;
    const store = getStore(ctx.cwd);
    refreshSoundingsStatusPill(ctx, store);
  });

  pi.on("session_shutdown", async () => {
    activeCtx = undefined;
    presence.clear();
  });

  registerTakeSoundingTool({
    pi,
    getStore,
    presence,
    now,
  });

  registerSoundingsCommand({
    pi,
    getStore,
    setActiveCtx: (ctx) => {
      activeCtx = ctx;
    },
    now,
    presence,
  });
}
