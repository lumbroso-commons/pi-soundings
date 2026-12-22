import fs from "node:fs";
import path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  DEFAULT_KEYSTROKE_SYNC_COOLDOWN_MS,
  DEFAULT_SOUNDINGS_PREFERENCES,
  loadSoundingsPreferences,
  resolveAgentBaseDir,
  resolveRuntimeSeatAuthor,
} from "./config.ts";
import { PresenceBridge, parseBearingsTurnEvent } from "./presence-bridge.ts";
import {
  SoundingBookStore,
  computeCounts,
  emitAnsweredEvent,
  emitAskedEvent,
  emitBearingsContribution,
  emitDefaultedEvent,
  formatClockTime,
  formatRelativeAge,
  formatSoundingsStatusPill,
  formatTimestampDisplay,
  getBranchEntryIds,
  groupSoundingsByOriginator,
  isRecordVisibleOnBranch,
  refreshSoundingsStatusPill,
  resolveOriginator,
  resolveSoundingsDir,
  slugifyCwd,
  truncateSnippet,
  truncateWords,
} from "./store.ts";
import {
  formatCalmCountdown,
  formatCountdownMmSs,
  registerSoundingReadTools,
  registerTakeSoundingTool,
} from "./tool.ts";
import {
  applyTrayDispositions,
  formatFollowUpNotification,
  formatSoundingsList,
  formatSoundingsSummary,
  openSoundingsTray,
  registerSoundingsCommand,
} from "./tray.ts";
import {
  GetSoundingParamsSchema,
  ListSoundingsParamsSchema,
  SOUNDINGS_AWAY_IDLE_MS,
  SOUNDINGS_CUSTOM_OPTION_ID,
  SOUNDINGS_DEFAULT_IDLE_RESUME_MS,
  SOUNDINGS_DEFAULT_TIMEOUT_MS,
  SOUNDINGS_PROTOCOL_VERSION,
  SOUNDINGS_STATUS_KEY,
  SOUNDINGS_VERSION,
  SoundingOptionSchema,
  TakeSoundingParamsSchema,
  type BearingsTurnSnapshot,
  type GetSoundingInput,
  type ListSoundingsInput,
  type PresenceAssessment,
  type SoundingBookCounts,
  type SoundingBookFile,
  type SoundingOption,
  type SoundingOriginatorKind,
  type SoundingRecord,
  type SoundingResolutionOrigin,
  type SoundingResolutionSummary,
  type SoundingResolutionVerb,
  type SoundingStatus,
  type SoundingVisibility,
  type SoundingsAnsweredEvent,
  type SoundingsAskEvent,
  type SoundingsAskedEvent,
  type SoundingsDefaultedEvent,
  type SoundingsPreferences,
  type SoundingsQueryRequest,
  type SoundingsQueryResult,
  type SoundingsTimestampMode,
  type TakeSoundingInput,
  type TakeSoundingToolDetails,
} from "./types.ts";

export {
  GetSoundingParamsSchema,
  ListSoundingsParamsSchema,
  SOUNDINGS_AWAY_IDLE_MS,
  SOUNDINGS_CUSTOM_OPTION_ID,
  SOUNDINGS_DEFAULT_IDLE_RESUME_MS,
  SOUNDINGS_DEFAULT_TIMEOUT_MS,
  SOUNDINGS_PROTOCOL_VERSION,
  SOUNDINGS_STATUS_KEY,
  SOUNDINGS_VERSION,
  SoundingOptionSchema,
  TakeSoundingParamsSchema,
  type BearingsTurnSnapshot,
  type GetSoundingInput,
  type ListSoundingsInput,
  type PresenceAssessment,
  type SoundingBookCounts,
  type SoundingBookFile,
  type SoundingOption,
  type SoundingOriginatorKind,
  type SoundingRecord,
  type SoundingResolutionOrigin,
  type SoundingResolutionSummary,
  type SoundingResolutionVerb,
  type SoundingStatus,
  type SoundingVisibility,
  type SoundingsAnsweredEvent,
  type SoundingsAskEvent,
  type SoundingsAskedEvent,
  type SoundingsDefaultedEvent,
  type SoundingsPreferences,
  type SoundingsQueryRequest,
  type SoundingsQueryResult,
  type SoundingsTimestampMode,
  type TakeSoundingInput,
  type TakeSoundingToolDetails,
};

export {
  DEFAULT_KEYSTROKE_SYNC_COOLDOWN_MS,
  DEFAULT_SOUNDINGS_PREFERENCES,
  loadSoundingsPreferences,
  resolveAgentBaseDir,
  resolveRuntimeSeatAuthor,
  type LoadPreferencesOptions,
} from "./config.ts";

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
  emitBearingsContribution,
  emitDefaultedEvent,
  formatClockTime,
  formatRelativeAge,
  formatSoundingsStatusPill,
  formatTimestampDisplay,
  getBranchEntryIds,
  groupSoundingsByOriginator,
  isRecordVisibleOnBranch,
  refreshSoundingsStatusPill,
  resolveOriginator,
  resolveSoundingsDir,
  slugifyCwd,
  truncateSnippet,
  truncateWords,
  type AnswerSoundingOutcome,
  type AnswerSoundingParams,
  type CreateSoundingParams,
  type SoundingStoreOptions,
} from "./store.ts";

export {
  formatCalmCountdown,
  formatCountdownMmSs,
  registerSoundingReadTools,
  registerTakeSoundingTool,
  type RegisterToolDeps,
} from "./tool.ts";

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
  idleResumeMs?: number | null;
  enableDefer?: boolean;
  preferences?: Partial<SoundingsPreferences>;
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
    if (item.id.trim() === SOUNDINGS_CUSTOM_OPTION_ID) return null;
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

  const rawRecommendedId =
    typeof raw.recommendedId === "string"
      ? raw.recommendedId
      : typeof raw.recommended_id === "string"
        ? raw.recommended_id
        : undefined;
  const recommendedId =
    rawRecommendedId !== undefined && seenIds.has(rawRecommendedId)
      ? rawRecommendedId
      : undefined;

  const rawReversibleDefaultId =
    typeof raw.reversibleDefaultId === "string"
      ? raw.reversibleDefaultId
      : typeof raw.reversible_default_id === "string"
        ? raw.reversible_default_id
        : undefined;
  const reversibleDefaultId =
    rawReversibleDefaultId !== undefined &&
    raw.reversible === true &&
    seenIds.has(rawReversibleDefaultId)
      ? rawReversibleDefaultId
      : undefined;

  const reversalPlan =
    typeof raw.reversalPlan === "string"
      ? raw.reversalPlan
      : typeof raw.reversal_plan === "string"
        ? raw.reversal_plan
        : undefined;

  const rawTimeoutMs =
    typeof raw.timeoutMs === "number"
      ? raw.timeoutMs
      : typeof raw.timeout_ms === "number"
        ? raw.timeout_ms
        : undefined;
  const timeoutMs =
    rawTimeoutMs !== undefined && Number.isFinite(rawTimeoutMs) ? rawTimeoutMs : undefined;

  const allowOther =
    typeof raw.allowOther === "boolean"
      ? raw.allowOther
      : typeof raw.allow_other === "boolean"
        ? raw.allow_other
        : undefined;

  const enableNote =
    typeof raw.enableNote === "boolean"
      ? raw.enableNote
      : typeof raw.enable_note === "boolean"
        ? raw.enable_note
        : undefined;

  const enableDefer =
    typeof raw.enableDefer === "boolean"
      ? raw.enableDefer
      : typeof raw.enable_defer === "boolean"
        ? raw.enable_defer
        : undefined;

  const rationale =
    typeof raw.rationale === "string" && raw.rationale.trim().length > 0
      ? raw.rationale.trim()
      : undefined;

  const confidence =
    typeof raw.confidence === "string" && raw.confidence.trim().length > 0
      ? raw.confidence.trim()
      : undefined;

  const rawIfWrong =
    typeof raw.ifWrong === "string"
      ? raw.ifWrong
      : typeof raw.if_wrong === "string"
        ? raw.if_wrong
        : undefined;
  const ifWrong =
    rawIfWrong !== undefined && rawIfWrong.trim().length > 0
      ? rawIfWrong.trim()
      : undefined;

  const rawOriginatorKind =
    typeof raw.originatorKind === "string"
      ? raw.originatorKind
      : typeof raw.originator_kind === "string"
        ? raw.originator_kind
        : undefined;
  const rawOriginatorRole =
    typeof raw.originatorRole === "string"
      ? raw.originatorRole
      : typeof raw.originator_role === "string"
        ? raw.originator_role
        : undefined;
  const originatorKind: SoundingOriginatorKind | undefined =
    rawOriginatorKind === "worker" ||
    rawOriginatorKind === "oversight" ||
    rawOriginatorKind === "extension"
      ? rawOriginatorKind
      : rawOriginatorRole === "magistrate" ||
          rawOriginatorRole === "oversight" ||
          rawOriginatorRole === "appellate"
        ? "oversight"
        : rawOriginatorRole === "worker"
          ? "worker"
          : undefined;

  const rawOriginatorLabel =
    typeof raw.originatorLabel === "string"
      ? raw.originatorLabel
      : typeof raw.originator_label === "string"
        ? raw.originator_label
        : undefined;
  const originatorLabel =
    rawOriginatorLabel !== undefined && rawOriginatorLabel.trim().length > 0
      ? rawOriginatorLabel.trim()
      : rawOriginatorRole && rawOriginatorRole.toLowerCase() === "magistrate"
        ? `Magistrate · ${raw.source}`
        : undefined;

  const rawAuthoredBy =
    typeof raw.authoredBy === "string"
      ? raw.authoredBy
      : typeof raw.authored_by === "string"
        ? raw.authored_by
        : undefined;
  const authoredBy =
    rawAuthoredBy !== undefined && rawAuthoredBy.trim().length > 0
      ? rawAuthoredBy.trim()
      : undefined;

  const rawAuthoredModel =
    typeof raw.authoredModel === "string"
      ? raw.authoredModel
      : typeof raw.authored_model === "string"
        ? raw.authored_model
        : undefined;
  const authoredModel =
    rawAuthoredModel !== undefined && rawAuthoredModel.trim().length > 0
      ? rawAuthoredModel.trim()
      : undefined;

  const visibility: SoundingVisibility | undefined =
    raw.visibility === "session" || raw.visibility === "workspace"
      ? raw.visibility
      : undefined;

  return {
    protocol: 1,
    source: raw.source,
    ...(typeof raw.id === "string" ? { id: raw.id } : {}),
    ...(typeof raw.sessionId === "string" ? { sessionId: raw.sessionId } : {}),
    ...(originatorKind !== undefined ? { originatorKind } : {}),
    ...(originatorLabel !== undefined ? { originatorLabel } : {}),
    ...(rawOriginatorRole !== undefined ? { originatorRole: rawOriginatorRole } : {}),
    ...(authoredBy !== undefined ? { authoredBy } : {}),
    ...(authoredModel !== undefined ? { authoredModel } : {}),
    ...(visibility !== undefined ? { visibility } : {}),
    question: raw.question,
    ...(typeof raw.context === "string" ? { context: raw.context } : {}),
    options,
    ...(recommendedId !== undefined ? { recommendedId } : {}),
    ...(rationale !== undefined ? { rationale } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(ifWrong !== undefined ? { ifWrong } : {}),
    reversible: raw.reversible === true,
    ...(reversibleDefaultId !== undefined ? { reversibleDefaultId } : {}),
    ...(reversalPlan !== undefined ? { reversalPlan } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(allowOther !== undefined ? { allowOther } : {}),
    ...(enableNote !== undefined ? { enableNote } : {}),
    ...(enableDefer !== undefined ? { enableDefer } : {}),
    ...(isRecordObject(raw.metadata) ? { metadata: raw.metadata } : {}),
  };
}

function toResolutionSummary(record: SoundingRecord): SoundingResolutionSummary {
  const origin = resolveOriginator(record);
  return {
    soundingId: record.id,
    question: record.question,
    originatorKind: origin.kind,
    originatorLabel: origin.label,
    ...(record.authoredBy !== undefined ? { authoredBy: record.authoredBy } : {}),
    ...(record.authoredModel !== undefined ? { authoredModel: record.authoredModel } : {}),
    ...(record.visibility !== undefined ? { visibility: record.visibility } : {}),
    status: record.status,
    ...(record.resolvedBy !== undefined ? { resolvedBy: record.resolvedBy } : {}),
    ...(record.chosenOptionId !== undefined ? { chosenOptionId: record.chosenOptionId } : {}),
    ...(record.chosenOptionLabel !== undefined
      ? { chosenOptionLabel: record.chosenOptionLabel }
      : {}),
    ...(record.isCustomAnswer ? { isCustomAnswer: true } : {}),
    ...(record.note !== undefined ? { note: record.note } : {}),
    reversible: record.reversible,
    ...(record.reversalPlan !== undefined ? { reversalPlan: record.reversalPlan } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(record.answeredAt !== undefined ? { answeredAt: record.answeredAt } : {}),
  };
}

export default function piSoundingsExtension(
  pi: ExtensionAPI,
  options: PiSoundingsOptions = {},
): void {
  const now = options.now ?? (() => Date.now());
  const env = options.env ?? process.env;
  const presence = new PresenceBridge({
    now,
    ...(options.awayFastPathMs !== undefined
      ? { awayFastPathMs: options.awayFastPathMs }
      : {}),
  });

  const storesByCwd = new Map<string, SoundingBookStore>();
  const lastSeenMtimeByCwd = new Map<string, number | null>();
  const activePromptResolvers = new Map<string, (record: SoundingRecord) => void>();
  let activeCtx: ExtensionContext | undefined;
  let unsubTerminalInput: (() => void) | undefined;
  let bearingsHumanPresenceActive = false;
  let lastKeystrokeSyncAt: number | null = null;
  let sessionWatchOverride: boolean | undefined;
  let bookWatcher: fs.FSWatcher | undefined;
  let watchedDir: string | undefined;
  let watchDebounceTimer: ReturnType<typeof setTimeout> | undefined;

  function getPreferences(cwd: string): SoundingsPreferences {
    return loadSoundingsPreferences({
      cwd: cwd || process.cwd(),
      ...(options.agentDir !== undefined ? { agentDir: options.agentDir } : {}),
      env,
      overrides: {
        ...(options.preferences ?? {}),
        ...(options.idleResumeMs !== undefined ? { idleResumeMs: options.idleResumeMs } : {}),
        ...(options.enableDefer !== undefined ? { enableDefer: options.enableDefer } : {}),
        ...(sessionWatchOverride !== undefined
          ? { crossSessionWatch: sessionWatchOverride }
          : {}),
      },
    });
  }

  function settleExternalPrompts(store: SoundingBookStore): void {
    if (activePromptResolvers.size === 0) return;
    for (const [id, resolver] of [...activePromptResolvers.entries()]) {
      const rec = store.get(id);
      if (
        rec &&
        (rec.status === "absolute" ||
          rec.status === "overridden" ||
          rec.status === "cancelled")
      ) {
        activePromptResolvers.delete(id);
        resolver(rec);
      }
    }
  }

  function syncBookIfChanged(ctx: ExtensionContext | undefined, force = false): void {
    const targetCtx = ctx ?? activeCtx;
    const cwd = targetCtx?.cwd ?? process.cwd();
    const store = getStore(cwd);
    const currentMtime = store.getBookMtimeMs();
    const prevMtime = lastSeenMtimeByCwd.get(cwd);
    if (!force && prevMtime !== undefined && prevMtime === currentMtime) {
      return;
    }
    lastSeenMtimeByCwd.set(cwd, currentMtime);
    settleExternalPrompts(store);
    refreshSoundingsStatusPill(targetCtx, store);
    emitBearingsContribution(pi, targetCtx, store, now());
  }

  function stopBookWatcher(): void {
    if (watchDebounceTimer !== undefined) {
      clearTimeout(watchDebounceTimer);
      watchDebounceTimer = undefined;
    }
    if (bookWatcher) {
      try {
        bookWatcher.close();
      } catch {
        // ignore close errors
      }
      bookWatcher = undefined;
      watchedDir = undefined;
    }
  }

  function syncWatcherState(ctx: ExtensionContext | undefined): void {
    const targetCtx = ctx ?? activeCtx;
    if (!targetCtx) {
      stopBookWatcher();
      return;
    }
    const prefs = getPreferences(targetCtx.cwd);
    if (!prefs.crossSessionWatch) {
      stopBookWatcher();
      return;
    }
    const store = getStore(targetCtx.cwd);
    const dir = path.dirname(store.filePath);
    if (bookWatcher && watchedDir === dir) return;

    stopBookWatcher();
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const targetName = path.basename(store.filePath);
      const watcher = fs.watch(dir, (_eventType, filename) => {
        if (filename && filename.toString() !== targetName) return;
        if (watchDebounceTimer !== undefined) {
          clearTimeout(watchDebounceTimer);
        }
        watchDebounceTimer = setTimeout(() => {
          watchDebounceTimer = undefined;
          syncBookIfChanged(activeCtx);
        }, 200);
        watchDebounceTimer.unref?.();
      });
      watcher.unref?.();
      bookWatcher = watcher;
      watchedDir = dir;
    } catch {
      // Directory watch unavailable — fall back cleanly to turn/keystroke sync
    }
  }

  function maybeSyncOnHumanSignal(ctx: ExtensionContext | undefined, ts: number): void {
    const targetCtx = ctx ?? activeCtx;
    const prefs = getPreferences(targetCtx?.cwd ?? process.cwd());
    const cooldown = prefs.keystrokeSyncCooldownMs;
    if (lastKeystrokeSyncAt === null || ts - lastKeystrokeSyncAt >= cooldown) {
      lastKeystrokeSyncAt = ts;
      syncBookIfChanged(targetCtx);
    }
  }

  function unbindTerminalListener(): void {
    if (unsubTerminalInput) {
      unsubTerminalInput();
      unsubTerminalInput = undefined;
    }
  }

  function bindTerminalListener(ctx: ExtensionContext): void {
    unbindTerminalListener();
    if (bearingsHumanPresenceActive) return;
    if (ctx.hasUI && typeof ctx.ui?.onTerminalInput === "function") {
      unsubTerminalInput = ctx.ui.onTerminalInput((data) => {
        const ts = now();
        presence.observeTerminalInput(data, ts);

        // Standalone fallback when pi-bearings human-presence bus is absent
        const stripped = data.replace(/\x1b\[[IO]/g, "");
        const isFocusIn = data.includes("\x1b[I");
        if (stripped.length > 0 || isFocusIn) {
          maybeSyncOnHumanSignal(ctx, ts);
        }
        return undefined;
      });
    }
  }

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

  // Subscribe to pi-bearings throttled human-presence events (protocol: 1)
  // and drop duplicate onTerminalInput listener when pi-bearings owns it.
  pi.events?.on?.("pi:bearings:human-presence", (raw: unknown) => {
    if (!isRecordObject(raw) || raw.protocol !== SOUNDINGS_PROTOCOL_VERSION) return;
    if (typeof raw.kind !== "string") return;
    const sessionId = currentSessionId();
    if (typeof raw.sessionId === "string" && sessionId && raw.sessionId !== sessionId) {
      return;
    }
    bearingsHumanPresenceActive = true;
    unbindTerminalListener();
    const ts =
      typeof raw.timestamp === "number" && Number.isFinite(raw.timestamp)
        ? raw.timestamp
        : now();
    if (raw.kind === "keystroke") {
      presence.recordLocalKeystroke(ts);
    }
    if (
      raw.kind === "focus_in" ||
      raw.kind === "keystroke" ||
      raw.kind === "human_active"
    ) {
      maybeSyncOnHumanSignal(activeCtx, ts);
    }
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
      ...(ask.originatorKind !== undefined ? { originatorKind: ask.originatorKind } : {}),
      ...(ask.originatorLabel !== undefined ? { originatorLabel: ask.originatorLabel } : {}),
      ...(ask.authoredBy !== undefined ? { authoredBy: ask.authoredBy } : {}),
      ...(ask.authoredModel !== undefined ? { authoredModel: ask.authoredModel } : {}),
      ...(ask.visibility !== undefined ? { visibility: ask.visibility } : {}),
      question: ask.question,
      ...(ask.context !== undefined ? { context: ask.context } : {}),
      options: ask.options,
      ...(ask.recommendedId !== undefined ? { recommendedId: ask.recommendedId } : {}),
      ...(ask.rationale !== undefined ? { rationale: ask.rationale } : {}),
      ...(ask.confidence !== undefined ? { confidence: ask.confidence } : {}),
      ...(ask.ifWrong !== undefined ? { ifWrong: ask.ifWrong } : {}),
      reversible: ask.reversible,
      ...(ask.reversible && ask.reversibleDefaultId !== undefined
        ? { reversibleDefaultId: ask.reversibleDefaultId }
        : {}),
      ...(ask.reversalPlan !== undefined ? { reversalPlan: ask.reversalPlan } : {}),
      timeoutMs: ask.timeoutMs ?? SOUNDINGS_DEFAULT_TIMEOUT_MS,
      ...(ask.allowOther !== undefined ? { allowOther: ask.allowOther } : {}),
      ...(ask.enableNote !== undefined ? { enableNote: ask.enableNote } : {}),
      ...(ask.enableDefer !== undefined ? { enableDefer: ask.enableDefer } : {}),
      ...(ask.metadata !== undefined ? { metadata: ask.metadata } : {}),
    });

    emitAskedEvent(pi, record, now());
    lastSeenMtimeByCwd.set(cwd, store.getBookMtimeMs());
    refreshSoundingsStatusPill(activeCtx, store);
    emitBearingsContribution(pi, activeCtx, store, now());
  });

  // Reply to pi-bearings v0.3.5 provider discovery queries (`pi:bearings:providers:query`, protocol: 1)
  pi.events?.on?.("pi:bearings:providers:query", (raw: unknown) => {
    if (!isRecordObject(raw) || raw.protocol !== SOUNDINGS_PROTOCOL_VERSION) return;
    const req = raw as { sessionId?: unknown };
    const sessionId = currentSessionId();
    if (typeof req.sessionId === "string" && sessionId && req.sessionId !== sessionId) {
      return;
    }
    const cwd = activeCtx?.cwd ?? process.cwd();
    const store = getStore(cwd);
    emitBearingsContribution(pi, activeCtx, store, now());
  });

  // Query-reply contract (`pi:soundings:query`, protocol: 1) for pi-tribune Magistrate visibility
  pi.events?.on?.("pi:soundings:query", (raw: unknown) => {
    if (!isRecordObject(raw) || raw.protocol !== SOUNDINGS_PROTOCOL_VERSION) return;
    const req = raw as Partial<SoundingsQueryRequest>;
    if (typeof req.requester !== "string" || req.requester.trim().length === 0) return;

    const sessionId = currentSessionId();
    if (req.sessionId && sessionId && req.sessionId !== sessionId) {
      return;
    }

    const cwd = activeCtx?.cwd ?? process.cwd();
    const store = getStore(cwd);
    const branchIds = getBranchEntryIds(activeCtx);
    let records = store.listForBranch(sessionId, branchIds);

    if (typeof req.soundingId === "string" && req.soundingId.length > 0) {
      records = records.filter((r) => r.id === req.soundingId);
    }
    if (typeof req.resolvedBy === "string") {
      records = records.filter((r) => r.resolvedBy === req.resolvedBy);
    }

    const result: SoundingsQueryResult = {
      protocol: SOUNDINGS_PROTOCOL_VERSION,
      source: "pi-soundings",
      ...(sessionId !== undefined ? { sessionId } : {}),
      records: records.map(toResolutionSummary),
      timestamp: now(),
    };

    if (typeof req.reply === "function") {
      req.reply(result);
    } else {
      pi.events?.emit?.("pi:soundings:state", result);
    }
  });

  // Lifecycle hooks
  pi.on("input", async (event, ctx) => {
    activeCtx = ctx;
    presence.observeInputEvent(
      { source: event.source, text: event.text },
      now(),
    );
    return { action: "continue" };
  });

  pi.on("before_agent_start", async (_event, ctx) => {
    activeCtx = ctx;
    syncBookIfChanged(ctx);
    return undefined;
  });

  pi.on("session_start", async (_event, ctx) => {
    activeCtx = ctx;
    bindTerminalListener(ctx);
    syncBookIfChanged(ctx, true);
    syncWatcherState(ctx);
    presence.query(pi, ctx.sessionManager?.getSessionId?.());
  });

  pi.on("session_tree", async (_event, ctx) => {
    activeCtx = ctx;
    bindTerminalListener(ctx);
    syncBookIfChanged(ctx, true);
    syncWatcherState(ctx);
  });

  pi.on("session_shutdown", async () => {
    stopBookWatcher();
    activePromptResolvers.clear();
    if (unsubTerminalInput) {
      unsubTerminalInput();
      unsubTerminalInput = undefined;
    }
    activeCtx = undefined;
    presence.clear();
  });

  registerTakeSoundingTool({
    pi,
    getStore,
    getPreferences,
    env,
    presence,
    now,
    ...(options.idleResumeMs !== undefined ? { idleResumeMs: options.idleResumeMs } : {}),
    ...(options.enableDefer !== undefined ? { defaultEnableDefer: options.enableDefer } : {}),
    registerActivePrompt: (soundingId, onExternalResolution) => {
      activePromptResolvers.set(soundingId, onExternalResolution);
      return () => {
        activePromptResolvers.delete(soundingId);
      };
    },
  });

  registerSoundingReadTools({
    pi,
    getStore,
    now,
  });

  registerSoundingsCommand({
    pi,
    getStore,
    getPreferences,
    setCrossSessionWatch: (enabled, ctx) => {
      sessionWatchOverride = enabled;
      syncWatcherState(ctx);
      if (enabled) syncBookIfChanged(ctx, true);
    },
    setActiveCtx: (ctx) => {
      activeCtx = ctx;
    },
    now,
    presence,
  });
}
