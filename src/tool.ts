import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  Editor,
  type EditorTheme,
  Key,
  matchesKey,
  Text,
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
  isRecordVisibleOnBranch,
  refreshSoundingsStatusPill,
  resolveOriginator,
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

async function runTuiCountdownPrompt(params: {
  ctx: ExtensionContext;
  record: SoundingRecord;
  defaultOption: SoundingOption | undefined;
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
    defaultOption,
    timeoutMs,
    idleResumeMs,
    preferences,
    now,
    canAutoDefault,
    signal,
    registerActivePrompt,
  } = params;

  if (signal?.aborted) {
    return { kind: "cancelled" };
  }

  const allowOther = record.allowOther ?? preferences.allowOther;
  const enableNote = record.enableNote ?? preferences.enableNote;
  const enableDefer = record.enableDefer ?? preferences.enableDefer;

  // Fallback to ctx.ui.select when not in TUI or custom UI isn't implemented
  if (ctx.mode !== "tui" || typeof ctx.ui.custom !== "function") {
    const labels = record.options.map((o, idx) => {
      const tags: string[] = [];
      if (o.id === record.recommendedId) tags.push("recommended");
      if (canAutoDefault && o.id === defaultOption?.id) tags.push("nisi default");
      const suffix = tags.length > 0 ? ` [${tags.join(", ")}]` : "";
      return `${idx + 1}. ${o.label}${suffix}`;
    });
    const otherLabel = "0. Other — write custom response";
    if (allowOther) {
      labels.push(otherLabel);
    }

    const title = canAutoDefault && defaultOption
      ? `${record.question} (auto-default "${defaultOption.label}" on timeout)`
      : record.question;

    const selectOpts: { timeout?: number; signal?: AbortSignal } = {};
    if (canAutoDefault) selectOpts.timeout = timeoutMs;
    if (signal) selectOpts.signal = signal;

    const chosen = await ctx.ui.select(title, labels, selectOpts);
    if (!chosen) {
      if (signal?.aborted) return { kind: "cancelled" };
      return canAutoDefault ? { kind: "timeout" } : { kind: "cancelled" };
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
    const matched = idx >= 0 ? record.options[idx] : record.options[0];
    return matched ? { kind: "picked", option: matched } : { kind: "cancelled" };
  }

  type RenderChoice =
    | { kind: "option"; option: SoundingOption; numberKey: number }
    | { kind: "other"; numberKey: 0 };

  const choices: RenderChoice[] = record.options.map((option, i) => ({
    kind: "option",
    option,
    numberKey: i + 1,
  }));
  if (allowOther) {
    choices.push({ kind: "other", numberKey: 0 });
  }

  return ctx.ui.custom<PromptOutcome>(
    (tui, theme, _kb, done) => {
      const recIdx = record.recommendedId
        ? record.options.findIndex((o) => o.id === record.recommendedId)
        : -1;
      const defIdx = canAutoDefault && defaultOption
        ? record.options.findIndex((o) => o.id === defaultOption.id)
        : -1;
      const initialIndex = recIdx >= 0 ? recIdx : defIdx >= 0 ? defIdx : 0;
      let optionIndex = initialIndex;
      let editorMode: "none" | "note" | "other" = "none";
      let showDetails = false;
      let noteText = "";
      let remainingMs = timeoutMs;
      let deadlineAt = Date.now() + timeoutMs;
      let gesturePaused = false;
      let lastGestureAt: number | null = null;
      let pausedRemainingMs = timeoutMs;
      let lastDisplayLabel = formatCalmCountdown(remainingMs, timeoutMs);
      let settled = false;
      let cachedLines: string[] | undefined;
      let timerId: ReturnType<typeof setInterval> | undefined;

      const hasDetails = Boolean(
        record.context ||
          record.confidence ||
          record.ifWrong ||
          (canAutoDefault && defaultOption && record.reversalPlan) ||
          record.options.some((o) => Boolean(o.preview)),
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
        if (!canAutoDefault) return;
        if (!gesturePaused) {
          const currentLeft = Math.max(0, deadlineAt - nowTs);
          const minGrace = Math.min(timeoutMs, 15_000);
          pausedRemainingMs = Math.max(currentLeft, minGrace);
          remainingMs = pausedRemainingMs;
          gesturePaused = true;
        }
      };

      if (canAutoDefault) {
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
            finish({
              kind: "picked",
              option: { id: SOUNDINGS_CUSTOM_OPTION_ID, label: trimmed },
              isCustomAnswer: true,
              ...(noteText.length > 0 ? { note: noteText } : {}),
            });
            return;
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
        editor.setText("");
        refresh();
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

        if (matchesKey(data, Key.up)) {
          optionIndex = Math.max(0, optionIndex - 1);
          pauseOnGesture();
          refresh();
          return;
        }
        if (matchesKey(data, Key.down)) {
          optionIndex = Math.min(choices.length - 1, optionIndex + 1);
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
        if (cachedLines) return cachedLines;
        const lines: string[] = [];
        const renderWidth = Math.max(1, width);

        const addWrapped = (text: string): void => {
          lines.push(...wrapTextWithAnsi(text, renderWidth));
        };

        const addWrappedWithPrefix = (prefix: string, text: string): void => {
          const prefixWidth = visibleWidth(prefix);
          if (prefixWidth >= renderWidth) {
            addWrapped(prefix + text);
            return;
          }
          const wrapped = wrapTextWithAnsi(text, renderWidth - prefixWidth);
          const cont = " ".repeat(prefixWidth);
          for (let i = 0; i < wrapped.length; i++) {
            lines.push(`${i === 0 ? prefix : cont}${wrapped[i]}`);
          }
        };

        lines.push(theme.fg("accent", "─".repeat(renderWidth)));

        const defNum = defaultOption
          ? record.options.findIndex((o) => o.id === defaultOption.id) + 1
          : 0;
        const recIdxInOptions = record.recommendedId
          ? record.options.findIndex((o) => o.id === record.recommendedId)
          : -1;
        const recOption = recIdxInOptions >= 0 ? record.options[recIdxInOptions] : undefined;
        const sameAsDefault =
          Boolean(canAutoDefault && defaultOption && recOption && defaultOption.id === recOption.id);

        const pausedSuffix =
          idleResumeMs !== null && idleResumeMs > 0
            ? `paused while reviewing (resumes after ${Math.round(idleResumeMs / 60_000)}m idle)`
            : "paused while reviewing";
        const timingClause = gesturePaused
          ? pausedSuffix
          : `nisi default in ${formatCalmCountdown(remainingMs, timeoutMs)}`;
        const metaTokens: string[] = [];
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
        const headerBadge = canAutoDefault && defaultOption
          ? sameAsDefault
            ? `Sounding${metaSuffix} · ${timingClause} -> ${defNum}. ${defaultOption.label} (recommended)`
            : `Sounding${metaSuffix} · ${timingClause} -> ${defNum}. ${defaultOption.label}`
          : record.reversible
            ? `Sounding${metaSuffix} · explicit choice required (no auto-default)`
            : `Sounding${metaSuffix} · irreversible (explicit choice required)`;
        addWrappedWithPrefix(" ", theme.fg("dim", headerBadge));
        lines.push("");

        addWrappedWithPrefix(" ", theme.fg("text", theme.bold(record.question)));

        if (sameAsDefault) {
          if (record.rationale) {
            addWrappedWithPrefix(
              " ",
              theme.fg("muted", `Why: ${truncateWords(record.rationale, 18, 110)}`),
            );
          }
        } else if (recOption || record.rationale) {
          const recLead = recOption
            ? `Recommend ${recIdxInOptions + 1}. ${recOption.label}`
            : "Recommendation";
          const ratSuffix = record.rationale
            ? ` — ${truncateWords(record.rationale, 18, 110)}`
            : "";
          addWrappedWithPrefix(" ", theme.fg("accent", recLead) + theme.fg("muted", ratSuffix));
        }

        if (showDetails) {
          if (record.confidence) {
            addWrappedWithPrefix(
              " ",
              theme.fg("dim", `Confidence: ${truncateWords(record.confidence, 18, 110)}`),
            );
          }
          if (record.ifWrong) {
            addWrappedWithPrefix(
              " ",
              theme.fg("dim", `If wrong: ${truncateWords(record.ifWrong, 18, 110)}`),
            );
          }
          if (record.context) {
            addWrappedWithPrefix(" ", theme.fg("muted", `Context: ${record.context}`));
          }
        }
        lines.push("");

        for (let i = 0; i < choices.length; i++) {
          const choice = choices[i]!;
          const selected = i === optionIndex;
          const prefix = selected ? theme.fg("accent", "> ") : "  ";
          if (choice.kind === "other") {
            const labelColor = selected || editorMode === "other" ? "accent" : "text";
            addWrappedWithPrefix(
              prefix,
              theme.fg(labelColor, "0. Other — write custom response"),
            );
            continue;
          }
          const opt = choice.option;
          const tags: string[] = [];
          if (opt.id === record.recommendedId) tags.push("recommended");
          if (canAutoDefault && opt.id === defaultOption?.id) tags.push("nisi default");
          const tagSuffix = tags.length > 0 ? theme.fg("dim", ` [${tags.join(", ")}]`) : "";
          const labelColor = selected ? "accent" : "text";
          addWrappedWithPrefix(
            prefix,
            theme.fg(labelColor, `${choice.numberKey}. ${opt.label}`) + tagSuffix,
          );
          if (opt.description) {
            addWrappedWithPrefix("     ", theme.fg("muted", opt.description));
          }
          if (showDetails && opt.preview) {
            addWrappedWithPrefix("     ", theme.fg("dim", `Preview: ${opt.preview}`));
          }
        }

        if (noteText.length > 0 && editorMode !== "note") {
          lines.push("");
          addWrappedWithPrefix(" ", theme.fg("muted", `Note: ${noteText}`));
        }

        if (editorMode === "note") {
          lines.push("");
          addWrappedWithPrefix(" ", theme.fg("muted", "Attach note (Enter saves, Esc closes):"));
          for (const line of editor.render(Math.max(1, renderWidth - 2))) {
            lines.push(` ${line}`);
          }
        } else if (editorMode === "other") {
          lines.push("");
          addWrappedWithPrefix(" ", theme.fg("muted", "Your custom response (Enter submits, Esc back):"));
          for (const line of editor.render(Math.max(1, renderWidth - 2))) {
            lines.push(` ${line}`);
          }
        }

        if (showDetails && canAutoDefault && defaultOption && record.reversalPlan) {
          lines.push("");
          addWrappedWithPrefix(
            " ",
            theme.fg("dim", `Reversal plan if defaulted: ${record.reversalPlan}`),
          );
        }

        lines.push("");
        const helpParts: string[] = ["↑↓ or 1-9 select"];
        if (allowOther) helpParts.push("0/o other");
        if (enableNote) helpParts.push("n note");
        if (hasDetails) helpParts.push(showDetails ? "? less" : "? details");
        if (enableDefer) helpParts.push("d defer");
        helpParts.push("Enter confirm", "Esc cancel");
        const help =
          editorMode === "note"
            ? "Enter save note · Esc back"
            : editorMode === "other"
              ? "Enter submit custom answer · Esc back"
              : helpParts.join(" · ");
        addWrappedWithPrefix(" ", theme.fg("dim", help));
        lines.push(theme.fg("accent", "─".repeat(renderWidth)));

        cachedLines = lines;
        return lines;
      }

      return {
        render,
        invalidate: () => {
          cachedLines = undefined;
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

      // Hard Safety Boundary: irreversible soundings NEVER carry an auto-executable default
      const effectiveDefaultOption =
        params.reversible && params.reversible_default_id !== undefined
          ? params.options.find((o) => o.id === params.reversible_default_id)
          : undefined;

      const record = store.create({
        ...(sessionId !== undefined ? { sessionId } : {}),
        branchAnchorId,
        source: "tool",
        requester: "take_sounding",
        originatorKind: "worker",
        ...(authoredBy !== undefined ? { authoredBy } : {}),
        ...(authoredModel !== undefined ? { authoredModel } : {}),
        ...(visibility !== undefined ? { visibility } : {}),
        question: params.question,
        ...(params.context !== undefined ? { context: params.context } : {}),
        options: params.options,
        ...(params.recommended_id !== undefined
          ? { recommendedId: params.recommended_id }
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
        ...(params.reversal_plan !== undefined
          ? { reversalPlan: params.reversal_plan }
          : {}),
        timeoutMs,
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

      const canAutoDefault = params.reversible && effectiveDefaultOption !== undefined;

      // Fast-path when reversible default is declared and human is away/detached/background/no-UI (or timeoutMs === 0)
      if (canAutoDefault && (assessment.away || timeoutMs === 0)) {
        const fastPathReason = assessment.away ? assessment.reason : "timeout_ms=0";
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
            ...(defaulted.reversalPlan !== undefined
              ? { reversalPlan: defaulted.reversalPlan }
              : {}),
            ...(fastPathReason !== undefined ? { fastPathReason } : {}),
          } satisfies TakeSoundingToolDetails,
        };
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
            ...(ext.isCustomAnswer ? { isCustomAnswer: true } : {}),
            ...(ext.note !== undefined ? { note: ext.note } : {}),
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
        return new Text(
          theme.fg("warning", "~ nisi ") +
            theme.fg("text", details.chosenOptionLabel ?? details.chosenOptionId ?? "") +
            theme.fg("dim", ` (${details.soundingId})`),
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
      return new Text(
        theme.fg("success", "✓ ") +
          theme.fg("accent", details.chosenOptionLabel ?? details.chosenOptionId ?? "") +
          noteSuffix,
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
