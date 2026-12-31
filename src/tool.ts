import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  Editor,
  type EditorTheme,
  Key,
  matchesKey,
  Text,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {
  DEFAULT_SOUNDINGS_PREFERENCES,
  resolveRuntimeSeatAuthor,
} from "./config.ts";
import type { PresenceBridge } from "./presence-bridge.ts";
import {
  emitAnsweredEvent,
  emitAskedEvent,
  emitDefaultedEvent,
} from "./protocol-v1.ts";
import {
  computeCounts,
  emitBearingsContribution,
  formatTimestampDisplay,
  getBranchEntryIds,
  getOrderedDisplayOptions,
  isRecordVisibleOnBranch,
  normalizeSoundingPetname,
  refreshSoundingsStatusPill,
  resolveOriginator,
  stripNumericPrefix,
  truncateSnippet,
  truncateWords,
  type SoundingBookStore,
} from "./store.ts";
import {
  GetSoundingParamsSchema,
  ListSoundingsParamsSchema,
  SOUNDINGS_CUSTOM_OPTION_ID,
  SOUNDINGS_DEFAULT_TIMEOUT_MS,
  TakeSoundingParamsSchema,
  type GetSoundingInput,
  type ListSoundingsInput,
  type SoundingOption,
  type SoundingRecord,
  type SoundingsPreferences,
  type SoundingVisibility,
  type TakeSoundingInput,
  type TakeSoundingToolDetails,
} from "./types.ts";
import { renderBoundedViewport } from "./viewport.ts";

export interface RegisterToolDeps {
  pi: ExtensionAPI;
  getStore: (cwd: string) => SoundingBookStore;
  getPreferences?: (cwd: string) => SoundingsPreferences;
  env?: Record<string, string | undefined>;
  presence: PresenceBridge;
  now: () => number;
  idleResumeMs?: number | null;
  defaultEnableDefer?: boolean;
  registerActivePrompt?: (
    soundingId: string,
    onExternalResolution: (record: SoundingRecord) => void,
  ) => () => void;
}

type PromptOutcome =
  | { kind: "picked"; option: SoundingOption; isCustomAnswer?: boolean; note?: string }
  | {
      kind: "picked_multi";
      optionIds: string[];
      customAnswerLabel?: string;
      allowEmptyOverride?: boolean;
      note?: string;
    }
  | { kind: "deferred"; note?: string }
  | { kind: "timeout" }
  | { kind: "cancelled" }
  | { kind: "resolved_externally"; record: SoundingRecord };

export function formatCountdownMmSs(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatCalmCountdown(remainingMs: number, initialTimeoutMs: number): string {
  if (initialTimeoutMs < 15_000) {
    return formatCountdownMmSs(remainingMs);
  }
  const clamped = Math.max(0, remainingMs);
  if (clamped > 60_000) {
    return `~${Math.ceil(clamped / 60_000)}m`;
  }
  if (clamped > 15_000) {
    return `~${Math.ceil(clamped / 15_000) * 15}s`;
  }
  return `${Math.ceil(clamped / 1000)}s`;
}

function buildHumanText(
  option: SoundingOption,
  note: string | undefined,
  soundingId: string,
  isCustomAnswer?: boolean,
): string {
  const lines = [
    isCustomAnswer
      ? `Human wrote custom response "${option.label}" (id: ${option.id}) [status: absolute, resolvedBy: human, isCustomAnswer: true, soundingId: ${soundingId}].`
      : `Human selected "${option.label}" (id: ${option.id}) [status: absolute, resolvedBy: human, soundingId: ${soundingId}].`,
  ];
  if (note && note.trim().length > 0) {
    lines.push(`Human note: ${note.trim()}`);
  }
  lines.push("Review or amend anytime via /soundings.");
  return lines.join("\n");
}

function buildHumanMultiText(record: SoundingRecord): string {
  const selectedIds = record.chosenOptionIds ?? [];
  const selectedLabels = record.chosenOptionLabels ?? [];
  const uncheckedIds = record.uncheckedOptionIds ?? [];
  const selectedDisplay =
    selectedIds.length > 0
      ? selectedIds.map((id, i) => `${id} ("${selectedLabels[i] ?? id}")`).join(", ")
      : "(none selected)";
  const lines = [
    `Human selected [${selectedDisplay}] [status: ${record.status}, resolvedBy: human, allowMultiple: true${record.isCustomAnswer ? ", isCustomAnswer: true" : ""}, soundingId: ${record.id}${record.petname ? `, petname: ${record.petname}` : ""}].`,
    `Unchecked option ids: [${uncheckedIds.join(", ")}]`,
  ];
  if (record.note && record.note.trim().length > 0) {
    lines.push(`Human note: ${record.note.trim()}`);
  }
  lines.push("Review or amend anytime via /soundings.");
  return lines.join("\n");
}

function notifyNisiAdopted(
  ctx: ExtensionContext,
  record: SoundingRecord,
  option: SoundingOption,
  reason: string | undefined,
): void {
  if (!ctx.hasUI || typeof ctx.ui?.notify !== "function") return;
  const snippet = truncateSnippet(record.question, 42);
  const via = reason === "countdown expired" ? "Countdown expired" : `Auto-defaulted (${reason ?? "away"})`;
  ctx.ui.notify(
    `[pi-soundings] ${via} -> provisional (nisi) "${option.label}" for "${snippet}". Review in /soundings.`,
    "warning",
  );
}

function notifyNisiMultiAdopted(
  ctx: ExtensionContext,
  record: SoundingRecord,
  reason: string | undefined,
): void {
  if (!ctx.hasUI || typeof ctx.ui?.notify !== "function") return;
  const snippet = truncateSnippet(record.question, 42);
  const via = reason === "countdown expired" ? "Countdown expired" : `Auto-defaulted (${reason ?? "away"})`;
  const labels = (record.chosenOptionLabels ?? record.chosenOptionIds ?? []).join(", ") || "(none)";
  ctx.ui.notify(
    `[pi-soundings] ${via} -> provisional (nisi) [${labels}] for "${snippet}". Review in /soundings.`,
    "warning",
  );
}

function buildNisiText(
  option: SoundingOption,
  soundingId: string,
  reversalPlan: string | undefined,
  reason: string | undefined,
): string {
  const lines = [
    "PROVISIONAL (nisi) DEFAULT ADOPTED — NOT HUMAN APPROVAL.",
    `Proceeding under declared reversible default "${option.label}" (id: ${option.id}) [status: nisi, resolvedBy: reversible_default${reason ? `, reason: ${reason}` : ""}].`,
    `Reversal plan: ${reversalPlan && reversalPlan.trim().length > 0 ? reversalPlan.trim() : "(none declared)"}`,
    `Logged to /soundings (soundingId: ${soundingId}) for asynchronous human ratification or override.`,
  ];
  return lines.join("\n");
}

function buildNisiMultiText(record: SoundingRecord, reason: string | undefined): string {
  const ids = record.chosenOptionIds ?? [];
  const labels = record.chosenOptionLabels ?? [];
  const unchecked = record.uncheckedOptionIds ?? [];
  const display = ids.map((id, i) => `${id} ("${labels[i] ?? id}")`).join(", ") || "(none)";
  const lines = [
    "PROVISIONAL (nisi) DEFAULT ADOPTED — NOT HUMAN APPROVAL.",
    `Proceeding under declared reversible defaults [${display}] [status: nisi, resolvedBy: reversible_default, allowMultiple: true${reason ? `, reason: ${reason}` : ""}].`,
    `Unchecked option ids: [${unchecked.join(", ")}]`,
    `Reversal plan: ${record.reversalPlan && record.reversalPlan.trim().length > 0 ? record.reversalPlan.trim() : "(none declared)"}`,
    `Logged to /soundings (soundingId: ${record.id}) for asynchronous human ratification or override.`,
  ];
  return lines.join("\n");
}

function buildQueuedPendingText(record: SoundingRecord, deferred = false): string {
  const safetyNote = deferred
    ? "Human deferred to /soundings — no provisional default applied."
    : record.reversible
      ? "No reversible default was declared; queued for explicit human selection."
      : "Marked irreversible (reversible: false) — never auto-defaults on timeout or away state.";
  return [
    `QUEUED AS PENDING IN /soundings (soundingId: ${record.id}) [status: pending, resolvedBy: queued_pending].`,
    safetyNote,
    "Do not guess or proceed past this decision; await human response via /soundings.",
  ].join("\n");
}

function validationErrorResult(
  question: string,
  message: string,
  reversible = false,
): {
  content: [{ type: "text"; text: string }];
  details: TakeSoundingToolDetails;
  isError: true;
} {
  return {
    content: [{ type: "text", text: `Error: ${message}` }],
    details: {
      soundingId: "",
      question,
      status: "cancelled",
      resolvedBy: "cancelled",
      reversible,
    },
    isError: true,
  };
}

export async function runTuiCountdownPrompt(params: {
  ctx: ExtensionContext;
  record: SoundingRecord;
  parentRecord?: SoundingRecord;
  defaultOption: SoundingOption | undefined;
  failClosedOption?: SoundingOption;
  countdownMode?: "nisi" | "fail_closed";
  timeoutMs: number;
  idleResumeMs: number | null;
  preferences: SoundingsPreferences;
  now: () => number;
  canAutoDefault: boolean;
  signal: AbortSignal | undefined;
  registerActivePrompt?: (
    soundingId: string,
    onExternalResolution: (record: SoundingRecord) => void,
  ) => () => void;
}): Promise<PromptOutcome> {
  const {
    ctx,
    record,
    parentRecord,
    defaultOption,
    failClosedOption,
    countdownMode = "nisi",
    timeoutMs,
    idleResumeMs,
    preferences,
    now,
    canAutoDefault,
    signal,
    registerActivePrompt,
  } = params;
  const hasCountdown = canAutoDefault || (countdownMode === "fail_closed" && timeoutMs > 0);

  if (signal?.aborted) {
    return { kind: "cancelled" };
  }

  const allowOther = record.allowOther ?? preferences.allowOther;
  const enableNote = record.enableNote ?? preferences.enableNote;
  const enableDefer = record.enableDefer ?? preferences.enableDefer;
  const isMulti = record.allowMultiple === true;
  const orderedOptions = getOrderedDisplayOptions(record);
  const completedSet = new Set<string>(record.completedIds ?? []);
  const amendDiff = record.amendmentDiff;
  const scopeChanged = Boolean(
    amendDiff && (amendDiff.questionChanged || amendDiff.contextChanged),
  );
  const formatOptLabel = (opt: SoundingOption): string =>
    record.randomizeOptions ? stripNumericPrefix(opt.label) : opt.label;

  // Fallback to ctx.ui.select when not in TUI or custom UI isn't implemented
  if (ctx.mode !== "tui" || typeof ctx.ui.custom !== "function") {
    if (isMulti) {
      const selected = new Set<string>(
        !scopeChanged && amendDiff ? amendDiff.unchangedApprovedIds : [],
      );
      let customText = "";
      const selectOpts: { timeout?: number; signal?: AbortSignal } = {};
      if (canAutoDefault) selectOpts.timeout = timeoutMs;
      if (signal) selectOpts.signal = signal;

      while (true) {
        const toggleChoices = orderedOptions
          .filter((o) => !completedSet.has(o.id))
          .map((o) => `${selected.has(o.id) ? "[x]" : "[ ]"} ${formatOptLabel(o)}`);
        const otherChoice = allowOther
          ? `${selected.has(SOUNDINGS_CUSTOM_OPTION_ID) ? "[x]" : "[ ]"} 0. Other${customText ? `: ${customText}` : ""}`
          : undefined;
        const doneChoice = "Confirm selection";
        const allItems = [
          doneChoice,
          ...toggleChoices,
          ...(otherChoice ? [otherChoice] : []),
        ];
        const picked = await ctx.ui.select(record.question, allItems, selectOpts);
        if (!picked) {
          if (signal?.aborted) return { kind: "cancelled" };
          return canAutoDefault ? { kind: "timeout" } : { kind: "cancelled" };
        }
        if (picked === doneChoice) {
          return {
            kind: "picked_multi",
            optionIds: [...selected],
            ...(selected.has(SOUNDINGS_CUSTOM_OPTION_ID) && customText
              ? { customAnswerLabel: customText }
              : {}),
          };
        }
        if (otherChoice && picked === otherChoice) {
          const custom = await ctx.ui.input(
            `Custom answer for: ${record.question}`,
            "Type your response...",
          );
          const trimmed = custom?.trim();
          if (trimmed) {
            customText = trimmed;
            selected.add(SOUNDINGS_CUSTOM_OPTION_ID);
          } else {
            selected.delete(SOUNDINGS_CUSTOM_OPTION_ID);
          }
          continue;
        }
        const toggleIdx = toggleChoices.indexOf(picked);
        const toggleable = orderedOptions.filter((o) => !completedSet.has(o.id));
        const opt = toggleIdx >= 0 ? toggleable[toggleIdx] : undefined;
        if (opt) {
          if (selected.has(opt.id)) selected.delete(opt.id);
          else selected.add(opt.id);
        }
      }
    }

    const labels = orderedOptions.map((o, idx) => {
      const tags: string[] = [];
      if (o.id === record.recommendedId) tags.push("recommended");
      if (canAutoDefault && o.id === defaultOption?.id) tags.push("nisi default");
      if (countdownMode === "fail_closed" && o.id === failClosedOption?.id) {
        tags.push("fail-closed");
      }
      const suffix = tags.length > 0 ? ` [${tags.join(", ")}]` : "";
      return `${idx + 1}. ${formatOptLabel(o)}${suffix}`;
    });
    const otherLabel = "0. Other — write custom response";
    if (allowOther) {
      labels.push(otherLabel);
    }

    const title = canAutoDefault && defaultOption
      ? `${record.question} (auto-default "${defaultOption.label}" on timeout)`
      : countdownMode === "fail_closed" && failClosedOption
        ? `${record.question} (fail-closed "${failClosedOption.label}" on timeout)`
        : record.question;

    const selectOpts: { timeout?: number; signal?: AbortSignal } = {};
    if (hasCountdown) selectOpts.timeout = timeoutMs;
    if (signal) selectOpts.signal = signal;

    const chosen = await ctx.ui.select(title, labels, selectOpts);
    if (!chosen) {
      if (signal?.aborted) return { kind: "cancelled" };
      return hasCountdown ? { kind: "timeout" } : { kind: "cancelled" };
    }
    if (allowOther && chosen === otherLabel) {
      const custom = await ctx.ui.input(
        `Custom answer for: ${record.question}`,
        "Type your response...",
      );
      const trimmed = custom?.trim();
      if (!trimmed) {
        return { kind: "cancelled" };
      }
      return {
        kind: "picked",
        option: { id: SOUNDINGS_CUSTOM_OPTION_ID, label: trimmed },
        isCustomAnswer: true,
      };
    }
    const idx = labels.indexOf(chosen);
    const matched = idx >= 0 ? orderedOptions[idx] : orderedOptions[0];
    return matched ? { kind: "picked", option: matched } : { kind: "cancelled" };
  }

  type RenderChoice =
    | { kind: "option"; option: SoundingOption; numberKey: number; completed: boolean }
    | { kind: "other"; numberKey: 0 };

  const choices: RenderChoice[] = orderedOptions.map((option, i) => ({
    kind: "option",
    option,
    numberKey: i + 1,
    completed: completedSet.has(option.id),
  }));
  if (allowOther) {
    choices.push({ kind: "other", numberKey: 0 });
  }

  const toggleableOptionIds = orderedOptions
    .filter((o) => !completedSet.has(o.id))
    .map((o) => o.id);
  const toggleableSet = new Set(toggleableOptionIds);

  const recommendedBatchIds = (() => {
    const raw =
      record.recommendedIds && record.recommendedIds.length > 0
        ? record.recommendedIds
        : record.recommendedId
          ? [record.recommendedId]
          : canAutoDefault && record.reversibleDefaultIds?.length
            ? record.reversibleDefaultIds
            : [];
    return raw.filter((id) => toggleableSet.has(id));
  })();

  const patchedMap = new Map(
    (amendDiff?.patchedOptions ?? []).map((p) => [p.id, p]),
  );
  const addedSet = new Set(amendDiff?.addedOptionIds ?? []);
  const unchangedApprovedSet = new Set(
    !scopeChanged && amendDiff ? amendDiff.unchangedApprovedIds : [],
  );

  const parentApprovedSet = new Set<string>();
  if (scopeChanged && parentRecord) {
    const prior = parentRecord.chosenOptionIds ??
      (parentRecord.chosenOptionId ? [parentRecord.chosenOptionId] : []);
    for (const cid of prior) {
      if (cid !== SOUNDINGS_CUSTOM_OPTION_ID && toggleableSet.has(cid)) {
        parentApprovedSet.add(cid);
      }
    }
  }
  const carryablePriorIds = [...parentApprovedSet].filter(
    (id) => !patchedMap.has(id),
  );

  return ctx.ui.custom<PromptOutcome>(
    (tui, theme, _kb, done) => {
      const recIdx = record.recommendedId
        ? orderedOptions.findIndex((o) => o.id === record.recommendedId)
        : record.recommendedIds?.[0]
          ? orderedOptions.findIndex((o) => o.id === record.recommendedIds![0])
          : -1;
      const defIdx = canAutoDefault && defaultOption
        ? orderedOptions.findIndex((o) => o.id === defaultOption.id)
        : canAutoDefault && record.reversibleDefaultIds?.[0]
          ? orderedOptions.findIndex((o) => o.id === record.reversibleDefaultIds![0])
          : -1;
      const initialIndex = recIdx >= 0 ? recIdx : defIdx >= 0 ? defIdx : 0;
      let optionIndex = initialIndex;
      let editorMode: "none" | "note" | "other" = "none";
      let showDetails = false;
      let noteText = "";
      let customAnswerText = "";
      // Human-Only Checkmark Law: fresh cards start []; amends_id pre-checks only unchangedApprovedIds when !scopeChanged
      let selectedIds = new Set<string>(
        isMulti && !scopeChanged && amendDiff ? amendDiff.unchangedApprovedIds : [],
      );
      let preSToggleSnapshot: Set<string> | null = null;
      let preAToggleSnapshot: Set<string> | null = null;
      let prePToggleSnapshot: Set<string> | null = null;
      let touchedAnyCheckbox = false;
      let pendingEmptyConfirm = false;
      let validationBanner: string | undefined;
      let remainingMs = timeoutMs;
      let deadlineAt = Date.now() + timeoutMs;
      let gesturePaused = false;
      let lastGestureAt: number | null = null;
      let pausedRemainingMs = timeoutMs;
      let lastDisplayLabel = formatCalmCountdown(remainingMs, timeoutMs);
      let settled = false;
      let scrollStartIdx = 0;
      let lastVisibleCount = 8;
      let cachedLines: string[] | undefined;
      let cachedWidth: number | undefined;
      let cachedRows: number | undefined;
      let timerId: ReturnType<typeof setInterval> | undefined;

      const hasDetails = Boolean(
        record.context ||
          record.confidence ||
          record.ifWrong ||
          (canAutoDefault && (defaultOption || record.reversibleDefaultIds !== undefined) && record.reversalPlan) ||
          orderedOptions.some((o) => Boolean(o.preview)) ||
          Boolean(amendDiff?.removedOptionIds.length),
      );

      const finish = (outcome: PromptOutcome): void => {
        if (settled) return;
        settled = true;
        cleanup();
        done(outcome);
      };

      const onAbort = (): void => {
        finish({ kind: "cancelled" });
      };

      let unsubExternal: (() => void) | undefined;

      const cleanup = (): void => {
        if (timerId !== undefined) {
          clearInterval(timerId);
          timerId = undefined;
        }
        unsubExternal?.();
        unsubExternal = undefined;
        signal?.removeEventListener("abort", onAbort);
      };

      signal?.addEventListener("abort", onAbort, { once: true });
      if (registerActivePrompt) {
        unsubExternal = registerActivePrompt(record.id, (extRecord) => {
          finish({ kind: "resolved_externally", record: extRecord });
        });
      }

      const editorTheme: EditorTheme = {
        borderColor: (s) => theme.fg("accent", s),
        selectList: {
          selectedPrefix: (t) => theme.fg("accent", t),
          selectedText: (t) => theme.fg("accent", t),
          description: (t) => theme.fg("muted", t),
          scrollInfo: (t) => theme.fg("dim", t),
          noMatch: (t) => theme.fg("warning", t),
        },
      };
      const editor = new Editor(tui, editorTheme);

      const refresh = (): void => {
        cachedLines = undefined;
        tui.requestRender();
      };

      const pauseOnGesture = (): void => {
        const nowTs = Date.now();
        lastGestureAt = nowTs;
        if (!hasCountdown) return;
        if (!gesturePaused) {
          const currentLeft = Math.max(0, deadlineAt - nowTs);
          const minGrace = Math.min(timeoutMs, 15_000);
          pausedRemainingMs = Math.max(currentLeft, minGrace);
          remainingMs = pausedRemainingMs;
          gesturePaused = true;
        }
      };

      if (hasCountdown) {
        const tickMs = Math.min(250, Math.max(10, Math.floor(timeoutMs / 2) || 10));
        // Keep the interval ref'd while mounted so pending timeout settlements are never
        // dropped in headless/RPC hosts before cleanup() clears it on exit.
        timerId = setInterval(() => {
          if (settled) return;
          const nowTs = Date.now();
          if (editorMode !== "none") {
            lastGestureAt = nowTs;
            return;
          }
          if (gesturePaused) {
            if (
              idleResumeMs !== null &&
              idleResumeMs > 0 &&
              lastGestureAt !== null &&
              nowTs - lastGestureAt >= idleResumeMs
            ) {
              gesturePaused = false;
              deadlineAt = nowTs + pausedRemainingMs;
              remainingMs = pausedRemainingMs;
              lastDisplayLabel = formatCalmCountdown(remainingMs, timeoutMs);
              refresh();
            }
            return;
          }
          remainingMs = Math.max(0, deadlineAt - nowTs);
          if (remainingMs <= 0) {
            finish({ kind: "timeout" });
            return;
          }
          const nextLabel = formatCalmCountdown(remainingMs, timeoutMs);
          if (nextLabel !== lastDisplayLabel) {
            lastDisplayLabel = nextLabel;
            refresh();
          }
        }, tickMs);
      }

      editor.onSubmit = (value) => {
        const trimmed = value.trim();
        if (editorMode === "other") {
          if (trimmed.length > 0) {
            if (isMulti) {
              customAnswerText = trimmed;
              selectedIds.add(SOUNDINGS_CUSTOM_OPTION_ID);
              touchedAnyCheckbox = true;
              pendingEmptyConfirm = false;
              validationBanner = undefined;
              editorMode = "none";
              pauseOnGesture();
              refresh();
              return;
            }
            finish({
              kind: "picked",
              option: { id: SOUNDINGS_CUSTOM_OPTION_ID, label: trimmed },
              isCustomAnswer: true,
              ...(noteText.length > 0 ? { note: noteText } : {}),
            });
            return;
          }
          if (isMulti) {
            customAnswerText = "";
            selectedIds.delete(SOUNDINGS_CUSTOM_OPTION_ID);
          }
          editorMode = "none";
          pauseOnGesture();
          refresh();
          return;
        }
        noteText = trimmed;
        editorMode = "none";
        pauseOnGesture();
        refresh();
      };

      const openOtherEditor = (): void => {
        if (!allowOther) return;
        const otherIdx = choices.findIndex((c) => c.kind === "other");
        if (otherIdx >= 0) optionIndex = otherIdx;
        editorMode = "other";
        pauseOnGesture();
        editor.setText(customAnswerText);
        refresh();
      };

      const applyToggleTarget = (
        targetIds: readonly string[],
        snapshotRef: "s" | "a" | "p",
      ): void => {
        if (targetIds.length === 0) return;
        const prevSnap =
          snapshotRef === "s"
            ? preSToggleSnapshot
            : snapshotRef === "a"
              ? preAToggleSnapshot
              : prePToggleSnapshot;

        const targetActive =
          prevSnap !== null ||
          (targetIds.every((id) => selectedIds.has(id)) && selectedIds.size === targetIds.length);

        if (targetActive && prevSnap !== null) {
          selectedIds = new Set(prevSnap);
          if (snapshotRef === "s") preSToggleSnapshot = null;
          else if (snapshotRef === "a") preAToggleSnapshot = null;
          else prePToggleSnapshot = null;
        } else if (targetActive) {
          for (const id of targetIds) selectedIds.delete(id);
          if (snapshotRef === "s") preSToggleSnapshot = null;
          else if (snapshotRef === "a") preAToggleSnapshot = null;
          else prePToggleSnapshot = null;
        } else {
          const snapshot = new Set(selectedIds);
          if (snapshotRef === "s") {
            preSToggleSnapshot = snapshot;
            preAToggleSnapshot = null;
            prePToggleSnapshot = null;
          } else if (snapshotRef === "a") {
            preAToggleSnapshot = snapshot;
            preSToggleSnapshot = null;
            prePToggleSnapshot = null;
          } else {
            prePToggleSnapshot = snapshot;
            preSToggleSnapshot = null;
            preAToggleSnapshot = null;
          }
          if (snapshotRef === "a") {
            for (const id of targetIds) selectedIds.add(id);
          } else {
            for (const id of targetIds) selectedIds.add(id);
          }
        }
        touchedAnyCheckbox = true;
        pendingEmptyConfirm = false;
        validationBanner = undefined;
        pauseOnGesture();
        refresh();
      };

      const toggleOptionId = (id: string): void => {
        if (selectedIds.has(id)) {
          selectedIds.delete(id);
        } else {
          selectedIds.add(id);
        }
        preSToggleSnapshot = null;
        preAToggleSnapshot = null;
        prePToggleSnapshot = null;
        touchedAnyCheckbox = true;
        pendingEmptyConfirm = false;
        validationBanner = undefined;
        pauseOnGesture();
        refresh();
      };

      const attemptMultiSubmit = (): void => {
        const effectiveMin = record.minSelections ?? (record.supersedesId ? 0 : 1);
        if (
          record.maxSelections !== undefined &&
          selectedIds.size > record.maxSelections
        ) {
          validationBanner = `Select at most ${record.maxSelections} option(s).`;
          pauseOnGesture();
          refresh();
          return;
        }
        if (selectedIds.size === 0) {
          if (effectiveMin > 0) {
            const sHint =
              recommendedBatchIds.length > 0 ? " (or press s for recommended)" : "";
            validationBanner = `Select at least ${effectiveMin} option(s)${sHint}.`;
            pauseOnGesture();
            refresh();
            return;
          }
          if (
            preferences.confirmEmptyMultiSelect &&
            !touchedAnyCheckbox &&
            !pendingEmptyConfirm
          ) {
            pendingEmptyConfirm = true;
            validationBanner =
              "You didn't select any option — was this intentional? Press Enter again to confirm empty" +
              (recommendedBatchIds.length > 0 ? ", or s for recommended." : ".");
            pauseOnGesture();
            refresh();
            return;
          }
        } else if (selectedIds.size < effectiveMin) {
          validationBanner = `Select at least ${effectiveMin} option(s).`;
          pauseOnGesture();
          refresh();
          return;
        }

        const canonicalSelected: string[] = [];
        for (const opt of record.options) {
          if (selectedIds.has(opt.id)) canonicalSelected.push(opt.id);
        }
        if (selectedIds.has(SOUNDINGS_CUSTOM_OPTION_ID)) {
          canonicalSelected.push(SOUNDINGS_CUSTOM_OPTION_ID);
        }

        finish({
          kind: "picked_multi",
          optionIds: canonicalSelected,
          ...(selectedIds.has(SOUNDINGS_CUSTOM_OPTION_ID) && customAnswerText
            ? { customAnswerLabel: customAnswerText }
            : {}),
          ...(pendingEmptyConfirm ? { allowEmptyOverride: true } : {}),
          ...(noteText.length > 0 ? { note: noteText } : {}),
        });
      };

      function handleInput(data: string): void {
        if (settled) return;

        if (editorMode !== "none") {
          pauseOnGesture();
          if (matchesKey(data, Key.escape)) {
            editorMode = "none";
            editor.setText("");
            refresh();
            return;
          }
          editor.handleInput(data);
          refresh();
          return;
        }

        const maxFocusIdx = isMulti ? choices.length : Math.max(0, choices.length - 1);

        if (matchesKey(data, Key.up)) {
          optionIndex = Math.max(0, optionIndex - 1);
          pauseOnGesture();
          refresh();
          return;
        }
        if (matchesKey(data, Key.down)) {
          optionIndex = Math.min(maxFocusIdx, optionIndex + 1);
          pauseOnGesture();
          refresh();
          return;
        }
        if (matchesKey(data, Key.pageUp)) {
          const step = Math.max(3, lastVisibleCount - 1);
          optionIndex = Math.max(0, optionIndex - step);
          pauseOnGesture();
          refresh();
          return;
        }
        if (matchesKey(data, Key.pageDown)) {
          const step = Math.max(3, lastVisibleCount - 1);
          optionIndex = Math.min(maxFocusIdx, optionIndex + step);
          pauseOnGesture();
          refresh();
          return;
        }
        if (matchesKey(data, Key.home)) {
          optionIndex = 0;
          pauseOnGesture();
          refresh();
          return;
        }
        if (matchesKey(data, Key.end)) {
          optionIndex = maxFocusIdx;
          pauseOnGesture();
          refresh();
          return;
        }

        if (hasDetails && (data === "?" || matchesKey(data, "i"))) {
          showDetails = !showDetails;
          pauseOnGesture();
          refresh();
          return;
        }

        if (enableNote && matchesKey(data, "n")) {
          editorMode = "note";
          pauseOnGesture();
          editor.setText(noteText);
          refresh();
          return;
        }

        if (allowOther && (matchesKey(data, "o") || data === "0")) {
          openOtherEditor();
          return;
        }

        if (enableDefer && matchesKey(data, "d")) {
          finish({
            kind: "deferred",
            ...(noteText.length > 0 ? { note: noteText } : {}),
          });
          return;
        }

        if (isMulti) {
          if (data === " ") {
            if (optionIndex === choices.length) {
              attemptMultiSubmit();
              return;
            }
            const choice = choices[optionIndex];
            if (!choice) return;
            if (choice.kind === "other") {
              if (selectedIds.has(SOUNDINGS_CUSTOM_OPTION_ID)) {
                toggleOptionId(SOUNDINGS_CUSTOM_OPTION_ID);
              } else {
                openOtherEditor();
              }
              return;
            }
            if (!choice.completed) {
              toggleOptionId(choice.option.id);
            }
            return;
          }

          if (matchesKey(data, "s") && recommendedBatchIds.length > 0) {
            const capped =
              record.maxSelections !== undefined
                ? recommendedBatchIds.slice(0, record.maxSelections)
                : recommendedBatchIds;
            applyToggleTarget(capped, "s");
            return;
          }

          if (
            matchesKey(data, "a") &&
            (record.maxSelections === undefined ||
              toggleableOptionIds.length <= record.maxSelections)
          ) {
            applyToggleTarget(toggleableOptionIds, "a");
            return;
          }

          if (
            matchesKey(data, "p") &&
            scopeChanged &&
            carryablePriorIds.length > 0
          ) {
            const capped =
              record.maxSelections !== undefined
                ? carryablePriorIds.slice(0, record.maxSelections)
                : carryablePriorIds;
            applyToggleTarget(capped, "p");
            return;
          }

          if (data.length === 1 && data >= "1" && data <= "9") {
            const idx = Number.parseInt(data, 10) - 1;
            const choice = choices[idx];
            if (choice && choice.kind === "option" && !choice.completed) {
              optionIndex = idx;
              toggleOptionId(choice.option.id);
            }
            return;
          }

          if (matchesKey(data, Key.enter)) {
            if (optionIndex === choices.length) {
              attemptMultiSubmit();
              return;
            }
            const choice = choices[optionIndex];
            if (
              choice &&
              choice.kind === "other" &&
              !selectedIds.has(SOUNDINGS_CUSTOM_OPTION_ID) &&
              selectedIds.size === 0
            ) {
              openOtherEditor();
              return;
            }
            attemptMultiSubmit();
            return;
          }

          if (matchesKey(data, Key.escape)) {
            finish({ kind: "cancelled" });
          }
          return;
        }

        if (matchesKey(data, Key.enter)) {
          const choice = choices[optionIndex];
          if (!choice) return;
          if (choice.kind === "other") {
            openOtherEditor();
            return;
          }
          finish({
            kind: "picked",
            option: choice.option,
            ...(noteText.length > 0 ? { note: noteText } : {}),
          });
          return;
        }

        // Numbered shortcuts 1..9
        if (data.length === 1 && data >= "1" && data <= "9") {
          const idx = Number.parseInt(data, 10) - 1;
          const choice = choices[idx];
          if (choice && choice.kind === "option") {
            optionIndex = idx;
            finish({
              kind: "picked",
              option: choice.option,
              ...(noteText.length > 0 ? { note: noteText } : {}),
            });
          }
          return;
        }

        if (matchesKey(data, Key.escape)) {
          finish({ kind: "cancelled" });
        }
      }

      function render(width: number): string[] {
        const termRows = tui.terminal?.rows;
        if (cachedLines && cachedWidth === width && cachedRows === termRows) {
          return cachedLines;
        }
        const renderWidth = Math.max(1, width);
        const topLines: string[] = [];
        const choiceBlocks: string[][] = [];
        const bottomLines: string[] = [];

        const addWrappedTo = (target: string[], text: string): void => {
          target.push(...wrapTextWithAnsi(text, renderWidth));
        };

        const addWrappedWithPrefixTo = (
          target: string[],
          prefix: string,
          text: string,
        ): void => {
          const prefixWidth = visibleWidth(prefix);
          if (prefixWidth >= renderWidth) {
            addWrappedTo(target, prefix + text);
            return;
          }
          const wrapped = wrapTextWithAnsi(text, renderWidth - prefixWidth);
          const cont = " ".repeat(prefixWidth);
          for (let i = 0; i < wrapped.length; i++) {
            target.push(`${i === 0 ? prefix : cont}${wrapped[i]}`);
          }
        };

        topLines.push(theme.fg("accent", "─".repeat(renderWidth)));

        const recIdxInOptions = record.recommendedId
          ? orderedOptions.findIndex((o) => o.id === record.recommendedId)
          : -1;
        const recOption = recIdxInOptions >= 0 ? orderedOptions[recIdxInOptions] : undefined;
        const defNum = defaultOption
          ? orderedOptions.findIndex((o) => o.id === defaultOption.id) + 1
          : 0;
        const sameAsDefault =
          Boolean(canAutoDefault && defaultOption && recOption && defaultOption.id === recOption.id);

        const pausedSuffix =
          idleResumeMs !== null && idleResumeMs > 0
            ? `paused while reviewing (resumes after ${Math.round(idleResumeMs / 60_000)}m idle)`
            : "paused while reviewing";
        const timingClause = gesturePaused
          ? pausedSuffix
          : countdownMode === "fail_closed"
            ? `fail-closed in ${formatCalmCountdown(remainingMs, timeoutMs)}`
            : `nisi default in ${formatCalmCountdown(remainingMs, timeoutMs)}`;
        const metaTokens: string[] = [];
        if (record.petname) {
          metaTokens.push(record.petname);
        }
        if (record.supersedesId) {
          metaTokens.push(`amends ${record.supersedesId}, rev ${record.revision ?? 2}`);
        }
        if (preferences.showAuthor && record.authoredBy) {
          metaTokens.push(`by ${record.authoredBy}`);
        }
        const tsDisplay = formatTimestampDisplay(
          record.createdAt,
          now(),
          preferences.showTimestamp,
        );
        if (tsDisplay) {
          metaTokens.push(
            preferences.showTimestamp === "clock" ? `asked at ${tsDisplay}` : `asked ${tsDisplay}`,
          );
        }
        const metaSuffix = metaTokens.length > 0 ? ` · ${metaTokens.join(" · ")}` : "";
        const multiBatchDefaultLabel =
          canAutoDefault && isMulti && record.reversibleDefaultIds !== undefined
            ? record.reversibleDefaultIds.length > 0
              ? record.reversibleDefaultIds
                  .map((id) => orderedOptions.find((o) => o.id === id)?.label ?? id)
                  .join(", ")
              : "(none)"
            : undefined;
        const failClosedNum = failClosedOption
          ? orderedOptions.findIndex((o) => o.id === failClosedOption.id) + 1
          : 0;
        const headerBadge = canAutoDefault && defaultOption
          ? sameAsDefault
            ? `Sounding${metaSuffix} · ${timingClause} -> ${defNum}. ${defaultOption.label} (recommended)`
            : `Sounding${metaSuffix} · ${timingClause} -> ${defNum}. ${defaultOption.label}`
          : countdownMode === "fail_closed"
            ? failClosedOption
              ? `Hail${metaSuffix} · ${timingClause} -> ${failClosedNum}. ${failClosedOption.label}`
              : `Hail${metaSuffix} · ${timingClause}`
            : multiBatchDefaultLabel
              ? `Sounding${metaSuffix} · ${timingClause} -> [${multiBatchDefaultLabel}]`
              : record.reversible
                ? `Sounding${metaSuffix} · explicit choice required (no auto-default)`
                : `Sounding${metaSuffix} · irreversible (explicit choice required)`;
        addWrappedWithPrefixTo(topLines, " ", theme.fg("dim", headerBadge));
        topLines.push("");

        if (scopeChanged && amendDiff) {
          addWrappedWithPrefixTo(
            topLines,
            " ",
            theme.fg("warning", "! QUESTION / CONTEXT CHANGED — all prior checks reset to [ ]"),
          );
          if (amendDiff.questionChanged && amendDiff.previousQuestion !== undefined) {
            addWrappedWithPrefixTo(topLines, " ", theme.fg("dim", `  was Q: ${amendDiff.previousQuestion}`));
            addWrappedWithPrefixTo(topLines, " ", theme.fg("dim", `  now Q: ${record.question}`));
          }
          if (amendDiff.contextChanged) {
            addWrappedWithPrefixTo(
              topLines,
              " ",
              theme.fg("dim", `  was Context: ${amendDiff.previousContext || "(none)"}`),
            );
            addWrappedWithPrefixTo(
              topLines,
              " ",
              theme.fg("dim", `  now Context: ${record.context || "(none)"}`),
            );
          }
          topLines.push("");
        }

        addWrappedWithPrefixTo(topLines, " ", theme.fg("text", theme.bold(record.question)));

        if (sameAsDefault) {
          if (record.rationale) {
            addWrappedWithPrefixTo(
              topLines,
              " ",
              theme.fg("muted", `Why: ${truncateWords(record.rationale, 18, 110)}`),
            );
          }
        } else if (recOption || (isMulti && recommendedBatchIds.length > 0) || record.rationale) {
          const recLead = recOption
            ? `Recommend ${recIdxInOptions + 1}. ${formatOptLabel(recOption)}`
            : isMulti && recommendedBatchIds.length > 0
              ? `Recommend [${recommendedBatchIds
                  .map((id) => formatOptLabel(orderedOptions.find((o) => o.id === id) ?? { id, label: id }))
                  .join(", ")}]`
              : "Recommendation";
          const ratSuffix = record.rationale
            ? ` — ${truncateWords(record.rationale, 18, 110)}`
            : "";
          addWrappedWithPrefixTo(topLines, " ", theme.fg("accent", recLead) + theme.fg("muted", ratSuffix));
        }

        if (showDetails) {
          if (record.confidence) {
            addWrappedWithPrefixTo(
              topLines,
              " ",
              theme.fg("dim", `Confidence: ${truncateWords(record.confidence, 18, 110)}`),
            );
          }
          if (record.ifWrong) {
            addWrappedWithPrefixTo(
              topLines,
              " ",
              theme.fg("dim", `If wrong: ${truncateWords(record.ifWrong, 18, 110)}`),
            );
          }
          if (record.context) {
            addWrappedWithPrefixTo(topLines, " ", theme.fg("muted", `Context: ${record.context}`));
          }
          if (amendDiff?.removedOptionIds.length) {
            addWrappedWithPrefixTo(
              topLines,
              " ",
              theme.fg("dim", `Removed since prior: ${amendDiff.removedOptionIds.join(", ")}`),
            );
          }
        }
        topLines.push("");

        for (let i = 0; i < choices.length; i++) {
          const choice = choices[i]!;
          const blk: string[] = [];
          const selected = i === optionIndex;
          const prefix = selected ? theme.fg("accent", "> ") : "  ";
          if (choice.kind === "other") {
            const labelColor = selected || editorMode === "other" ? "accent" : "text";
            const otherChecked = isMulti
              ? selectedIds.has(SOUNDINGS_CUSTOM_OPTION_ID)
                ? "[x] "
                : "[ ] "
              : "";
            const otherText =
              isMulti && selectedIds.has(SOUNDINGS_CUSTOM_OPTION_ID) && customAnswerText
                ? `0. Other: "${customAnswerText}"`
                : "0. Other — write custom response";
            addWrappedWithPrefixTo(blk, prefix, theme.fg(labelColor, `${otherChecked}${otherText}`));
            choiceBlocks.push(blk);
            continue;
          }
          const opt = choice.option;
          const optLabel = formatOptLabel(opt);
          const tags: string[] = [];
          if (opt.id === record.recommendedId || recommendedBatchIds.includes(opt.id)) {
            tags.push("recommended");
          }
          if (
            canAutoDefault &&
            (opt.id === defaultOption?.id || record.reversibleDefaultIds?.includes(opt.id))
          ) {
            tags.push("nisi default");
          }
          if (countdownMode === "fail_closed" && opt.id === failClosedOption?.id) {
            tags.push("fail-closed");
          }
          if (choice.completed) {
            tags.push("completed · prior");
          } else if (addedSet.has(opt.id)) {
            tags.push("NEW");
          } else if (patchedMap.has(opt.id)) {
            tags.push("CHANGED -> forced unchecked");
          } else if (unchangedApprovedSet.has(opt.id)) {
            tags.push("unchanged · prior approved");
          } else if (scopeChanged && parentApprovedSet.has(opt.id)) {
            tags.push("prior ✓ under previous question");
          }
          const tagSuffix = tags.length > 0 ? theme.fg("dim", ` [${tags.join(", ")}]`) : "";
          const labelColor = choice.completed ? "dim" : selected ? "accent" : "text";
          const checkBox = isMulti
            ? choice.completed
              ? "✓  "
              : selectedIds.has(opt.id)
                ? "[x] "
                : "[ ] "
            : "";
          addWrappedWithPrefixTo(
            blk,
            prefix,
            theme.fg(labelColor, `${checkBox}${choice.numberKey}. ${optLabel}`) + tagSuffix,
          );
          if (opt.description) {
            addWrappedWithPrefixTo(blk, "     ", theme.fg("muted", opt.description));
          }
          const patch = patchedMap.get(opt.id);
          if (patch) {
            if (patch.previous.label !== patch.current.label) {
              addWrappedWithPrefixTo(blk, "     ", theme.fg("dim", `was label: ${patch.previous.label}`));
            }
            if ((patch.previous.preview ?? "") !== (patch.current.preview ?? "")) {
              addWrappedWithPrefixTo(
                blk,
                "     ",
                theme.fg("dim", `was preview: ${patch.previous.preview ?? "(none)"}`),
              );
              addWrappedWithPrefixTo(
                blk,
                "     ",
                theme.fg("dim", `now preview: ${patch.current.preview ?? "(none)"}`),
              );
            }
          }
          if (showDetails && opt.preview) {
            addWrappedWithPrefixTo(blk, "     ", theme.fg("dim", `Preview: ${opt.preview}`));
          }
          choiceBlocks.push(blk);
        }

        if (isMulti) {
          bottomLines.push("");
          const submitFocused = optionIndex === choices.length;
          const submitPrefix = submitFocused ? theme.fg("accent", "> ") : "  ";
          const submitColor = submitFocused
            ? "accent"
            : selectedIds.size > 0
              ? "success"
              : "muted";
          addWrappedWithPrefixTo(
            bottomLines,
            submitPrefix,
            theme.fg(submitColor, `[ ✓ Submit selection (${selectedIds.size} checked) ]`),
          );
        }

        if (noteText.length > 0 && editorMode !== "note") {
          bottomLines.push("");
          addWrappedWithPrefixTo(bottomLines, " ", theme.fg("muted", `Note: ${noteText}`));
        }

        if (validationBanner) {
          bottomLines.push("");
          addWrappedWithPrefixTo(bottomLines, " ", theme.fg("warning", validationBanner));
        }

        if (editorMode === "note") {
          bottomLines.push("");
          addWrappedWithPrefixTo(bottomLines, " ", theme.fg("muted", "Attach note (Enter saves, Esc closes):"));
          for (const line of editor.render(Math.max(1, renderWidth - 2))) {
            bottomLines.push(` ${line}`);
          }
        } else if (editorMode === "other") {
          bottomLines.push("");
          const otherPrompt = isMulti
            ? "Your custom response (Enter checks 0. Other, Esc back):"
            : "Your custom response (Enter submits, Esc back):";
          addWrappedWithPrefixTo(bottomLines, " ", theme.fg("muted", otherPrompt));
          for (const line of editor.render(Math.max(1, renderWidth - 2))) {
            bottomLines.push(` ${line}`);
          }
        }

        if (
          showDetails &&
          canAutoDefault &&
          (defaultOption || record.reversibleDefaultIds !== undefined) &&
          record.reversalPlan
        ) {
          bottomLines.push("");
          addWrappedWithPrefixTo(
            bottomLines,
            " ",
            theme.fg("dim", `Reversal plan if defaulted: ${record.reversalPlan}`),
          );
        }

        bottomLines.push("");
        const helpParts: string[] = isMulti
          ? ["↑↓ move", "Space/1-9 toggle"]
          : ["↑↓ or 1-9 select"];
        if (isMulti && recommendedBatchIds.length > 0) helpParts.push("s recommended");
        if (
          isMulti &&
          (record.maxSelections === undefined ||
            toggleableOptionIds.length <= record.maxSelections)
        ) {
          helpParts.push("a all");
        }
        if (isMulti && scopeChanged && carryablePriorIds.length > 0) {
          helpParts.push("p carry prior");
        }
        if (allowOther) helpParts.push("0/o other");
        if (enableNote) helpParts.push("n note");
        if (hasDetails) helpParts.push(showDetails ? "? less" : "? details");
        if (enableDefer) helpParts.push("d defer");
        helpParts.push("Enter confirm", "Esc cancel");
        const help =
          editorMode === "note"
            ? "Enter save note · Esc back"
            : editorMode === "other"
              ? isMulti
                ? "Enter attach custom answer · Esc back"
                : "Enter submit custom answer · Esc back"
              : helpParts.join(" · ");
        addWrappedWithPrefixTo(bottomLines, " ", theme.fg("dim", help));
        bottomLines.push(theme.fg("accent", "─".repeat(renderWidth)));

        const vp = renderBoundedViewport({
          termRows,
          maxWidth: renderWidth,
          topLines,
          choiceBlocks,
          bottomLines,
          focusedChoiceIdx: Math.min(optionIndex, Math.max(0, choices.length - 1)),
          prevScrollStart: scrollStartIdx,
          totalOptionCount: orderedOptions.length,
          ...(isMulti ? { checkedCount: selectedIds.size } : {}),
          formatTopScrollBar: (hiddenAbove, statusHint) =>
            truncateToWidth(
              theme.fg("dim", `  ↑ ${hiddenAbove} more above (#1..#${hiddenAbove}) · PgUp    [${statusHint}]`),
              renderWidth,
              "…",
            ),
          formatBottomScrollBar: (hiddenBelow, statusHint) =>
            truncateToWidth(
              theme.fg("dim", `  ↓ ${hiddenBelow} more below · PgDn    [${statusHint}]`),
              renderWidth,
              "…",
            ),
        });

        scrollStartIdx = vp.scrollStart;
        lastVisibleCount = Math.max(1, vp.visibleCount);
        cachedLines = vp.lines;
        cachedWidth = width;
        cachedRows = termRows;
        return vp.lines;
      }

      return {
        render,
        capturesViewportInput: true,
        invalidate: () => {
          cachedLines = undefined;
          cachedWidth = undefined;
          cachedRows = undefined;
        },
        handleInput,
        dispose: cleanup,
      };
    },
    {
      blocked: {
        kind: "question",
        message: record.question,
      },
    },
  );
}

export function registerTakeSoundingTool(deps: RegisterToolDeps): void {
  const { pi, getStore, presence, now } = deps;
  const env = deps.env ?? process.env;
  const getPreferences =
    deps.getPreferences ?? (() => ({ ...DEFAULT_SOUNDINGS_PREFERENCES }));

  pi.registerTool({
    name: "take_sounding",
    label: "Take Sounding",
    description:
      "Ask the human a multi-choice decision question with an optional declared reversible default (nisi) and reversal plan. When reversible is true and the human is away or countdown expires, adopts the declared default provisionally and logs it to /soundings. When reversible is false, never auto-defaults.",
    parameters: TakeSoundingParamsSchema,
    executionMode: "sequential",

    async execute(_toolCallId, params: TakeSoundingInput, signal, _onUpdate, ctx) {
      if (!Array.isArray(params.options) || params.options.length === 0) {
        return validationErrorResult(
          params.question,
          "options must contain at least one choice.",
          params.reversible,
        );
      }

      const optionIds = new Set<string>();
      for (const opt of params.options) {
        const trimmedId = opt.id.trim();
        if (!trimmedId) {
          return validationErrorResult(
            params.question,
            "every option must have a non-empty id.",
            params.reversible,
          );
        }
        if (trimmedId === SOUNDINGS_CUSTOM_OPTION_ID) {
          return validationErrorResult(
            params.question,
            `option id "${SOUNDINGS_CUSTOM_OPTION_ID}" is reserved for custom ("Other") answers.`,
            params.reversible,
          );
        }
        if (optionIds.has(trimmedId)) {
          return validationErrorResult(
            params.question,
            `duplicate option id "${trimmedId}".`,
            params.reversible,
          );
        }
        optionIds.add(trimmedId);
      }

      if (params.recommended_id !== undefined && !optionIds.has(params.recommended_id)) {
        return validationErrorResult(
          params.question,
          `recommended_id "${params.recommended_id}" does not match any option id.`,
          params.reversible,
        );
      }

      if (
        params.reversible &&
        params.reversible_default_id !== undefined &&
        !optionIds.has(params.reversible_default_id)
      ) {
        return validationErrorResult(
          params.question,
          `reversible_default_id "${params.reversible_default_id}" does not match any option id.`,
          params.reversible,
        );
      }

      if (params.recommended_ids !== undefined) {
        for (const rid of params.recommended_ids) {
          if (!optionIds.has(rid)) {
            return validationErrorResult(
              params.question,
              `recommended_ids entry "${rid}" does not match any option id.`,
              params.reversible,
            );
          }
        }
      }

      if (params.reversible && params.reversible_default_ids !== undefined) {
        for (const did of params.reversible_default_ids) {
          if (!optionIds.has(did)) {
            return validationErrorResult(
              params.question,
              `reversible_default_ids entry "${did}" does not match any option id.`,
              params.reversible,
            );
          }
        }
      }

      if (
        params.min_selections !== undefined &&
        (!Number.isFinite(params.min_selections) || params.min_selections < 0)
      ) {
        return validationErrorResult(
          params.question,
          "min_selections must be a non-negative finite number.",
          params.reversible,
        );
      }

      if (
        params.max_selections !== undefined &&
        (!Number.isFinite(params.max_selections) || params.max_selections < 1)
      ) {
        return validationErrorResult(
          params.question,
          "max_selections must be >= 1.",
          params.reversible,
        );
      }

      if (
        params.min_selections !== undefined &&
        params.max_selections !== undefined &&
        params.min_selections > params.max_selections
      ) {
        return validationErrorResult(
          params.question,
          "min_selections cannot exceed max_selections.",
          params.reversible,
        );
      }

      if (params.petname !== undefined && params.petname.trim().length > 0) {
        try {
          normalizeSoundingPetname(params.petname);
        } catch (err) {
          return validationErrorResult(
            params.question,
            err instanceof Error ? err.message : String(err),
            params.reversible,
          );
        }
      }

      if (
        params.timeout_ms !== undefined &&
        (!Number.isFinite(params.timeout_ms) || params.timeout_ms < 0)
      ) {
        return validationErrorResult(
          params.question,
          "timeout_ms must be a non-negative finite number.",
          params.reversible,
        );
      }

      const visibilityRaw = params.visibility?.trim();
      let visibility: SoundingVisibility | undefined;
      if (visibilityRaw !== undefined && visibilityRaw.length > 0) {
        if (visibilityRaw !== "workspace" && visibilityRaw !== "session") {
          return validationErrorResult(
            params.question,
            `visibility must be 'workspace' or 'session' (got "${visibilityRaw}").`,
            params.reversible,
          );
        }
        visibility = visibilityRaw;
      }

      const prefs = getPreferences(ctx.cwd);
      const effectivePrefs: SoundingsPreferences = {
        ...prefs,
        ...(deps.idleResumeMs !== undefined ? { idleResumeMs: deps.idleResumeMs } : {}),
        ...(deps.defaultEnableDefer !== undefined
          ? { enableDefer: deps.defaultEnableDefer }
          : {}),
      };

      const timeoutMs = params.timeout_ms ?? SOUNDINGS_DEFAULT_TIMEOUT_MS;
      const store = getStore(ctx.cwd);
      const sessionId = ctx.sessionManager?.getSessionId?.();
      const branchAnchorId = ctx.sessionManager?.getLeafId?.() ?? null;
      const authoredBy = resolveRuntimeSeatAuthor(params.authored_by, env);
      const authoredModel = ctx.model
        ? `${ctx.model.provider}/${ctx.model.id}`
        : env.PI_MODEL
          ? env.PI_PROVIDER
            ? `${env.PI_PROVIDER}/${env.PI_MODEL}`
            : env.PI_MODEL
          : undefined;

      const allowMultiple = params.allow_multiple === true;
      const amendsIdRaw = params.amends_id?.trim() || params.supersedes_id?.trim();

      // Hard Safety Boundary: irreversible soundings NEVER carry an auto-executable default
      const effectiveDefaultOption =
        !allowMultiple && params.reversible && params.reversible_default_id !== undefined
          ? params.options.find((o) => o.id === params.reversible_default_id)
          : undefined;
      const effectiveDefaultIds =
        allowMultiple && params.reversible && params.reversible_default_ids !== undefined
          ? params.reversible_default_ids.filter((id) => optionIds.has(id))
          : undefined;

      let record: SoundingRecord;
      try {
        record = store.create({
          ...(sessionId !== undefined ? { sessionId } : {}),
          branchAnchorId,
          source: "tool",
          requester: "take_sounding",
          originatorKind: "worker",
          ...(authoredBy !== undefined ? { authoredBy } : {}),
          ...(authoredModel !== undefined ? { authoredModel } : {}),
          ...(visibility !== undefined ? { visibility } : {}),
          ...(params.petname !== undefined && params.petname.trim().length > 0
            ? { petname: params.petname.trim() }
            : {}),
          ...(amendsIdRaw !== undefined && amendsIdRaw.length > 0
            ? { amendsId: amendsIdRaw }
            : {}),
          ...(params.completed_ids !== undefined ? { completedIds: params.completed_ids } : {}),
          question: params.question,
          ...(params.context !== undefined ? { context: params.context } : {}),
          options: params.options,
          ...(params.recommended_id !== undefined
            ? { recommendedId: params.recommended_id }
            : {}),
          ...(params.recommended_ids !== undefined
            ? { recommendedIds: params.recommended_ids }
            : {}),
          ...(params.rationale !== undefined && params.rationale.trim().length > 0
            ? { rationale: params.rationale.trim() }
            : {}),
          ...(params.confidence !== undefined && params.confidence.trim().length > 0
            ? { confidence: params.confidence.trim() }
            : {}),
          ...(params.if_wrong !== undefined && params.if_wrong.trim().length > 0
            ? { ifWrong: params.if_wrong.trim() }
            : {}),
          reversible: params.reversible,
          ...(effectiveDefaultOption !== undefined
            ? { reversibleDefaultId: effectiveDefaultOption.id }
            : {}),
          ...(effectiveDefaultIds !== undefined
            ? { reversibleDefaultIds: effectiveDefaultIds }
            : {}),
          ...(params.reversal_plan !== undefined
            ? { reversalPlan: params.reversal_plan }
            : {}),
          timeoutMs,
          ...(allowMultiple ? { allowMultiple: true } : {}),
          ...(params.min_selections !== undefined
            ? { minSelections: Math.trunc(params.min_selections) }
            : {}),
          ...(params.max_selections !== undefined
            ? { maxSelections: Math.trunc(params.max_selections) }
            : {}),
          ...(params.randomize_options !== undefined
            ? { randomizeOptions: params.randomize_options }
            : effectivePrefs.randomizeOptions
              ? { randomizeOptions: true }
              : {}),
          ...(params.allow_other !== undefined
            ? { allowOther: params.allow_other }
            : effectivePrefs.allowOther === false
              ? { allowOther: false }
              : {}),
          ...(params.enable_note !== undefined
            ? { enableNote: params.enable_note }
            : effectivePrefs.enableNote === false
              ? { enableNote: false }
              : {}),
          ...(params.enable_defer !== undefined
            ? { enableDefer: params.enable_defer }
            : effectivePrefs.enableDefer === false
              ? { enableDefer: false }
              : {}),
        });
      } catch (err) {
        return validationErrorResult(
          params.question,
          err instanceof Error ? err.message : String(err),
          params.reversible,
        );
      }

      const parentRecord = record.supersedesId ? store.get(record.supersedesId) : undefined;

      emitAskedEvent(pi, record, now());
      refreshSoundingsStatusPill(ctx, store);
      emitBearingsContribution(pi, ctx, store, now());

      // Query pi-bearings synchronously (if loaded) right before evaluating presence
      presence.query(pi, sessionId);
      const assessment = presence.assess({
        hasUI: ctx.hasUI,
        ...(params.background !== undefined ? { background: params.background } : {}),
        ...(sessionId !== undefined ? { sessionId } : {}),
        nowMs: now(),
      });

      const canAutoDefault =
        record.reversible &&
        (allowMultiple
          ? record.reversibleDefaultIds !== undefined
          : effectiveDefaultOption !== undefined);

      // Fast-path when reversible default is declared and human is away/detached/background/no-UI (or timeoutMs === 0)
      if (canAutoDefault && (assessment.away || timeoutMs === 0)) {
        const fastPathReason = assessment.away ? assessment.reason : "timeout_ms=0";
        if (allowMultiple && record.reversibleDefaultIds) {
          const defaulted = store.markDefaultedMulti(record.id, record.reversibleDefaultIds);
          emitDefaultedEvent(pi, defaulted, fastPathReason, now());
          refreshSoundingsStatusPill(ctx, store);
          emitBearingsContribution(pi, ctx, store, now());
          notifyNisiMultiAdopted(ctx, defaulted, fastPathReason);
          return {
            content: [{ type: "text", text: buildNisiMultiText(defaulted, fastPathReason) }],
            details: {
              soundingId: defaulted.id,
              question: defaulted.question,
              status: "nisi",
              resolvedBy: "reversible_default",
              reversible: true,
              allowMultiple: true,
              chosenOptionIds: defaulted.chosenOptionIds ?? [],
              chosenOptionLabels: defaulted.chosenOptionLabels ?? [],
              uncheckedOptionIds: defaulted.uncheckedOptionIds ?? [],
              ...(defaulted.petname !== undefined ? { petname: defaulted.petname } : {}),
              ...(defaulted.supersedesId !== undefined
                ? { supersedesId: defaulted.supersedesId }
                : {}),
              ...(defaulted.revision !== undefined ? { revision: defaulted.revision } : {}),
              ...(defaulted.reversalPlan !== undefined
                ? { reversalPlan: defaulted.reversalPlan }
                : {}),
              ...(fastPathReason !== undefined ? { fastPathReason } : {}),
            } satisfies TakeSoundingToolDetails,
          };
        }
        if (effectiveDefaultOption) {
          const defaulted = store.markDefaulted(
            record.id,
            effectiveDefaultOption.id,
            effectiveDefaultOption.label,
          );
          emitDefaultedEvent(pi, defaulted, fastPathReason, now());
          refreshSoundingsStatusPill(ctx, store);
          emitBearingsContribution(pi, ctx, store, now());
          notifyNisiAdopted(ctx, defaulted, effectiveDefaultOption, fastPathReason);

          return {
            content: [
              {
                type: "text",
                text: buildNisiText(
                  effectiveDefaultOption,
                  defaulted.id,
                  defaulted.reversalPlan,
                  fastPathReason,
                ),
              },
            ],
            details: {
              soundingId: defaulted.id,
              question: defaulted.question,
              status: "nisi",
              resolvedBy: "reversible_default",
              reversible: true,
              chosenOptionId: effectiveDefaultOption.id,
              chosenOptionLabel: effectiveDefaultOption.label,
              ...(defaulted.petname !== undefined ? { petname: defaulted.petname } : {}),
              ...(defaulted.supersedesId !== undefined
                ? { supersedesId: defaulted.supersedesId }
                : {}),
              ...(defaulted.revision !== undefined ? { revision: defaulted.revision } : {}),
              ...(defaulted.reversalPlan !== undefined
                ? { reversalPlan: defaulted.reversalPlan }
                : {}),
              ...(fastPathReason !== undefined ? { fastPathReason } : {}),
            } satisfies TakeSoundingToolDetails,
          };
        }
      }

      // If background, non-interactive, or away/detached without auto-default (especially reversible === false):
      // never hang an empty pane — queue safely as pending in /soundings.
      if (params.background === true || !ctx.hasUI || assessment.away) {
        refreshSoundingsStatusPill(ctx, store);
        return {
          content: [{ type: "text", text: buildQueuedPendingText(record) }],
          details: {
            soundingId: record.id,
            question: record.question,
            status: "pending",
            resolvedBy: "queued_pending",
            reversible: record.reversible,
            ...(record.allowMultiple ? { allowMultiple: true } : {}),
            ...(record.petname !== undefined ? { petname: record.petname } : {}),
            ...(record.supersedesId !== undefined
              ? { supersedesId: record.supersedesId }
              : {}),
            ...(record.revision !== undefined ? { revision: record.revision } : {}),
            ...(record.reversalPlan !== undefined
              ? { reversalPlan: record.reversalPlan }
              : {}),
          } satisfies TakeSoundingToolDetails,
        };
      }

      // Interactive prompt (live countdown if canAutoDefault; indefinite wait if irreversible)
      const outcome = await runTuiCountdownPrompt({
        ctx,
        record,
        ...(parentRecord !== undefined ? { parentRecord } : {}),
        defaultOption: effectiveDefaultOption,
        timeoutMs,
        idleResumeMs: effectivePrefs.idleResumeMs,
        preferences: effectivePrefs,
        now,
        canAutoDefault,
        signal,
        ...(deps.registerActivePrompt ? { registerActivePrompt: deps.registerActivePrompt } : {}),
      });

      if (outcome.kind === "resolved_externally") {
        const ext = outcome.record;
        refreshSoundingsStatusPill(ctx, store);
        emitBearingsContribution(pi, ctx, store, now());
        if (ext.status === "cancelled") {
          return {
            content: [
              {
                type: "text",
                text: `Sounding cancelled in another session (soundingId: ${ext.id}) [status: cancelled, resolvedBy: cancelled].`,
              },
            ],
            details: {
              soundingId: ext.id,
              question: ext.question,
              status: "cancelled",
              resolvedBy: "cancelled",
              reversible: ext.reversible,
            } satisfies TakeSoundingToolDetails,
          };
        }
        if (ext.allowMultiple) {
          return {
            content: [{ type: "text", text: buildHumanMultiText(ext) }],
            details: {
              soundingId: ext.id,
              question: ext.question,
              status: ext.status,
              resolvedBy: "human",
              reversible: ext.reversible,
              allowMultiple: true,
              chosenOptionIds: ext.chosenOptionIds ?? [],
              chosenOptionLabels: ext.chosenOptionLabels ?? [],
              uncheckedOptionIds: ext.uncheckedOptionIds ?? [],
              ...(ext.petname !== undefined ? { petname: ext.petname } : {}),
              ...(ext.isCustomAnswer ? { isCustomAnswer: true } : {}),
              ...(ext.note !== undefined ? { note: ext.note } : {}),
            } satisfies TakeSoundingToolDetails,
          };
        }
        const resolvedOption: SoundingOption = {
          id: ext.chosenOptionId ?? "",
          label: ext.chosenOptionLabel ?? ext.chosenOptionId ?? "",
        };
        return {
          content: [
            {
              type: "text",
              text: buildHumanText(
                resolvedOption,
                ext.note,
                ext.id,
                ext.isCustomAnswer,
              ),
            },
          ],
          details: {
            soundingId: ext.id,
            question: ext.question,
            status: ext.status,
            resolvedBy: "human",
            reversible: ext.reversible,
            chosenOptionId: resolvedOption.id,
            chosenOptionLabel: resolvedOption.label,
            ...(ext.petname !== undefined ? { petname: ext.petname } : {}),
            ...(ext.isCustomAnswer ? { isCustomAnswer: true } : {}),
            ...(ext.note !== undefined ? { note: ext.note } : {}),
          } satisfies TakeSoundingToolDetails,
        };
      }

      if (outcome.kind === "picked_multi") {
        presence.recordLocalHumanActivity(now());
        const answered = store.answer(record.id, {
          optionIds: outcome.optionIds,
          ...(outcome.customAnswerLabel !== undefined
            ? { customAnswerLabel: outcome.customAnswerLabel, isCustomAnswer: true }
            : {}),
          ...(outcome.allowEmptyOverride ? { allowEmptyOverride: true } : {}),
          ...(outcome.note !== undefined ? { note: outcome.note } : {}),
          answeredAt: now(),
        });
        emitAnsweredEvent(
          pi,
          answered.record,
          answered.resolution,
          answered.previousOptionId,
          now(),
          {
            ...(answered.previousOptionIds !== undefined
              ? { previousOptionIds: answered.previousOptionIds }
              : {}),
            ...(answered.record.amendmentDiff !== undefined
              ? { amendmentDiff: answered.record.amendmentDiff }
              : {}),
          },
        );
        refreshSoundingsStatusPill(ctx, store);
        emitBearingsContribution(pi, ctx, store, now());

        return {
          content: [{ type: "text", text: buildHumanMultiText(answered.record) }],
          details: {
            soundingId: answered.record.id,
            question: answered.record.question,
            status: answered.record.status,
            resolvedBy: "human",
            reversible: answered.record.reversible,
            allowMultiple: true,
            chosenOptionIds: answered.record.chosenOptionIds ?? [],
            chosenOptionLabels: answered.record.chosenOptionLabels ?? [],
            uncheckedOptionIds: answered.record.uncheckedOptionIds ?? [],
            ...(answered.record.petname !== undefined
              ? { petname: answered.record.petname }
              : {}),
            ...(answered.record.supersedesId !== undefined
              ? { supersedesId: answered.record.supersedesId }
              : {}),
            ...(answered.record.revision !== undefined
              ? { revision: answered.record.revision }
              : {}),
            ...(answered.record.isCustomAnswer ? { isCustomAnswer: true } : {}),
            ...(answered.record.note !== undefined ? { note: answered.record.note } : {}),
          } satisfies TakeSoundingToolDetails,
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
        refreshSoundingsStatusPill(ctx, store);
        emitBearingsContribution(pi, ctx, store, now());

        return {
          content: [
            {
              type: "text",
              text: buildHumanText(
                outcome.option,
                outcome.note,
                answered.record.id,
                outcome.isCustomAnswer,
              ),
            },
          ],
          details: {
            soundingId: answered.record.id,
            question: answered.record.question,
            status: "absolute",
            resolvedBy: "human",
            reversible: answered.record.reversible,
            chosenOptionId: outcome.option.id,
            chosenOptionLabel: outcome.option.label,
            ...(answered.record.petname !== undefined
              ? { petname: answered.record.petname }
              : {}),
            ...(answered.record.supersedesId !== undefined
              ? { supersedesId: answered.record.supersedesId }
              : {}),
            ...(answered.record.revision !== undefined
              ? { revision: answered.record.revision }
              : {}),
            ...(outcome.isCustomAnswer ? { isCustomAnswer: true } : {}),
            ...(outcome.note !== undefined ? { note: outcome.note } : {}),
          } satisfies TakeSoundingToolDetails,
        };
      }

      if (outcome.kind === "deferred") {
        presence.recordLocalHumanActivity(now());
        const updatedRecord = outcome.note
          ? store.attachNote(record.id, outcome.note)
          : record;
        refreshSoundingsStatusPill(ctx, store);

        return {
          content: [{ type: "text", text: buildQueuedPendingText(updatedRecord, true) }],
          details: {
            soundingId: updatedRecord.id,
            question: updatedRecord.question,
            status: "pending",
            resolvedBy: "queued_pending",
            reversible: updatedRecord.reversible,
            ...(updatedRecord.allowMultiple ? { allowMultiple: true } : {}),
            ...(updatedRecord.note !== undefined ? { note: updatedRecord.note } : {}),
            ...(updatedRecord.reversalPlan !== undefined
              ? { reversalPlan: updatedRecord.reversalPlan }
              : {}),
          } satisfies TakeSoundingToolDetails,
        };
      }

      if (outcome.kind === "timeout") {
        // Hard Safety Boundary re-verified: NEVER auto-default when reversible === false
        if (canAutoDefault) {
          if (allowMultiple && record.reversibleDefaultIds) {
            const defaulted = store.markDefaultedMulti(record.id, record.reversibleDefaultIds);
            emitDefaultedEvent(pi, defaulted, "countdown expired", now());
            refreshSoundingsStatusPill(ctx, store);
            emitBearingsContribution(pi, ctx, store, now());
            notifyNisiMultiAdopted(ctx, defaulted, "countdown expired");

            return {
              content: [
                { type: "text", text: buildNisiMultiText(defaulted, "countdown expired") },
              ],
              details: {
                soundingId: defaulted.id,
                question: defaulted.question,
                status: "nisi",
                resolvedBy: "reversible_default",
                reversible: true,
                allowMultiple: true,
                chosenOptionIds: defaulted.chosenOptionIds ?? [],
                chosenOptionLabels: defaulted.chosenOptionLabels ?? [],
                uncheckedOptionIds: defaulted.uncheckedOptionIds ?? [],
                ...(defaulted.reversalPlan !== undefined
                  ? { reversalPlan: defaulted.reversalPlan }
                  : {}),
                fastPathReason: "countdown expired",
              } satisfies TakeSoundingToolDetails,
            };
          }
          if (effectiveDefaultOption) {
            const defaulted = store.markDefaulted(
              record.id,
              effectiveDefaultOption.id,
              effectiveDefaultOption.label,
            );
            emitDefaultedEvent(pi, defaulted, "countdown expired", now());
            refreshSoundingsStatusPill(ctx, store);
            emitBearingsContribution(pi, ctx, store, now());
            notifyNisiAdopted(ctx, defaulted, effectiveDefaultOption, "countdown expired");

            return {
              content: [
                {
                  type: "text",
                  text: buildNisiText(
                    effectiveDefaultOption,
                    defaulted.id,
                    defaulted.reversalPlan,
                    "countdown expired",
                  ),
                },
              ],
              details: {
                soundingId: defaulted.id,
                question: defaulted.question,
                status: "nisi",
                resolvedBy: "reversible_default",
                reversible: true,
                chosenOptionId: effectiveDefaultOption.id,
                chosenOptionLabel: effectiveDefaultOption.label,
                ...(defaulted.reversalPlan !== undefined
                  ? { reversalPlan: defaulted.reversalPlan }
                  : {}),
                fastPathReason: "countdown expired",
              } satisfies TakeSoundingToolDetails,
            };
          }
        }
      }

      // Cancelled (or aborted)
      if (!signal?.aborted) {
        presence.recordLocalHumanActivity(now());
      }
      const cancelled = store.cancel(record.id);
      emitAnsweredEvent(pi, cancelled, "cancelled", undefined, now());
      refreshSoundingsStatusPill(ctx, store);
      emitBearingsContribution(pi, ctx, store, now());

      return {
        content: [
          {
            type: "text",
            text: `Sounding cancelled by human (soundingId: ${cancelled.id}) [status: cancelled, resolvedBy: cancelled].`,
          },
        ],
        details: {
          soundingId: cancelled.id,
          question: cancelled.question,
          status: "cancelled",
          resolvedBy: "cancelled",
          reversible: cancelled.reversible,
        } satisfies TakeSoundingToolDetails,
      };
    },

    renderCall(args, theme, _context) {
      const q = typeof args.question === "string" ? args.question : "";
      const rev = args.reversible === true ? "reversible" : "irreversible";
      const text =
        theme.fg("toolTitle", theme.bold("take_sounding ")) +
        theme.fg("muted", `${q} `) +
        theme.fg("dim", `[${rev}]`);
      return new Text(text, 0, 0);
    },

    renderResult(result, _options, theme, _context) {
      const details = result.details as TakeSoundingToolDetails | undefined;
      if (!details || !details.soundingId) {
        const first = result.content[0];
        return new Text(first?.type === "text" ? first.text : "", 0, 0);
      }
      if (details.status === "nisi") {
        const label = details.allowMultiple
          ? (details.chosenOptionLabels ?? details.chosenOptionIds ?? []).join(", ") || "(none)"
          : (details.chosenOptionLabel ?? details.chosenOptionId ?? "");
        return new Text(
          theme.fg("warning", "~ nisi ") +
            theme.fg("text", label) +
            theme.fg("dim", ` (${details.soundingId} · /soundings to review)`),
          0,
          0,
        );
      }
      if (details.status === "pending") {
        return new Text(
          theme.fg("muted", "○ pending ") + theme.fg("dim", `(${details.soundingId})`),
          0,
          0,
        );
      }
      if (details.status === "cancelled") {
        return new Text(theme.fg("dim", `cancelled (${details.soundingId})`), 0, 0);
      }
      const noteSuffix = details.note ? theme.fg("dim", ` · note: ${details.note}`) : "";
      const chosenDisplay = details.allowMultiple
        ? (details.chosenOptionLabels ?? details.chosenOptionIds ?? []).join(", ") || "(none)"
        : (details.chosenOptionLabel ?? details.chosenOptionId ?? "");
      return new Text(
        theme.fg("success", "✓ ") +
          theme.fg("accent", chosenDisplay) +
          noteSuffix +
          theme.fg("dim", " · /soundings to amend"),
        0,
        0,
      );
    },
  });
}

function summarizeRecordForTool(record: SoundingRecord): Record<string, unknown> {
  const origin = resolveOriginator(record);
  return {
    soundingId: record.id,
    ...(record.petname !== undefined ? { petname: record.petname } : {}),
    ...(record.revision !== undefined ? { revision: record.revision } : {}),
    ...(record.supersedesId !== undefined ? { supersedesId: record.supersedesId } : {}),
    ...(record.supersededById !== undefined ? { supersededById: record.supersededById } : {}),
    ...(record.pendingAmendmentId !== undefined
      ? { pendingAmendmentId: record.pendingAmendmentId }
      : {}),
    question: record.question,
    ...(record.context !== undefined ? { context: record.context } : {}),
    status: record.status,
    ...(record.resolvedBy !== undefined ? { resolvedBy: record.resolvedBy } : {}),
    originatorKind: origin.kind,
    originatorLabel: origin.label,
    ...(record.authoredBy !== undefined ? { authoredBy: record.authoredBy } : {}),
    ...(record.authoredModel !== undefined ? { authoredModel: record.authoredModel } : {}),
    visibility: record.visibility ?? "workspace",
    reversible: record.reversible,
    ...(record.reversibleDefaultId !== undefined
      ? { reversibleDefaultId: record.reversibleDefaultId }
      : {}),
    ...(record.reversibleDefaultIds !== undefined
      ? { reversibleDefaultIds: record.reversibleDefaultIds }
      : {}),
    ...(record.reversalPlan !== undefined ? { reversalPlan: record.reversalPlan } : {}),
    ...(record.allowMultiple !== undefined ? { allowMultiple: record.allowMultiple } : {}),
    options: record.options.map((o) => ({ id: o.id, label: o.label })),
    ...(record.chosenOptionId !== undefined ? { chosenOptionId: record.chosenOptionId } : {}),
    ...(record.chosenOptionLabel !== undefined
      ? { chosenOptionLabel: record.chosenOptionLabel }
      : {}),
    ...(record.chosenOptionIds !== undefined ? { chosenOptionIds: record.chosenOptionIds } : {}),
    ...(record.chosenOptionLabels !== undefined
      ? { chosenOptionLabels: record.chosenOptionLabels }
      : {}),
    ...(record.uncheckedOptionIds !== undefined
      ? { uncheckedOptionIds: record.uncheckedOptionIds }
      : {}),
    ...(record.isCustomAnswer ? { isCustomAnswer: true } : {}),
    ...(record.note !== undefined ? { note: record.note } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(record.answeredAt !== undefined ? { answeredAt: record.answeredAt } : {}),
  };
}

export function registerSoundingReadTools(
  deps: Pick<RegisterToolDeps, "pi" | "getStore" | "now">,
): void {
  const { pi, getStore, now } = deps;

  pi.registerTool({
    name: "list_soundings",
    label: "List Soundings",
    description:
      "Read workspace Sounding Book counts and records (pending, nisi, and resolved) across collaborating seats in the current workspace. Read-only; use instead of inspecting soundings JSON files directly.",
    promptSnippet:
      "list_soundings — inspect workspace Sounding Book counts and records (pending, nisi, resolved) without reading disk files",
    promptGuidelines: [
      "Use list_soundings or get_sounding to inspect workspace soundings across seats; never read $PI_CODING_AGENT_DIR/soundings/ via bash or read.",
    ],
    exposure: "direct",
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    parameters: ListSoundingsParamsSchema,

    async execute(_toolCallId, params: ListSoundingsInput, _signal, _onUpdate, ctx) {
      const store = getStore(ctx.cwd);
      const sessionId = ctx.sessionManager?.getSessionId?.();
      const branchIds = getBranchEntryIds(ctx);

      refreshSoundingsStatusPill(ctx, store);
      emitBearingsContribution(pi, ctx, store, now());

      const allVisible = store.listForBranch(sessionId, branchIds);
      const counts = computeCounts(allVisible);

      let filtered = allVisible;
      if (params.actionable_only === true) {
        filtered = filtered.filter((r) => r.status === "pending" || r.status === "nisi");
      }
      if (typeof params.status === "string" && params.status.trim().length > 0) {
        const want = params.status.trim();
        filtered = filtered.filter((r) => r.status === want);
      }
      if (typeof params.authored_by === "string" && params.authored_by.trim().length > 0) {
        const wantAuthor = params.authored_by.trim().toLowerCase();
        filtered = filtered.filter(
          (r) => r.authoredBy?.toLowerCase() === wantAuthor,
        );
      }

      const limit =
        typeof params.limit === "number" && Number.isFinite(params.limit) && params.limit > 0
          ? Math.min(100, Math.trunc(params.limit))
          : 20;

      const sorted = [...filtered]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, limit)
        .map(summarizeRecordForTool);

      const structured = { counts, records: sorted };
      return {
        content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
        structuredContent: structured as never,
        details: structured,
      };
    },
  });

  pi.registerTool({
    name: "get_sounding",
    label: "Get Sounding",
    description:
      "Fetch a single workspace sounding record by sounding_id (status, options, chosen answer, author, and timestamps). Read-only.",
    promptSnippet:
      "get_sounding — fetch one workspace sounding record by sounding_id (read-only)",
    exposure: "direct",
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    parameters: GetSoundingParamsSchema,

    async execute(_toolCallId, params: GetSoundingInput, _signal, _onUpdate, ctx) {
      const store = getStore(ctx.cwd);
      const sessionId = ctx.sessionManager?.getSessionId?.();
      const branchIds = getBranchEntryIds(ctx);
      const id = params.sounding_id.trim();
      const rec = id ? store.resolve(id) : undefined;

      if (!rec || !isRecordVisibleOnBranch(rec, sessionId, branchIds)) {
        return {
          content: [{ type: "text", text: `Sounding "${id}" not found in active workspace/branch.` }],
          details: { found: false, soundingId: id },
          isError: true,
        };
      }

      const summary = summarizeRecordForTool(rec);
      return {
        content: [{ type: "text", text: JSON.stringify(summary, null, 2) }],
        structuredContent: summary as never,
        details: summary,
      };
    },
  });
}
