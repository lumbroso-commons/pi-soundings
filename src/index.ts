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
  SOUNDINGS_CONTEXT_MAX_CHARS,
  SOUNDINGS_MULTI_DETAILS_MAX_CHARS,
  SOUNDINGS_OPTION_TEXT_MAX_CHARS,
  SOUNDINGS_TRUNCATION_SUFFIX,
  buildChosenOptionDetails,
  clipScopeText,
  emitAnsweredEvent,
  emitAskedEvent,
  emitDefaultedEvent,
  emitLapsedEvent,
  filterQueryRecords,
  parseAskEvent,
  parseHailEvent,
  toResolutionSummary,
  type EmitAnsweredExtra,
} from "./protocol-v1.ts";
import {
  SoundingBookStore,
  computeCounts,
  computeDisplayOrder,
  emitBearingsContribution,
  formatClockTime,
  formatRelativeAge,
  formatSoundingsStatusPill,
  formatTimestampDisplay,
  getBranchEntryIds,
  getOrderedDisplayOptions,
  groupSoundingsByOriginator,
  isRecordVisibleOnBranch,
  normalizeSoundingPetname,
  refreshSoundingsStatusPill,
  resolveOriginator,
  resolveSoundingFromRecords,
  resolveSoundingsDir,
  slugifyCwd,
  stripNumericPrefix,
  truncateSnippet,
  truncateWords,
  tryNormalizeSoundingPetname,
} from "./store.ts";
import {
  formatCalmCountdown,
  formatCountdownMmSs,
  registerSoundingReadTools,
  registerTakeSoundingTool,
  runTuiCountdownPrompt,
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
  type SoundingAmendmentDiff,
  type SoundingAmendmentOptionPatch,
  type SoundingBookCounts,
  type SoundingBookFile,
  type SoundingChosenOptionDetail,
  type SoundingHailUnansweredPolicy,
  type SoundingHumanEditDiff,
  type SoundingOption,
  type SoundingOptionAnchor,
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
  type SoundingsHailEvent,
  type SoundingsHailResult,
  type SoundingsLapsedEvent,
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
  type SoundingAmendmentDiff,
  type SoundingAmendmentOptionPatch,
  type SoundingBookCounts,
  type SoundingBookFile,
  type SoundingChosenOptionDetail,
  type SoundingHailUnansweredPolicy,
  type SoundingHumanEditDiff,
  type SoundingOption,
  type SoundingOptionAnchor,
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
  type SoundingsHailEvent,
  type SoundingsHailResult,
  type SoundingsLapsedEvent,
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
  SOUNDINGS_CONTEXT_MAX_CHARS,
  SOUNDINGS_MULTI_DETAILS_MAX_CHARS,
  SOUNDINGS_OPTION_TEXT_MAX_CHARS,
  SOUNDINGS_TRUNCATION_SUFFIX,
  buildChosenOptionDetails,
  clipScopeText,
  emitAnsweredEvent,
  emitAskedEvent,
  emitDefaultedEvent,
  emitLapsedEvent,
  filterQueryRecords,
  parseAskEvent,
  parseHailEvent,
  toResolutionSummary,
  type EmitAnsweredExtra,
} from "./protocol-v1.ts";

export {
  SoundingBookStore,
  computeCounts,
  computeDisplayOrder,
  emitBearingsContribution,
  formatClockTime,
  formatRelativeAge,
  formatSoundingsStatusPill,
  formatTimestampDisplay,
  getBranchEntryIds,
  getOrderedDisplayOptions,
  groupSoundingsByOriginator,
  isRecordVisibleOnBranch,
  normalizeSoundingPetname,
  refreshSoundingsStatusPill,
  resolveOriginator,
  resolveSoundingFromRecords,
  resolveSoundingsDir,
  slugifyCwd,
  stripNumericPrefix,
  truncateSnippet,
  truncateWords,
  tryNormalizeSoundingPetname,
  type AnswerSoundingOutcome,
  type AnswerSoundingParams,
  type CreateSoundingParams,
  type RevokeSoundingOutcome,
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
          rec.status === "cancelled" ||
          rec.status === "lapsed")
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

    const prefs = getPreferences(cwd);
    let record: SoundingRecord;
    try {
      record = store.create({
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
        ...(ask.petname !== undefined ? { petname: ask.petname } : {}),
        ...(ask.amendsId !== undefined ? { amendsId: ask.amendsId } : {}),
        ...(ask.completedIds !== undefined ? { completedIds: ask.completedIds } : {}),
        question: ask.question,
        ...(ask.context !== undefined ? { context: ask.context } : {}),
        options: ask.options,
        ...(ask.recommendedId !== undefined ? { recommendedId: ask.recommendedId } : {}),
        ...(ask.recommendedIds !== undefined ? { recommendedIds: ask.recommendedIds } : {}),
        ...(ask.rationale !== undefined ? { rationale: ask.rationale } : {}),
        ...(ask.confidence !== undefined ? { confidence: ask.confidence } : {}),
        ...(ask.ifWrong !== undefined ? { ifWrong: ask.ifWrong } : {}),
        reversible: ask.reversible,
        ...(ask.reversible && ask.reversibleDefaultId !== undefined
          ? { reversibleDefaultId: ask.reversibleDefaultId }
          : {}),
        ...(ask.reversible && ask.reversibleDefaultIds !== undefined
          ? { reversibleDefaultIds: ask.reversibleDefaultIds }
          : {}),
        ...(ask.reversalPlan !== undefined ? { reversalPlan: ask.reversalPlan } : {}),
        timeoutMs: ask.timeoutMs ?? SOUNDINGS_DEFAULT_TIMEOUT_MS,
        ...(ask.allowOther !== undefined ? { allowOther: ask.allowOther } : {}),
        ...(ask.enableNote !== undefined ? { enableNote: ask.enableNote } : {}),
        ...(ask.enableDefer !== undefined ? { enableDefer: ask.enableDefer } : {}),
        ...(ask.allowMultiple !== undefined ? { allowMultiple: ask.allowMultiple } : {}),
        ...(ask.minSelections !== undefined ? { minSelections: ask.minSelections } : {}),
        ...(ask.maxSelections !== undefined ? { maxSelections: ask.maxSelections } : {}),
        ...(ask.randomizeOptions !== undefined
          ? { randomizeOptions: ask.randomizeOptions }
          : prefs.randomizeOptions
            ? { randomizeOptions: true }
            : {}),
        ...(ask.metadata !== undefined ? { metadata: ask.metadata } : {}),
      });
    } catch {
      return;
    }

    emitAskedEvent(pi, record, now());
    lastSeenMtimeByCwd.set(cwd, store.getBookMtimeMs());
    refreshSoundingsStatusPill(activeCtx, store);
    emitBearingsContribution(pi, activeCtx, store, now());
  });

  // Subscribe to synchronous escalation hails (`pi:soundings:hail`, protocol: 1, ADR-0008)
  pi.events?.on?.("pi:soundings:hail", (raw: unknown) => {
    const hail = parseHailEvent(raw);
    if (!hail) return;

    const sessionId = currentSessionId();
    if (hail.sessionId && sessionId && hail.sessionId !== sessionId) {
      return;
    }

    const promise = (async (): Promise<SoundingsHailResult> => {
      const targetCtx = activeCtx;
      const cwd = targetCtx?.cwd ?? process.cwd();
      const store = getStore(cwd);
      const prefs = getPreferences(cwd);
      const branchAnchorId = targetCtx?.sessionManager?.getLeafId?.() ?? null;
      const timeoutMs =
        hail.timeoutMs !== undefined && Number.isFinite(hail.timeoutMs) && hail.timeoutMs >= 0
          ? hail.timeoutMs
          : SOUNDINGS_DEFAULT_TIMEOUT_MS;
      const onUnanswered = hail.onUnanswered ?? "lapse";
      const failClosedOption = hail.failClosedOptionId
        ? hail.options.find((o) => o.id === hail.failClosedOptionId)
        : undefined;
      const enableDefer = hail.enableDefer ?? (onUnanswered === "park");

      const record = store.create({
        ...(hail.id !== undefined ? { id: hail.id } : {}),
        ...(hail.sessionId !== undefined
          ? { sessionId: hail.sessionId }
          : sessionId !== undefined
            ? { sessionId }
            : {}),
        branchAnchorId,
        source: "event",
        requester: hail.source,
        ...(hail.originatorKind !== undefined ? { originatorKind: hail.originatorKind } : {}),
        ...(hail.originatorLabel !== undefined ? { originatorLabel: hail.originatorLabel } : {}),
        ...(hail.authoredBy !== undefined ? { authoredBy: hail.authoredBy } : {}),
        ...(hail.authoredModel !== undefined ? { authoredModel: hail.authoredModel } : {}),
        ...(hail.visibility !== undefined ? { visibility: hail.visibility } : {}),
        question: hail.question,
        ...(hail.context !== undefined ? { context: hail.context } : {}),
        options: hail.options,
        ...(hail.recommendedId !== undefined ? { recommendedId: hail.recommendedId } : {}),
        ...(hail.rationale !== undefined ? { rationale: hail.rationale } : {}),
        ...(hail.confidence !== undefined ? { confidence: hail.confidence } : {}),
        ...(hail.ifWrong !== undefined ? { ifWrong: hail.ifWrong } : {}),
        reversible: false,
        ...(failClosedOption !== undefined ? { failClosedOptionId: failClosedOption.id } : {}),
        onUnanswered,
        timeoutMs,
        ...(hail.allowOther !== undefined ? { allowOther: hail.allowOther } : {}),
        ...(hail.enableNote !== undefined ? { enableNote: hail.enableNote } : {}),
        enableDefer,
        ...(hail.metadata !== undefined ? { metadata: hail.metadata } : {}),
      });

      emitAskedEvent(pi, record, now());
      lastSeenMtimeByCwd.set(cwd, store.getBookMtimeMs());
      refreshSoundingsStatusPill(targetCtx, store);
      emitBearingsContribution(pi, targetCtx, store, now());

      presence.query(pi, sessionId);
      const assessment = presence.assess({
        hasUI: targetCtx?.hasUI ?? false,
        ...(sessionId !== undefined ? { sessionId } : {}),
        nowMs: now(),
      });

      if (!targetCtx?.hasUI || assessment.away || (onUnanswered === "lapse" && timeoutMs === 0)) {
        const fastPathReason = !targetCtx?.hasUI
          ? "no_ui"
          : assessment.away
            ? (assessment.reason ?? "away")
            : "timeout_ms=0";

        if (onUnanswered === "park") {
          lastSeenMtimeByCwd.set(cwd, store.getBookMtimeMs());
          refreshSoundingsStatusPill(targetCtx, store);
          emitBearingsContribution(pi, targetCtx, store, now());
          return {
            status: "parked",
            soundingId: record.id,
            fastPathReason,
          };
        }

        const lapsed = store.markLapsed(record.id, {
          ...(failClosedOption !== undefined ? { failClosedOptionId: failClosedOption.id } : {}),
          fastPathReason,
        });
        emitLapsedEvent(pi, lapsed, fastPathReason, now());
        lastSeenMtimeByCwd.set(cwd, store.getBookMtimeMs());
        refreshSoundingsStatusPill(targetCtx, store);
        emitBearingsContribution(pi, targetCtx, store, now());
        return {
          status: "lapsed",
          soundingId: lapsed.id,
          ...(failClosedOption !== undefined
            ? {
                chosenOptionId: failClosedOption.id,
                chosenOptionLabel: failClosedOption.label,
              }
            : {}),
          fastPathReason,
        };
      }

      const effectivePrefs: SoundingsPreferences = {
        ...prefs,
        ...(options.idleResumeMs !== undefined ? { idleResumeMs: options.idleResumeMs } : {}),
        enableDefer,
      };

      const outcome = await runTuiCountdownPrompt({
        ctx: targetCtx,
        record,
        defaultOption: undefined,
        ...(failClosedOption !== undefined ? { failClosedOption } : {}),
        ...(onUnanswered === "lapse" && timeoutMs > 0
          ? { countdownMode: "fail_closed" as const }
          : {}),
        timeoutMs,
        idleResumeMs: effectivePrefs.idleResumeMs,
        preferences: effectivePrefs,
        now,
        canAutoDefault: false,
        signal: undefined,
        registerActivePrompt: (soundingId, onExternalResolution) => {
          activePromptResolvers.set(soundingId, onExternalResolution);
          return () => {
            activePromptResolvers.delete(soundingId);
          };
        },
      });

      if (outcome.kind === "resolved_externally") {
        const ext = outcome.record;
        lastSeenMtimeByCwd.set(cwd, store.getBookMtimeMs());
        refreshSoundingsStatusPill(targetCtx, store);
        emitBearingsContribution(pi, targetCtx, store, now());
        if (ext.status === "cancelled") {
          return {
            status: "cancelled",
            soundingId: ext.id,
            ...(failClosedOption !== undefined
              ? {
                  chosenOptionId: failClosedOption.id,
                  chosenOptionLabel: failClosedOption.label,
                }
              : {}),
          };
        }
        if (ext.status === "lapsed") {
          return {
            status: "lapsed",
            soundingId: ext.id,
            ...(failClosedOption !== undefined
              ? {
                  chosenOptionId: failClosedOption.id,
                  chosenOptionLabel: failClosedOption.label,
                }
              : {}),
            ...(ext.fastPathReason !== undefined ? { fastPathReason: ext.fastPathReason } : {}),
          };
        }
        return {
          status: "answered",
          soundingId: ext.id,
          ...(ext.chosenOptionId !== undefined ? { chosenOptionId: ext.chosenOptionId } : {}),
          ...(ext.chosenOptionLabel !== undefined
            ? { chosenOptionLabel: ext.chosenOptionLabel }
            : {}),
          ...(ext.isCustomAnswer ? { isCustomAnswer: true } : {}),
          ...(ext.note !== undefined ? { note: ext.note } : {}),
        };
      }

      if (outcome.kind === "picked") {
        presence.recordLocalHumanActivity(now());
        const answered = store.answer(record.id, {
          optionId: outcome.option.id,
          optionLabel: outcome.option.label,
          ...(outcome.isCustomAnswer ? { isCustomAnswer: true } : {}),
          ...(outcome.note !== undefined ? { note: outcome.note } : {}),
          answeredAt: now(),
        });
        emitAnsweredEvent(
          pi,
          answered.record,
          answered.resolution,
          answered.previousOptionId,
          now(),
        );
        lastSeenMtimeByCwd.set(cwd, store.getBookMtimeMs());
        refreshSoundingsStatusPill(targetCtx, store);
        emitBearingsContribution(pi, targetCtx, store, now());
        return {
          status: "answered",
          soundingId: answered.record.id,
          chosenOptionId: outcome.option.id,
          chosenOptionLabel: outcome.option.label,
          ...(outcome.isCustomAnswer ? { isCustomAnswer: true } : {}),
          ...(outcome.note !== undefined ? { note: outcome.note } : {}),
        };
      }

      if (outcome.kind === "deferred") {
        presence.recordLocalHumanActivity(now());
        if (outcome.note) {
          store.attachNote(record.id, outcome.note);
        }
        lastSeenMtimeByCwd.set(cwd, store.getBookMtimeMs());
        refreshSoundingsStatusPill(targetCtx, store);
        emitBearingsContribution(pi, targetCtx, store, now());
        return {
          status: "parked",
          soundingId: record.id,
          ...(outcome.note !== undefined ? { note: outcome.note } : {}),
          fastPathReason: "deferred",
        };
      }

      if (outcome.kind === "timeout") {
        if (onUnanswered === "park") {
          lastSeenMtimeByCwd.set(cwd, store.getBookMtimeMs());
          refreshSoundingsStatusPill(targetCtx, store);
          emitBearingsContribution(pi, targetCtx, store, now());
          return {
            status: "parked",
            soundingId: record.id,
            fastPathReason: "countdown_expired",
          };
        }
        const lapsed = store.markLapsed(record.id, {
          ...(failClosedOption !== undefined ? { failClosedOptionId: failClosedOption.id } : {}),
          fastPathReason: "countdown_expired",
        });
        emitLapsedEvent(pi, lapsed, "countdown_expired", now());
        lastSeenMtimeByCwd.set(cwd, store.getBookMtimeMs());
        refreshSoundingsStatusPill(targetCtx, store);
        emitBearingsContribution(pi, targetCtx, store, now());
        return {
          status: "lapsed",
          soundingId: lapsed.id,
          ...(failClosedOption !== undefined
            ? {
                chosenOptionId: failClosedOption.id,
                chosenOptionLabel: failClosedOption.label,
              }
            : {}),
          fastPathReason: "countdown_expired",
        };
      }

      // Active human cancellation (Esc)
      presence.recordLocalHumanActivity(now());
      const cancelled = store.cancel(record.id);
      emitAnsweredEvent(pi, cancelled, "cancelled", undefined, now());
      lastSeenMtimeByCwd.set(cwd, store.getBookMtimeMs());
      refreshSoundingsStatusPill(targetCtx, store);
      emitBearingsContribution(pi, targetCtx, store, now());
      return {
        status: "cancelled",
        soundingId: cancelled.id,
        ...(failClosedOption !== undefined
          ? {
              chosenOptionId: failClosedOption.id,
              chosenOptionLabel: failClosedOption.label,
            }
          : {}),
      };
    })();

    hail.claim(promise);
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
    const branchRecords = store.listForBranch(sessionId, branchIds, {
      includeArchived: true,
    });
    const records = filterQueryRecords(branchRecords, {
      ...(typeof req.soundingId === "string" ? { soundingId: req.soundingId } : {}),
      ...(typeof req.resolvedBy === "string" ? { resolvedBy: req.resolvedBy } : {}),
    });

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
