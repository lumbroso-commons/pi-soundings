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
import type { PresenceBridge } from "./presence-bridge.ts";
import {
  emitAnsweredEvent,
  emitAskedEvent,
  emitDefaultedEvent,
  getBranchEntryIds,
  refreshSoundingsStatusPill,
  type SoundingBookStore,
} from "./store.ts";
import {
  SOUNDINGS_DEFAULT_TIMEOUT_MS,
  TakeSoundingParamsSchema,
  type SoundingOption,
  type SoundingRecord,
  type TakeSoundingInput,
  type TakeSoundingToolDetails,
} from "./types.ts";

export interface RegisterToolDeps {
  pi: ExtensionAPI;
  getStore: (cwd: string) => SoundingBookStore;
  presence: PresenceBridge;
  now: () => number;
}

type PromptOutcome =
  | { kind: "picked"; option: SoundingOption; note?: string }
  | { kind: "deferred"; note?: string }
  | { kind: "timeout" }
  | { kind: "cancelled" };

export function formatCountdownMmSs(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function buildHumanText(
  option: SoundingOption,
  note: string | undefined,
  soundingId: string,
): string {
  const lines = [
    `Human selected "${option.label}" (id: ${option.id}) [status: absolute, resolvedBy: human, soundingId: ${soundingId}].`,
  ];
  if (note && note.trim().length > 0) {
    lines.push(`Human note: ${note.trim()}`);
  }
  return lines.join("\n");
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

function buildQueuedPendingText(record: SoundingRecord): string {
  const safetyNote = record.reversible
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
  canAutoDefault: boolean;
  signal: AbortSignal | undefined;
}): Promise<PromptOutcome> {
  const { ctx, record, defaultOption, timeoutMs, canAutoDefault, signal } = params;

  if (signal?.aborted) {
    return { kind: "cancelled" };
  }

  // Fallback to ctx.ui.select when not in TUI or custom UI isn't implemented
  if (ctx.mode !== "tui" || typeof ctx.ui.custom !== "function") {
    const labels = record.options.map((o, idx) => {
      const tags: string[] = [];
      if (o.id === record.recommendedId) tags.push("recommended");
      if (canAutoDefault && o.id === defaultOption?.id) tags.push("nisi default");
      const suffix = tags.length > 0 ? ` [${tags.join(", ")}]` : "";
      return `${idx + 1}. ${o.label}${suffix}`;
    });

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
    const idx = labels.indexOf(chosen);
    const matched = idx >= 0 ? record.options[idx] : record.options[0];
    return matched ? { kind: "picked", option: matched } : { kind: "cancelled" };
  }

  return ctx.ui.custom<PromptOutcome>(
    (tui, theme, _kb, done) => {
      const initialIndex = Math.max(
        0,
        record.options.findIndex(
          (o) =>
            o.id === record.recommendedId ||
            (canAutoDefault && o.id === defaultOption?.id),
        ),
      );
      let optionIndex = initialIndex;
      let noteMode = false;
      let noteText = "";
      let remainingMs = timeoutMs;
      let deadlineAt = Date.now() + timeoutMs;
      let pausedAt: number | null = null;
      let lastRenderedSec = Math.ceil(remainingMs / 1000);
      let settled = false;
      let cachedLines: string[] | undefined;
      let timerId: ReturnType<typeof setInterval> | undefined;

      const finish = (outcome: PromptOutcome): void => {
        if (settled) return;
        settled = true;
        cleanup();
        done(outcome);
      };

      const onAbort = (): void => {
        finish({ kind: "cancelled" });
      };

      const cleanup = (): void => {
        if (timerId !== undefined) {
          clearInterval(timerId);
          timerId = undefined;
        }
        signal?.removeEventListener("abort", onAbort);
      };

      signal?.addEventListener("abort", onAbort, { once: true });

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

      const extendCountdownOnActivity = (): void => {
        if (!canAutoDefault) return;
        const currentRemaining = Math.max(0, deadlineAt - Date.now());
        if (currentRemaining < 15_000) {
          remainingMs = 15_000;
          deadlineAt = Date.now() + 15_000;
          lastRenderedSec = Math.ceil(remainingMs / 1000);
        }
      };

      const resumeCountdownFromPause = (): void => {
        if (pausedAt !== null) {
          deadlineAt += Math.max(0, Date.now() - pausedAt);
          pausedAt = null;
        }
      };

      if (canAutoDefault) {
        const tickMs = Math.min(250, Math.max(10, Math.floor(timeoutMs / 2) || 10));
        // Keep the interval ref'd while mounted so pending timeout settlements are never
        // dropped in headless/RPC hosts before cleanup() clears it on exit.
        timerId = setInterval(() => {
          if (settled || noteMode) return;
          remainingMs = Math.max(0, deadlineAt - Date.now());
          if (remainingMs <= 0) {
            finish({ kind: "timeout" });
            return;
          }
          const currentSec = Math.ceil(remainingMs / 1000);
          if (currentSec !== lastRenderedSec) {
            lastRenderedSec = currentSec;
            refresh();
          }
        }, tickMs);
      }

      editor.onSubmit = (value) => {
        noteText = value.trim();
        noteMode = false;
        resumeCountdownFromPause();
        extendCountdownOnActivity();
        refresh();
      };

      function handleInput(data: string): void {
        if (settled) return;

        if (noteMode) {
          if (matchesKey(data, Key.escape)) {
            noteMode = false;
            resumeCountdownFromPause();
            extendCountdownOnActivity();
            refresh();
            return;
          }
          editor.handleInput(data);
          refresh();
          return;
        }

        if (matchesKey(data, Key.up)) {
          optionIndex = Math.max(0, optionIndex - 1);
          extendCountdownOnActivity();
          refresh();
          return;
        }
        if (matchesKey(data, Key.down)) {
          optionIndex = Math.min(record.options.length - 1, optionIndex + 1);
          extendCountdownOnActivity();
          refresh();
          return;
        }

        if (matchesKey(data, "n")) {
          noteMode = true;
          pausedAt = Date.now();
          editor.setText(noteText);
          refresh();
          return;
        }

        if (matchesKey(data, "d")) {
          finish({
            kind: "deferred",
            ...(noteText.length > 0 ? { note: noteText } : {}),
          });
          return;
        }

        if (matchesKey(data, Key.enter)) {
          const opt = record.options[optionIndex];
          if (opt) {
            finish({
              kind: "picked",
              option: opt,
              ...(noteText.length > 0 ? { note: noteText } : {}),
            });
          }
          return;
        }

        // Numbered shortcuts 1..9
        if (data.length === 1 && data >= "1" && data <= "9") {
          const idx = Number.parseInt(data, 10) - 1;
          const opt = record.options[idx];
          if (opt) {
            optionIndex = idx;
            finish({
              kind: "picked",
              option: opt,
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

        const headerBadge = canAutoDefault && defaultOption
          ? `Sounding · nisi default in ${formatCountdownMmSs(remainingMs)}${noteMode ? " (paused)" : ""}`
          : "Sounding · irreversible (explicit choice required)";
        addWrappedWithPrefix(" ", theme.fg("dim", headerBadge));
        lines.push("");

        addWrappedWithPrefix(" ", theme.fg("text", theme.bold(record.question)));
        if (record.context) {
          addWrappedWithPrefix(" ", theme.fg("muted", record.context));
        }
        lines.push("");

        for (let i = 0; i < record.options.length; i++) {
          const opt = record.options[i]!;
          const selected = i === optionIndex;
          const prefix = selected ? theme.fg("accent", "> ") : "  ";
          const tags: string[] = [];
          if (opt.id === record.recommendedId) tags.push("recommended");
          if (canAutoDefault && opt.id === defaultOption?.id) tags.push("nisi default");
          const tagSuffix = tags.length > 0 ? theme.fg("dim", ` [${tags.join(", ")}]`) : "";
          const labelColor = selected ? "accent" : "text";
          addWrappedWithPrefix(
            prefix,
            theme.fg(labelColor, `${i + 1}. ${opt.label}`) + tagSuffix,
          );
          if (opt.description) {
            addWrappedWithPrefix("     ", theme.fg("muted", opt.description));
          }
          if (opt.preview) {
            addWrappedWithPrefix("     ", theme.fg("dim", `Preview: ${opt.preview}`));
          }
        }

        if (noteText.length > 0 && !noteMode) {
          lines.push("");
          addWrappedWithPrefix(" ", theme.fg("muted", `Note: ${noteText}`));
        }

        if (noteMode) {
          lines.push("");
          addWrappedWithPrefix(" ", theme.fg("muted", "Attach note (Enter saves, Esc closes):"));
          for (const line of editor.render(Math.max(1, renderWidth - 2))) {
            lines.push(` ${line}`);
          }
        }

        if (canAutoDefault && defaultOption && record.reversalPlan) {
          lines.push("");
          addWrappedWithPrefix(
            " ",
            theme.fg("dim", `Reversal plan if defaulted: ${record.reversalPlan}`),
          );
        }

        lines.push("");
        const help = noteMode
          ? "Enter save note · Esc back"
          : "↑↓ or 1-9 select · n note · d defer · Enter confirm · Esc cancel";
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

      const timeoutMs = params.timeout_ms ?? SOUNDINGS_DEFAULT_TIMEOUT_MS;
      const store = getStore(ctx.cwd);
      const sessionId = ctx.sessionManager?.getSessionId?.();
      const branchAnchorId = ctx.sessionManager?.getLeafId?.() ?? null;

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
        question: params.question,
        ...(params.context !== undefined ? { context: params.context } : {}),
        options: params.options,
        ...(params.recommended_id !== undefined
          ? { recommendedId: params.recommended_id }
          : {}),
        reversible: params.reversible,
        ...(effectiveDefaultOption !== undefined
          ? { reversibleDefaultId: effectiveDefaultOption.id }
          : {}),
        ...(params.reversal_plan !== undefined
          ? { reversalPlan: params.reversal_plan }
          : {}),
        timeoutMs,
      });

      emitAskedEvent(pi, record, now());
      refreshSoundingsStatusPill(ctx, store);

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
        canAutoDefault,
        signal,
      });

      if (outcome.kind === "picked") {
        presence.recordLocalHumanActivity(now());
        const answered = store.answer(record.id, {
          optionId: outcome.option.id,
          optionLabel: outcome.option.label,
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

        return {
          content: [
            {
              type: "text",
              text: buildHumanText(outcome.option, outcome.note, answered.record.id),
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
          content: [{ type: "text", text: buildQueuedPendingText(updatedRecord) }],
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
