import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  Editor,
  type EditorTheme,
  Key,
  matchesKey,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { DEFAULT_SOUNDINGS_PREFERENCES } from "./config.ts";
import type { PresenceBridge } from "./presence-bridge.ts";
import { emitAnsweredEvent } from "./protocol-v1.ts";
import {
  emitBearingsContribution,
  formatRelativeAge,
  formatTimestampDisplay,
  getBranchEntryIds,
  groupSoundingsByOriginator,
  refreshSoundingsStatusPill,
  resolveOriginator,
  truncateWords,
  type SoundingBookStore,
} from "./store.ts";
import {
  SOUNDINGS_CUSTOM_OPTION_ID,
  SOUNDINGS_PROTOCOL_VERSION,
  SOUNDINGS_VERSION,
  type SoundingBookCounts,
  type SoundingRecord,
  type SoundingResolutionVerb,
  type SoundingsPreferences,
} from "./types.ts";

export type TrayDisposition =
  | {
      soundingId: string;
      action: "answer";
      optionId: string;
      optionLabel: string;
      isCustomAnswer?: boolean;
      note?: string;
    }
  | {
      soundingId: string;
      action: "ratify";
      note?: string;
    }
  | {
      soundingId: string;
      action: "override";
      optionId: string;
      optionLabel: string;
      isCustomAnswer?: boolean;
      note?: string;
    }
  | {
      soundingId: string;
      action: "cancel";
      note?: string;
    };

export interface AppliedDisposition {
  record: SoundingRecord;
  resolution: SoundingResolutionVerb;
  previousOptionId?: string;
}

export interface ApplyDispositionsResult {
  applied: AppliedDisposition[];
  followUpSent: boolean;
}

export function formatSoundingsSummary(
  counts: SoundingBookCounts,
  records: readonly SoundingRecord[],
): string {
  const header = `[pi-soundings v${SOUNDINGS_VERSION}] Sounding book: ${counts.pending} pending · ${counts.nisi} nisi · ${counts.absolute} absolute · ${counts.overridden} overridden · ${counts.cancelled} cancelled`;
  const actionable = records.filter(
    (r) => r.status === "pending" || r.status === "nisi",
  );
  if (actionable.length === 0) {
    return `${header}\nNo pending or provisional (nisi) soundings awaiting review.`;
  }
  const grouped = groupSoundingsByOriginator(actionable);
  const lines = [header, ""];
  for (const group of grouped) {
    if (grouped.length > 1 || group.kind !== "worker") {
      lines.push(`── ${group.label} (${group.items.length}) ──`);
    }
    for (const r of group.items) {
      const tag = r.status === "nisi" ? `[nisi -> ${r.chosenOptionLabel ?? r.chosenOptionId}]` : "[pending]";
      lines.push(`- ${r.id} ${tag} ${r.question}`);
    }
  }
  return lines.join("\n");
}

export function formatSoundingsList(records: readonly SoundingRecord[]): string {
  if (records.length === 0) {
    return `[pi-soundings v${SOUNDINGS_VERSION}] Sounding book is empty.`;
  }
  const lines: string[] = [`[pi-soundings v${SOUNDINGS_VERSION}] ${records.length} sounding(s):`];
  for (const r of records) {
    const origin = resolveOriginator(r);
    const chosen = r.chosenOptionLabel ?? r.chosenOptionId;
    const choiceText = chosen ? ` -> ${chosen}` : "";
    const resolvedBy = r.resolvedBy ? ` (${r.resolvedBy})` : "";
    const note = r.note ? ` | note: ${r.note}` : "";
    lines.push(`- [${origin.label} · ${r.status}] ${r.id}: ${r.question}${choiceText}${resolvedBy}${note}`);
  }
  return lines.join("\n");
}

export function formatFollowUpNotification(applied: readonly AppliedDisposition[]): string {
  const lines: string[] = [
    "[pi-soundings] Human updated the Sounding Book asynchronously via /soundings:",
  ];

  for (const item of applied) {
    const { record, resolution, previousOptionId } = item;
    if (resolution === "overridden") {
      lines.push(
        `- OVERRIDDEN (${record.id}): "${record.question}" — reversed from "${previousOptionId ?? "(prior default)"}" to "${record.chosenOptionLabel ?? record.chosenOptionId}" (id: ${record.chosenOptionId}).`,
      );
      if (record.reversalPlan) {
        lines.push(`  Reversal plan to execute: ${record.reversalPlan}`);
      }
    } else if (resolution === "answered") {
      lines.push(
        `- ANSWERED (${record.id}): "${record.question}" — human chose "${record.chosenOptionLabel ?? record.chosenOptionId}" (id: ${record.chosenOptionId}).`,
      );
    } else if (resolution === "ratified") {
      lines.push(
        `- RATIFIED (${record.id}): "${record.question}" — provisional default "${record.chosenOptionLabel ?? record.chosenOptionId}" confirmed.`,
      );
    } else {
      lines.push(`- CANCELLED (${record.id}): "${record.question}".`);
    }

    if (record.note) {
      lines.push(`  Human note: ${record.note}`);
    }
  }

  return lines.join("\n");
}

export function applyTrayDispositions(params: {
  pi: Pick<ExtensionAPI, "events" | "sendMessage">;
  store: SoundingBookStore;
  dispositions: readonly TrayDisposition[];
  now: () => number;
  presence?: PresenceBridge;
  sessionId?: string;
}): ApplyDispositionsResult {
  const { pi, store, dispositions, now, presence, sessionId } = params;
  const applied: AppliedDisposition[] = [];
  const activityNow = now();
  presence?.recordLocalHumanActivity(activityNow);

  for (const d of dispositions) {
    const existing = store.get(d.soundingId);
    if (!existing) continue;

    if (d.action === "cancel") {
      const cancelled = store.cancel(d.soundingId, d.note);
      emitAnsweredEvent(pi, cancelled, "cancelled", undefined, now());
      applied.push({ record: cancelled, resolution: "cancelled" });
      continue;
    }

    let optionId: string;
    let optionLabel: string | undefined;
    let isCustomAnswer = false;

    if (d.action === "ratify") {
      optionId = existing.chosenOptionId ?? existing.reversibleDefaultId ?? "";
      optionLabel = existing.chosenOptionLabel;
      if (!optionId) continue;
    } else {
      optionId = d.optionId;
      optionLabel = d.optionLabel;
      isCustomAnswer = d.isCustomAnswer === true || optionId === SOUNDINGS_CUSTOM_OPTION_ID;
    }

    const outcome = store.answer(d.soundingId, {
      optionId,
      ...(optionLabel !== undefined ? { optionLabel } : {}),
      ...(isCustomAnswer ? { isCustomAnswer: true } : {}),
      ...(d.note !== undefined ? { note: d.note } : {}),
      answeredAt: now(),
    });

    emitAnsweredEvent(
      pi,
      outcome.record,
      outcome.resolution,
      outcome.previousOptionId,
      now(),
    );

    applied.push({
      record: outcome.record,
      resolution: outcome.resolution,
      ...(outcome.previousOptionId !== undefined
        ? { previousOptionId: outcome.previousOptionId }
        : {}),
    });
  }

  // Trigger follow-up turn when a pending question was answered, a nisi default was overridden,
  // or a ratification carried an explicit human note.
  const actionableFollowUps = applied.filter(
    (item) =>
      item.resolution === "answered" ||
      item.resolution === "overridden" ||
      (item.resolution === "ratified" && Boolean(item.record.note)),
  );

  let followUpSent = false;
  if (actionableFollowUps.length > 0 && typeof pi.sendMessage === "function") {
    const ts = now();
    pi.events?.emit?.("pi:bearings:human-active", {
      protocol: SOUNDINGS_PROTOCOL_VERSION,
      source: "pi-soundings",
      reason: "tray_submit",
      ...(sessionId ? { sessionId } : {}),
      timestamp: ts,
    });
    pi.events?.emit?.("pi:bearings:trigger", {
      protocol: SOUNDINGS_PROTOCOL_VERSION,
      source: "pi-soundings",
      kind: "async_callback",
      sender: "pi-soundings",
      ...(sessionId ? { sessionId } : {}),
      timestamp: ts,
    });

    const content = formatFollowUpNotification(actionableFollowUps);
    pi.sendMessage(
      {
        customType: "pi-soundings:resolution",
        content,
        display: true,
        details: {
          resolutions: actionableFollowUps.map((a) => ({
            soundingId: a.record.id,
            resolution: a.resolution,
            status: a.record.status,
            chosenOptionId: a.record.chosenOptionId,
            previousOptionId: a.previousOptionId,
            reversalPlan: a.record.reversalPlan,
            note: a.record.note,
          })),
        },
      },
      {
        deliverAs: "followUp",
        triggerTurn: true,
      },
    );
    followUpSent = true;
  }

  return { applied, followUpSent };
}

interface TraySessionResult {
  submitted: boolean;
  dispositions: TrayDisposition[];
}

function summarizeStagedAction(
  card: SoundingRecord,
  disp: TrayDisposition | undefined,
  note: string | undefined,
): string {
  if (!disp) {
    return note ? `unstaged (note: ${note})` : "unstaged";
  }
  const noteSuffix = note ? ` · note: "${note}"` : "";
  switch (disp.action) {
    case "ratify":
      return `ratify "${card.chosenOptionLabel ?? card.chosenOptionId}" -> absolute${noteSuffix}`;
    case "override":
      return `override -> "${disp.optionLabel}"${noteSuffix}`;
    case "answer":
      return `answer -> "${disp.optionLabel}"${noteSuffix}`;
    case "cancel":
      return `cancel${noteSuffix}`;
  }
}

async function runTuiTray(
  ctx: ExtensionContext,
  cards: readonly SoundingRecord[],
  now: () => number,
  preferences: SoundingsPreferences,
): Promise<TraySessionResult> {
  const groups = groupSoundingsByOriginator(cards);
  const groupedCards = groups.flatMap((g) => g.items);
  const hasMultipleGroups = groups.length > 1;

  return ctx.ui.custom<TraySessionResult>(
    (tui, theme, _kb, done) => {
      const totalTabs = groupedCards.length + 1; // cards + Submit tab
      let currentTab = 0;
      let optionIndex = 0;
      let editorMode: "none" | "note" | "other" = "none";
      let showDetails = false;
      let cachedLines: string[] | undefined;

      function cardHasDetails(card: SoundingRecord | undefined): boolean {
        if (!card) return false;
        return Boolean(
          card.context ||
            card.confidence ||
            card.ifWrong ||
            card.reversalPlan ||
            card.options.some((o) => Boolean(o.preview)),
        );
      }

      const stagedDispositions = new Map<string, TrayDisposition>();
      const stagedNotes = new Map<string, string>();

      function choiceCountForCard(card: SoundingRecord): number {
        return card.options.length + (card.allowOther !== false ? 1 : 0);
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

      function syncOptionCursor(): void {
        const card = groupedCards[currentTab];
        if (!card) {
          optionIndex = 0;
          return;
        }
        const staged = stagedDispositions.get(card.id);
        if (
          staged &&
          (staged.action === "answer" || staged.action === "override") &&
          staged.isCustomAnswer &&
          card.allowOther !== false
        ) {
          optionIndex = card.options.length;
          return;
        }
        const targetId =
          staged && (staged.action === "answer" || staged.action === "override")
            ? staged.optionId
            : (card.chosenOptionId ?? card.recommendedId);
        const found = targetId ? card.options.findIndex((o) => o.id === targetId) : -1;
        optionIndex = found >= 0 ? found : 0;
      }

      syncOptionCursor();

      function refresh(): void {
        cachedLines = undefined;
        tui.requestRender();
      }

      function advanceTab(): void {
        if (currentTab < groupedCards.length - 1) {
          currentTab++;
        } else {
          currentTab = groupedCards.length; // Submit tab
        }
        syncOptionCursor();
        refresh();
      }

      function effectiveNoteForCard(card: SoundingRecord): {
        hasOverride: boolean;
        value: string | undefined;
      } {
        if (stagedNotes.has(card.id)) {
          const v = stagedNotes.get(card.id)!;
          return { hasOverride: true, value: v.length > 0 ? v : undefined };
        }
        return { hasOverride: false, value: card.note };
      }

      function stageCustomForCard(card: SoundingRecord, customLabel: string): void {
        stagedDispositions.set(card.id, {
          soundingId: card.id,
          action: card.status === "nisi" ? "override" : "answer",
          optionId: SOUNDINGS_CUSTOM_OPTION_ID,
          optionLabel: customLabel,
          isCustomAnswer: true,
        });
        advanceTab();
      }

      function stageOptionForCard(card: SoundingRecord, optIndex: number): void {
        const opt = card.options[optIndex];
        if (!opt) return;

        if (card.status === "nisi") {
          if (opt.id === card.chosenOptionId) {
            stagedDispositions.set(card.id, {
              soundingId: card.id,
              action: "ratify",
            });
          } else {
            stagedDispositions.set(card.id, {
              soundingId: card.id,
              action: "override",
              optionId: opt.id,
              optionLabel: opt.label,
            });
          }
        } else {
          stagedDispositions.set(card.id, {
            soundingId: card.id,
            action: "answer",
            optionId: opt.id,
            optionLabel: opt.label,
          });
        }
        advanceTab();
      }

      function stageRatifyForCard(card: SoundingRecord): void {
        if (card.status !== "nisi") return;
        stagedDispositions.set(card.id, {
          soundingId: card.id,
          action: "ratify",
        });
        advanceTab();
      }

      function stageCancelForCard(card: SoundingRecord): void {
        stagedDispositions.set(card.id, {
          soundingId: card.id,
          action: "cancel",
        });
        advanceTab();
      }

      function collectDispositions(): TrayDisposition[] {
        const result: TrayDisposition[] = [];
        for (const card of groupedCards) {
          const disp = stagedDispositions.get(card.id);
          if (!disp) continue;
          const noteState = effectiveNoteForCard(card);
          if (noteState.hasOverride) {
            result.push({
              ...disp,
              note: noteState.value ?? "",
            });
          } else {
            result.push({ ...disp });
          }
        }
        return result;
      }

      editor.onSubmit = (value) => {
        const card = groupedCards[currentTab];
        const trimmed = value.trim();
        if (editorMode === "other") {
          editorMode = "none";
          editor.setText("");
          if (card && trimmed.length > 0) {
            stageCustomForCard(card, trimmed);
            return;
          }
          refresh();
          return;
        }
        if (card) {
          if (trimmed.length > 0) {
            stagedNotes.set(card.id, trimmed);
          } else if (card.note !== undefined || stagedNotes.has(card.id)) {
            stagedNotes.set(card.id, "");
          } else {
            stagedNotes.delete(card.id);
          }
        }
        editorMode = "none";
        refresh();
      };

      function openOtherEditor(card: SoundingRecord): void {
        if (card.allowOther === false) return;
        optionIndex = card.options.length;
        editorMode = "other";
        const staged = stagedDispositions.get(card.id);
        const existingCustom =
          staged && (staged.action === "answer" || staged.action === "override") && staged.isCustomAnswer
            ? staged.optionLabel
            : "";
        editor.setText(existingCustom);
        refresh();
      }

      function handleInput(data: string): void {
        if (editorMode !== "none") {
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

        // Tab / arrow navigation across cards & Submit
        if (matchesKey(data, Key.tab) || matchesKey(data, Key.right)) {
          currentTab = (currentTab + 1) % totalTabs;
          syncOptionCursor();
          refresh();
          return;
        }
        if (matchesKey(data, Key.shift("tab")) || matchesKey(data, Key.left)) {
          currentTab = (currentTab - 1 + totalTabs) % totalTabs;
          syncOptionCursor();
          refresh();
          return;
        }

        if (matchesKey(data, Key.escape)) {
          done({ submitted: false, dispositions: [] });
          return;
        }

        // Submit tab
        if (currentTab === groupedCards.length) {
          if (matchesKey(data, Key.enter)) {
            const dispositions = collectDispositions();
            if (dispositions.length > 0) {
              done({ submitted: true, dispositions });
            } else {
              done({ submitted: false, dispositions: [] });
            }
          }
          return;
        }

        const card = groupedCards[currentTab];
        if (!card) return;
        const allowOther = card.allowOther !== false;
        const enableNote = card.enableNote !== false;
        const maxIdx = Math.max(0, choiceCountForCard(card) - 1);

        if (matchesKey(data, Key.up)) {
          optionIndex = Math.max(0, optionIndex - 1);
          refresh();
          return;
        }
        if (matchesKey(data, Key.down)) {
          optionIndex = Math.min(maxIdx, optionIndex + 1);
          refresh();
          return;
        }

        if (enableNote && matchesKey(data, "n")) {
          editorMode = "note";
          editor.setText(effectiveNoteForCard(card).value ?? "");
          refresh();
          return;
        }

        if (cardHasDetails(card) && (data === "?" || matchesKey(data, "i"))) {
          showDetails = !showDetails;
          refresh();
          return;
        }

        if (allowOther && (matchesKey(data, "o") || data === "0")) {
          openOtherEditor(card);
          return;
        }

        if (matchesKey(data, "r") && card.status === "nisi") {
          stageRatifyForCard(card);
          return;
        }

        if (matchesKey(data, "x")) {
          stageCancelForCard(card);
          return;
        }

        if (matchesKey(data, Key.enter)) {
          if (allowOther && optionIndex === card.options.length) {
            openOtherEditor(card);
            return;
          }
          stageOptionForCard(card, optionIndex);
          return;
        }

        if (data.length === 1 && data >= "1" && data <= "9") {
          const idx = Number.parseInt(data, 10) - 1;
          if (idx < card.options.length) {
            optionIndex = idx;
            stageOptionForCard(card, idx);
          }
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
        const groupSummary = hasMultipleGroups
          ? ` · ${groups.map((g) => `${g.items.length} ${g.label}`).join(", ")}`
          : "";
        addWrappedWithPrefix(
          " ",
          theme.fg("text", theme.bold("Sounding Book")) +
            theme.fg("dim", ` (${groupedCards.length} actionable${groupSummary})`),
        );

        // Tab strip (grouped by originator when multiple groups exist)
        const tabParts: string[] = [];
        let lastGroupKey: string | undefined;
        for (let i = 0; i < groupedCards.length; i++) {
          const c = groupedCards[i]!;
          const origin = resolveOriginator(c);
          if (hasMultipleGroups && origin.groupKey !== lastGroupKey) {
            if (lastGroupKey !== undefined) {
              tabParts.push(theme.fg("dim", "|"));
            }
            tabParts.push(theme.fg("dim", `[${origin.label}]`));
            lastGroupKey = origin.groupKey;
          }
          const active = i === currentTab;
          const staged = stagedDispositions.has(c.id);
          const marker = staged ? "*" : c.status === "nisi" ? "~" : "o";
          const label = ` ${marker} #${i + 1} `;
          tabParts.push(
            active
              ? theme.bg("selectedBg", theme.fg("text", label))
              : theme.fg(staged ? "success" : "muted", label),
          );
        }
        const submitCount = stagedDispositions.size;
        const submitLabel = ` Submit (${submitCount}) `;
        tabParts.push(
          currentTab === groupedCards.length
            ? theme.bg("selectedBg", theme.fg("text", submitLabel))
            : theme.fg(submitCount > 0 ? "success" : "dim", submitLabel),
        );
        addWrappedWithPrefix(" ", tabParts.join(" "));
        lines.push("");

        if (currentTab === groupedCards.length) {
          addWrappedWithPrefix(" ", theme.fg("accent", theme.bold("Batch Review Summary")));
          lines.push("");
          let summaryIdx = 0;
          for (const group of groups) {
            if (hasMultipleGroups || group.kind !== "worker") {
              addWrappedWithPrefix(
                " ",
                theme.fg("accent", `── ${group.label} (${group.items.length}) ──`),
              );
            }
            for (const c of group.items) {
              summaryIdx++;
              const disp = stagedDispositions.get(c.id);
              const note = effectiveNoteForCard(c).value;
              const summary = summarizeStagedAction(c, disp, note);
              addWrappedWithPrefix(
                " ",
                theme.fg("muted", `#${summaryIdx} [${c.status}] `) +
                  theme.fg("text", c.question),
              );
              addWrappedWithPrefix(
                "    ",
                theme.fg(disp ? "success" : "dim", summary),
              );
            }
          }
          lines.push("");
          if (submitCount > 0) {
            addWrappedWithPrefix(
              " ",
              theme.fg("success", `Press Enter to commit ${submitCount} disposition(s)`),
            );
          } else {
            addWrappedWithPrefix(
              " ",
              theme.fg("dim", "No staged dispositions yet. Tab back to pick/ratify, or Esc to close."),
            );
          }
        } else {
          const card = groupedCards[currentTab]!;
          const cardOrigin = resolveOriginator(card);
          const staged = stagedDispositions.get(card.id);
          const stagedNote = effectiveNoteForCard(card).value;

          const originLabel =
            !preferences.showAuthor && cardOrigin.kind === "worker"
              ? "Worker"
              : cardOrigin.label;
          const createdToken = formatTimestampDisplay(
            card.createdAt,
            now(),
            preferences.showTimestamp,
          );
          const askedToken = createdToken
            ? preferences.showTimestamp === "clock"
              ? ` · asked at ${createdToken}`
              : ` · asked ${createdToken}`
            : "";

          const ageText =
            card.status === "nisi"
              ? `applied provisionally ${formatRelativeAge(card.defaultedAt ?? card.updatedAt, now())} — confirm (r) or override`
              : undefined;
          const statusBadge =
            card.status === "nisi"
              ? `PROVISIONAL (nisi) — "${card.chosenOptionLabel ?? card.chosenOptionId}" (${ageText})`
              : card.reversible
                ? `PENDING (reversible)${askedToken}`
                : `PENDING (irreversible — explicit choice required)${askedToken}`;
          addWrappedWithPrefix(
            " ",
            theme.fg("accent", `[${originLabel}] `) +
              theme.fg(card.status === "nisi" ? "warning" : "muted", statusBadge) +
              theme.fg("dim", ` · ${card.id}`),
          );
          if (showDetails && card.reversalPlan) {
            addWrappedWithPrefix(
              " ",
              theme.fg("dim", `Reversal plan: ${card.reversalPlan}`),
            );
          }
          lines.push("");

          addWrappedWithPrefix(" ", theme.fg("text", theme.bold(card.question)));
          const recIdxInOptions = card.recommendedId
            ? card.options.findIndex((o) => o.id === card.recommendedId)
            : -1;
          const recOption = recIdxInOptions >= 0 ? card.options[recIdxInOptions] : undefined;
          if (recOption || card.rationale) {
            const recLead = recOption
              ? `Recommend ${recIdxInOptions + 1}. ${recOption.label}`
              : "Recommendation";
            const ratSuffix = card.rationale
              ? ` — ${truncateWords(card.rationale, 18, 110)}`
              : "";
            addWrappedWithPrefix(" ", theme.fg("accent", recLead) + theme.fg("muted", ratSuffix));
          }
          if (showDetails) {
            if (card.confidence) {
              addWrappedWithPrefix(
                " ",
                theme.fg("dim", `Confidence: ${truncateWords(card.confidence, 18, 110)}`),
              );
            }
            if (card.ifWrong) {
              addWrappedWithPrefix(
                " ",
                theme.fg("dim", `If wrong: ${truncateWords(card.ifWrong, 18, 110)}`),
              );
            }
            if (card.context) {
              addWrappedWithPrefix(" ", theme.fg("muted", `Context: ${card.context}`));
            }
          }
          lines.push("");

          for (let i = 0; i < card.options.length; i++) {
            const opt = card.options[i]!;
            const selected = i === optionIndex;
            const prefix = selected ? theme.fg("accent", "> ") : "  ";
            const tags: string[] = [];
            if (opt.id === card.recommendedId) tags.push("recommended");
            if (card.status === "nisi" && opt.id === card.chosenOptionId) {
              tags.push("current nisi default");
            }
            const tagSuffix = tags.length > 0 ? theme.fg("dim", ` [${tags.join(", ")}]`) : "";
            addWrappedWithPrefix(
              prefix,
              theme.fg(selected ? "accent" : "text", `${i + 1}. ${opt.label}`) + tagSuffix,
            );
            if (opt.description) {
              addWrappedWithPrefix("     ", theme.fg("muted", opt.description));
            }
            if (showDetails && opt.preview) {
              addWrappedWithPrefix("     ", theme.fg("dim", `Preview: ${opt.preview}`));
            }
          }

          if (card.allowOther !== false) {
            const otherSelected = optionIndex === card.options.length;
            const otherPrefix = otherSelected ? theme.fg("accent", "> ") : "  ";
            addWrappedWithPrefix(
              otherPrefix,
              theme.fg(
                otherSelected || editorMode === "other" ? "accent" : "text",
                "0. Other — write custom response",
              ),
            );
          }

          if (staged) {
            lines.push("");
            addWrappedWithPrefix(
              " ",
              theme.fg("success", `Staged: ${summarizeStagedAction(card, staged, stagedNote)}`),
            );
          } else if (stagedNote) {
            lines.push("");
            addWrappedWithPrefix(" ", theme.fg("muted", `Note: ${stagedNote}`));
          }

          if (editorMode === "note") {
            lines.push("");
            addWrappedWithPrefix(" ", theme.fg("muted", "Note (Enter saves, Esc closes):"));
            for (const line of editor.render(Math.max(1, renderWidth - 2))) {
              lines.push(` ${line}`);
            }
          } else if (editorMode === "other") {
            lines.push("");
            addWrappedWithPrefix(
              " ",
              theme.fg("muted", "Custom response (Enter stages, Esc back):"),
            );
            for (const line of editor.render(Math.max(1, renderWidth - 2))) {
              lines.push(` ${line}`);
            }
          }
        }

        lines.push("");
        const currentCard = groupedCards[currentTab];
        const cardHelpParts = ["Tab/←→ cards", "↑↓ option"];
        if (currentCard?.status === "nisi") cardHelpParts.push("r ratify");
        if (currentCard?.allowOther !== false) cardHelpParts.push("0/o other");
        cardHelpParts.push(currentCard?.status === "nisi" ? "Enter pick/override" : "Enter answer");
        if (currentCard?.enableNote !== false) cardHelpParts.push("n note");
        if (cardHasDetails(currentCard)) {
          cardHelpParts.push(showDetails ? "? less" : "? details");
        }
        cardHelpParts.push("x cancel", "Esc close");
        const help =
          editorMode === "note"
            ? "Enter save note · Esc back"
            : editorMode === "other"
              ? "Enter stage custom response · Esc back"
              : currentTab === groupedCards.length
                ? "Tab/←→ navigate · Enter commit batch · Esc close"
                : cardHelpParts.join(" · ");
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
      };
    },
    {
      overlay: false,
      blocked: {
        kind: "question",
        message: "Reviewing Sounding Book (/soundings)",
      },
    },
  );
}

async function runRpcFallbackTray(
  ctx: ExtensionContext,
  cards: readonly SoundingRecord[],
): Promise<TraySessionResult> {
  const dispositions: TrayDisposition[] = [];
  const groupedCards = groupSoundingsByOriginator(cards).flatMap((g) => g.items);

  for (const card of groupedCards) {
    const origin = resolveOriginator(card);
    const choices: string[] = [];
    if (card.status === "nisi") {
      choices.push(`Ratify default: ${card.chosenOptionLabel ?? card.chosenOptionId}`);
    }
    for (const opt of card.options) {
      if (card.status === "nisi" && opt.id === card.chosenOptionId) continue;
      choices.push(
        card.status === "nisi" ? `Override -> ${opt.label}` : opt.label,
      );
    }
    const otherChoice = "0. Other — write custom response";
    if (card.allowOther !== false) {
      choices.push(otherChoice);
    }
    choices.push("Skip for now");

    const pick = await ctx.ui.select(`[${origin.label} · ${card.status}] ${card.question}`, choices);
    if (!pick || pick === "Skip for now") continue;

    if (card.allowOther !== false && pick === otherChoice) {
      const custom = await ctx.ui.input(
        `Custom response for: ${card.question}`,
        "Type your response...",
      );
      const trimmedCustom = custom?.trim();
      if (!trimmedCustom) continue;
      const note =
        card.enableNote !== false
          ? await ctx.ui.input("Optional note (leave blank to skip)", "Note...")
          : undefined;
      const trimmedNote = note?.trim();
      dispositions.push({
        soundingId: card.id,
        action: card.status === "nisi" ? "override" : "answer",
        optionId: SOUNDINGS_CUSTOM_OPTION_ID,
        optionLabel: trimmedCustom,
        isCustomAnswer: true,
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });
      continue;
    }

    const note =
      card.enableNote !== false
        ? await ctx.ui.input("Optional note (leave blank to skip)", "Note...")
        : undefined;
    const trimmedNote = note?.trim();

    if (
      card.status === "nisi" &&
      pick.startsWith("Ratify default:")
    ) {
      dispositions.push({
        soundingId: card.id,
        action: "ratify",
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });
      continue;
    }

    const matchedOpt = card.options.find(
      (o) => pick === o.label || pick === `Override -> ${o.label}`,
    );
    if (!matchedOpt) continue;

    dispositions.push({
      soundingId: card.id,
      action: card.status === "nisi" ? "override" : "answer",
      optionId: matchedOpt.id,
      optionLabel: matchedOpt.label,
      ...(trimmedNote ? { note: trimmedNote } : {}),
    });
  }

  return {
    submitted: dispositions.length > 0,
    dispositions,
  };
}

export async function openSoundingsTray(params: {
  pi: Pick<ExtensionAPI, "events" | "sendMessage">;
  ctx: ExtensionContext;
  store: SoundingBookStore;
  now: () => number;
  presence?: PresenceBridge;
  preferences?: SoundingsPreferences;
}): Promise<ApplyDispositionsResult | null> {
  const { pi, ctx, store, now, presence } = params;
  const preferences = params.preferences ?? DEFAULT_SOUNDINGS_PREFERENCES;
  const sessionId = ctx.sessionManager?.getSessionId?.();
  const branchIds = getBranchEntryIds(ctx);
  const allRecords = store.listForBranch(sessionId, branchIds);
  const cards = allRecords.filter(
    (r) => r.status === "pending" || r.status === "nisi",
  );

  if (cards.length === 0) {
    // Always sync footer pill & bearings store when inspecting an empty actionable queue,
    // curing stale pills left behind after another session resolved a sounding on disk.
    refreshSoundingsStatusPill(ctx, store);
    emitBearingsContribution(pi, ctx, store, now());
    const counts = store.counts(sessionId, branchIds);
    const msg =
      counts.total === 0
        ? `[pi-soundings v${SOUNDINGS_VERSION}] Sounding book is empty.`
        : `[pi-soundings v${SOUNDINGS_VERSION}] No pending or nisi soundings (${counts.total} resolved). Use /soundings list or /soundings clear-resolved.`;
    if (ctx.hasUI) ctx.ui.notify(msg, "info");
    else console.log(msg);
    return null;
  }

  if (!ctx.hasUI) {
    console.log(formatSoundingsSummary(store.counts(sessionId, branchIds), allRecords));
    return null;
  }

  const trayResult =
    ctx.mode === "tui" && typeof ctx.ui.custom === "function"
      ? await runTuiTray(ctx, cards, now, preferences)
      : await runRpcFallbackTray(ctx, cards);

  if (!trayResult.submitted || trayResult.dispositions.length === 0) {
    refreshSoundingsStatusPill(ctx, store);
    emitBearingsContribution(pi, ctx, store, now());
    return null;
  }

  const outcome = applyTrayDispositions({
    pi,
    store,
    dispositions: trayResult.dispositions,
    now,
    ...(presence ? { presence } : {}),
    ...(sessionId ? { sessionId } : {}),
  });

  refreshSoundingsStatusPill(ctx, store);
  emitBearingsContribution(pi, ctx, store, now());

  ctx.ui.notify(
    `[pi-soundings v${SOUNDINGS_VERSION}] Applied ${outcome.applied.length} sounding disposition(s).`,
    "info",
  );

  return outcome;
}

export interface RegisterCommandDeps {
  pi: ExtensionAPI;
  getStore: (cwd: string) => SoundingBookStore;
  getPreferences?: (cwd: string) => SoundingsPreferences;
  setCrossSessionWatch?: (enabled: boolean, ctx: ExtensionContext) => void;
  setActiveCtx: (ctx: ExtensionContext) => void;
  now: () => number;
  presence?: PresenceBridge;
}

export function registerSoundingsCommand(deps: RegisterCommandDeps): void {
  const { pi, getStore, setActiveCtx, now, presence } = deps;
  const getPreferences =
    deps.getPreferences ?? (() => ({ ...DEFAULT_SOUNDINGS_PREFERENCES }));

  pi.registerCommand("soundings", {
    description:
      "Open the sounding book: /soundings [status | list | clear-resolved | prefs | watch on|off]",
    getArgumentCompletions: (prefix: string) => {
      const options = [
        { value: "status", label: "status — Show sounding book counts" },
        { value: "list", label: "list — List all soundings in workspace" },
        { value: "clear-resolved", label: "clear-resolved — Remove absolute, overridden, and cancelled entries" },
        { value: "prefs", label: "prefs — Show effective display & sync preferences" },
        { value: "watch on", label: "watch on — Enable live fs.watch book sync for this session" },
        { value: "watch off", label: "watch off — Disable live fs.watch book sync" },
      ];
      const trimmed = prefix.trimStart();
      const filtered = options.filter((o) => o.value.startsWith(trimmed));
      return filtered.length > 0 ? filtered : null;
    },
    handler: async (args, ctx) => {
      setActiveCtx(ctx);
      const store = getStore(ctx.cwd);
      const prefs = getPreferences(ctx.cwd);
      const sessionId = ctx.sessionManager?.getSessionId?.();
      const branchIds = getBranchEntryIds(ctx);
      const trimmed = args.trim().toLowerCase();

      const sendReply = (
        msg: string,
        level: "info" | "warning" | "error" = "info",
      ): void => {
        if (ctx.hasUI) ctx.ui.notify(msg, level);
        else console.log(msg);
      };

      if (trimmed === "status") {
        refreshSoundingsStatusPill(ctx, store);
        emitBearingsContribution(pi, ctx, store, now());
        const records = store.listForBranch(sessionId, branchIds);
        const counts = store.counts(sessionId, branchIds);
        sendReply(formatSoundingsSummary(counts, records), "info");
        return;
      }

      if (trimmed === "list") {
        refreshSoundingsStatusPill(ctx, store);
        emitBearingsContribution(pi, ctx, store, now());
        const records = store.listForBranch(sessionId, branchIds);
        sendReply(formatSoundingsList(records), "info");
        return;
      }

      if (trimmed === "clear-resolved") {
        const removed = store.clearResolved();
        refreshSoundingsStatusPill(ctx, store);
        emitBearingsContribution(pi, ctx, store, now());
        sendReply(
          `[pi-soundings v${SOUNDINGS_VERSION}] Cleared ${removed} resolved sounding(s).`,
          "info",
        );
        return;
      }

      if (trimmed === "prefs") {
        sendReply(
          `[pi-soundings v${SOUNDINGS_VERSION}] Preferences: ${JSON.stringify(prefs)}`,
          "info",
        );
        return;
      }

      if (trimmed === "watch on" || trimmed === "watch off") {
        const enabled = trimmed === "watch on";
        deps.setCrossSessionWatch?.(enabled, ctx);
        sendReply(
          `[pi-soundings v${SOUNDINGS_VERSION}] Cross-session watch ${enabled ? "enabled" : "disabled"} for this session.`,
          "info",
        );
        return;
      }

      if (trimmed.length > 0) {
        sendReply(
          `[pi-soundings v${SOUNDINGS_VERSION}] Unknown subcommand "${args.trim()}". Use: /soundings [status | list | clear-resolved | prefs | watch on|off]`,
          "warning",
        );
        return;
      }

      await openSoundingsTray({
        pi,
        ctx,
        store,
        now,
        preferences: prefs,
        ...(presence ? { presence } : {}),
      });
    },
  });
}
