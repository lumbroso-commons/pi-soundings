import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  Editor,
  type EditorTheme,
  Key,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { DEFAULT_SOUNDINGS_PREFERENCES } from "./config.ts";
import type { PresenceBridge } from "./presence-bridge.ts";
import { emitAnsweredEvent, emitAskedEvent } from "./protocol-v1.ts";
import {
  emitBearingsContribution,
  formatRelativeAge,
  formatTimestampDisplay,
  getBranchEntryIds,
  getOrderedDisplayOptions,
  groupSoundingsByOriginator,
  isRecordVisibleOnBranch,
  refreshSoundingsStatusPill,
  resolveOriginator,
  stripNumericPrefix,
  truncateWords,
  type SoundingBookStore,
} from "./store.ts";
import {
  SOUNDINGS_CUSTOM_OPTION_ID,
  SOUNDINGS_PROTOCOL_VERSION,
  SOUNDINGS_VERSION,
  type SoundingBookCounts,
  type SoundingHumanEditDiff,
  type SoundingOption,
  type SoundingRecord,
  type SoundingResolutionVerb,
  type SoundingsPreferences,
} from "./types.ts";
import { renderBoundedViewport } from "./viewport.ts";

export type TrayDisposition =
  | {
      soundingId: string;
      action: "answer";
      optionId?: string;
      optionLabel?: string;
      optionIds?: string[];
      optionLabels?: string[];
      customAnswerLabel?: string;
      allowEmptyOverride?: boolean;
      humanEditDiff?: SoundingHumanEditDiff;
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
      optionId?: string;
      optionLabel?: string;
      optionIds?: string[];
      optionLabels?: string[];
      customAnswerLabel?: string;
      allowEmptyOverride?: boolean;
      humanEditDiff?: SoundingHumanEditDiff;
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
  previousOptionIds?: string[];
}

export interface ApplyDispositionsResult {
  applied: AppliedDisposition[];
  followUpSent: boolean;
}

function formatRecordChoiceLabel(record: SoundingRecord): string | undefined {
  if (record.chosenOptionLabels && record.chosenOptionLabels.length > 0) {
    return record.chosenOptionLabels.join(", ");
  }
  if (record.chosenOptionIds && record.chosenOptionIds.length > 0) {
    return record.chosenOptionIds.join(", ");
  }
  return record.chosenOptionLabel ?? record.chosenOptionId;
}

export function formatSoundingsSummary(
  counts: SoundingBookCounts,
  records: readonly SoundingRecord[],
): string {
  const header = `[pi-soundings v${SOUNDINGS_VERSION}] Sounding book: ${counts.pending} pending · ${counts.nisi} nisi · ${counts.absolute} absolute · ${counts.overridden} overridden · ${counts.cancelled} cancelled · ${counts.superseded} superseded · ${counts.lapsed} lapsed`;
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
      const nisiLabel = formatRecordChoiceLabel(r) ?? "(none)";
      const tag = r.status === "nisi" ? `[nisi -> ${nisiLabel}]` : "[pending]";
      const idDisplay = r.petname ? `${r.petname} (${r.id})` : r.id;
      lines.push(`- ${idDisplay} ${tag} ${r.question}`);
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
    const chosen = formatRecordChoiceLabel(r);
    const choiceText = chosen ? ` -> ${chosen}` : "";
    const resolvedBy = r.resolvedBy ? ` (${r.resolvedBy})` : "";
    const supSuffix = r.supersededById ? ` [superseded -> ${r.supersededById}]` : "";
    const note = r.note ? ` | note: ${r.note}` : "";
    const idDisplay = r.petname ? `${r.petname} (${r.id})` : r.id;
    lines.push(
      `- [${origin.label} · ${r.status}] ${idDisplay}: ${r.question}${choiceText}${resolvedBy}${supSuffix}${note}`,
    );
  }
  return lines.join("\n");
}

export function formatFollowUpNotification(applied: readonly AppliedDisposition[]): string {
  const lines: string[] = [
    "[pi-soundings] Human updated the Sounding Book asynchronously via /soundings:",
  ];

  for (const item of applied) {
    const { record, resolution, previousOptionId, previousOptionIds } = item;
    const isMulti = record.allowMultiple === true || record.chosenOptionIds !== undefined;
    const chosenDisplay = isMulti
      ? `[${(record.chosenOptionLabels ?? record.chosenOptionIds ?? []).join(", ") || "none"}]`
      : `"${record.chosenOptionLabel ?? record.chosenOptionId}" (id: ${record.chosenOptionId})`;
    const amendTag = record.supersedesId ? ` [amends ${record.supersedesId}]` : "";

    if (resolution === "overridden") {
      const priorDisplay = isMulti
        ? `[${(previousOptionIds ?? []).join(", ") || "prior default"}]`
        : `"${previousOptionId ?? "(prior default)"}"`;
      lines.push(
        `- OVERRIDDEN (${record.id}${amendTag}): "${record.question}" — reversed from ${priorDisplay} to ${chosenDisplay}.`,
      );
      if (isMulti && record.uncheckedOptionIds?.length) {
        lines.push(`  Unchecked option ids: [${record.uncheckedOptionIds.join(", ")}]`);
      }
      if (record.reversalPlan) {
        lines.push(`  Reversal plan to execute: ${record.reversalPlan}`);
      }
    } else if (resolution === "answered") {
      lines.push(
        `- ANSWERED (${record.id}${amendTag}): "${record.question}" — human chose ${chosenDisplay}.`,
      );
      if (isMulti && record.uncheckedOptionIds?.length) {
        lines.push(`  Unchecked option ids: [${record.uncheckedOptionIds.join(", ")}]`);
      }
    } else if (resolution === "ratified") {
      lines.push(
        `- RATIFIED (${record.id}${amendTag}): "${record.question}" — provisional default ${chosenDisplay} confirmed.`,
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
      const revoked = store.revoke(d.soundingId, d.note);
      emitAnsweredEvent(
        pi,
        revoked.record,
        "cancelled",
        revoked.previousOptionId,
        now(),
        revoked.previousOptionIds !== undefined
          ? { previousOptionIds: revoked.previousOptionIds }
          : {},
      );
      applied.push({
        record: revoked.record,
        resolution: "cancelled",
        ...(revoked.previousOptionId !== undefined
          ? { previousOptionId: revoked.previousOptionId }
          : {}),
        ...(revoked.previousOptionIds !== undefined
          ? { previousOptionIds: revoked.previousOptionIds }
          : {}),
      });
      continue;
    }

    const isMulti = existing.allowMultiple === true || d.action !== "ratify" && d.optionIds !== undefined;
    let outcome;

    if (isMulti) {
      const optionIds =
        d.action === "ratify"
          ? [...(existing.chosenOptionIds ?? existing.reversibleDefaultIds ?? [])]
          : [...(d.optionIds ?? (d.optionId !== undefined ? [d.optionId] : []))];
      const customAnswerLabel =
        d.action === "ratify" ? existing.customAnswerLabel : d.customAnswerLabel;
      const isCustomAnswer =
        optionIds.includes(SOUNDINGS_CUSTOM_OPTION_ID) ||
        (d.action !== "ratify" && d.isCustomAnswer === true);

      outcome = store.answer(d.soundingId, {
        optionIds,
        ...(customAnswerLabel !== undefined ? { customAnswerLabel } : {}),
        ...(isCustomAnswer ? { isCustomAnswer: true } : {}),
        ...(d.action !== "ratify" && d.allowEmptyOverride ? { allowEmptyOverride: true } : {}),
        ...(d.action !== "ratify" && d.humanEditDiff !== undefined
          ? { humanEditDiff: d.humanEditDiff }
          : {}),
        ...(d.note !== undefined ? { note: d.note } : {}),
        answeredAt: now(),
      });
    } else {
      let optionId: string;
      let optionLabel: string | undefined;
      let isCustomAnswer = false;

      if (d.action === "ratify") {
        optionId = existing.chosenOptionId ?? existing.reversibleDefaultId ?? "";
        optionLabel = existing.chosenOptionLabel;
        if (!optionId) continue;
      } else {
        optionId = d.optionId ?? "";
        optionLabel = d.optionLabel;
        isCustomAnswer = d.isCustomAnswer === true || optionId === SOUNDINGS_CUSTOM_OPTION_ID;
      }

      outcome = store.answer(d.soundingId, {
        optionId,
        ...(optionLabel !== undefined ? { optionLabel } : {}),
        ...(isCustomAnswer ? { isCustomAnswer: true } : {}),
        ...(d.action !== "ratify" && d.humanEditDiff !== undefined
          ? { humanEditDiff: d.humanEditDiff }
          : {}),
        ...(d.note !== undefined ? { note: d.note } : {}),
        answeredAt: now(),
      });
    }

    emitAnsweredEvent(
      pi,
      outcome.record,
      outcome.resolution,
      outcome.previousOptionId,
      now(),
      {
        ...(outcome.previousOptionIds !== undefined
          ? { previousOptionIds: outcome.previousOptionIds }
          : {}),
        ...(outcome.record.amendmentDiff !== undefined
          ? { amendmentDiff: outcome.record.amendmentDiff }
          : {}),
        ...(outcome.record.humanEditDiff !== undefined
          ? { humanEditDiff: outcome.record.humanEditDiff }
          : {}),
      },
    );

    applied.push({
      record: outcome.record,
      resolution: outcome.resolution,
      ...(outcome.previousOptionId !== undefined
        ? { previousOptionId: outcome.previousOptionId }
        : {}),
      ...(outcome.previousOptionIds !== undefined
        ? { previousOptionIds: outcome.previousOptionIds }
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
            ...(a.record.petname !== undefined ? { petname: a.record.petname } : {}),
            ...(a.record.supersedesId !== undefined
              ? { supersedesId: a.record.supersedesId }
              : {}),
            ...(a.record.revision !== undefined ? { revision: a.record.revision } : {}),
            chosenOptionId: a.record.chosenOptionId,
            ...(a.record.chosenOptionIds !== undefined
              ? { chosenOptionIds: a.record.chosenOptionIds }
              : {}),
            ...(a.record.uncheckedOptionIds !== undefined
              ? { uncheckedOptionIds: a.record.uncheckedOptionIds }
              : {}),
            previousOptionId: a.previousOptionId,
            ...(a.previousOptionIds !== undefined
              ? { previousOptionIds: a.previousOptionIds }
              : {}),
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
    case "ratify": {
      const label = formatRecordChoiceLabel(card) ?? "(none)";
      return `ratify "${label}" -> absolute${noteSuffix}`;
    }
    case "override": {
      if (disp.optionIds) {
        const picked = (disp.optionLabels ?? disp.optionIds).join(", ") || "(none)";
        const pickedSet = new Set(disp.optionIds);
        const unchecked = card.options
          .filter((o) => !pickedSet.has(o.id))
          .map((o) => o.id);
        const uncheckedTag = unchecked.length > 0 ? ` (unchecked: [${unchecked.join(", ")}])` : "";
        return `override -> [${picked}]${uncheckedTag}${noteSuffix}`;
      }
      return `override -> "${disp.optionLabel}"${noteSuffix}`;
    }
    case "answer": {
      if (disp.optionIds) {
        const picked = (disp.optionLabels ?? disp.optionIds).join(", ") || "(none)";
        const pickedSet = new Set(disp.optionIds);
        const unchecked = card.options
          .filter((o) => !pickedSet.has(o.id))
          .map((o) => o.id);
        const uncheckedTag = unchecked.length > 0 ? ` (unchecked: [${unchecked.join(", ")}])` : "";
        return `answer -> [${picked}]${uncheckedTag}${noteSuffix}`;
      }
      return `answer -> "${disp.optionLabel}"${noteSuffix}`;
    }
    case "cancel":
      return `cancel${noteSuffix}`;
  }
}

function equalSetsArray(a: ReadonlySet<string>, b: readonly string[]): boolean {
  if (a.size !== b.length) return false;
  for (const item of b) {
    if (!a.has(item)) return false;
  }
  return true;
}

async function runTuiTray(
  ctx: ExtensionContext,
  cards: readonly SoundingRecord[],
  now: () => number,
  preferences: SoundingsPreferences,
  pendingHumanEdits?: ReadonlyMap<string, SoundingHumanEditDiff>,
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
      let validationBanner: string | undefined;
      const scrollStartByCard = new Map<string, number>();
      let lastVisibleCount = 8;
      let cachedLines: string[] | undefined;
      let cachedWidth: number | undefined;
      let cachedRows: number | undefined;

      function orderedOptionsForCard(card: SoundingRecord): SoundingOption[] {
        return getOrderedDisplayOptions(card);
      }

      function cardHasDetails(card: SoundingRecord | undefined): boolean {
        if (!card) return false;
        return Boolean(
          card.context ||
            card.confidence ||
            card.ifWrong ||
            card.reversalPlan ||
            card.options.some((o) => Boolean(o.preview)) ||
            card.amendmentDiff?.removedOptionIds.length,
        );
      }

      const stagedDispositions = new Map<string, TrayDisposition>();
      const stagedNotes = new Map<string, string>();
      const multiSelectedByCard = new Map<string, Set<string>>();
      const multiCustomLabelByCard = new Map<string, string>();
      const multiTouchedByCard = new Set<string>();
      const multiPendingEmptyConfirm = new Set<string>();
      const multiPreSToggle = new Map<string, Set<string>>();
      const multiPreAToggle = new Map<string, Set<string>>();

      for (const card of groupedCards) {
        if (!card.allowMultiple) continue;
        const amendDiff = card.amendmentDiff;
        const scopeChanged = Boolean(
          amendDiff && (amendDiff.questionChanged || amendDiff.contextChanged),
        );
        if (card.status === "nisi") {
          multiSelectedByCard.set(
            card.id,
            new Set(card.chosenOptionIds ?? card.reversibleDefaultIds ?? []),
          );
          if (card.customAnswerLabel) {
            multiCustomLabelByCard.set(card.id, card.customAnswerLabel);
          }
        } else if (amendDiff && !scopeChanged) {
          multiSelectedByCard.set(card.id, new Set(amendDiff.unchangedApprovedIds));
        } else {
          multiSelectedByCard.set(card.id, new Set());
        }
      }

      function choiceCountForCard(card: SoundingRecord): number {
        return orderedOptionsForCard(card).length + (card.allowOther !== false ? 1 : 0);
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
        validationBanner = undefined;
        const card = groupedCards[currentTab];
        if (!card) {
          optionIndex = 0;
          return;
        }
        const ordered = orderedOptionsForCard(card);
        const staged = stagedDispositions.get(card.id);
        if (
          staged &&
          (staged.action === "answer" || staged.action === "override") &&
          staged.isCustomAnswer &&
          card.allowOther !== false &&
          !card.allowMultiple
        ) {
          optionIndex = ordered.length;
          return;
        }
        const targetId =
          staged && (staged.action === "answer" || staged.action === "override")
            ? (staged.optionId ?? staged.optionIds?.[0])
            : (card.chosenOptionId ??
                card.chosenOptionIds?.[0] ??
                card.recommendedId ??
                card.recommendedIds?.[0]);
        const found = targetId ? ordered.findIndex((o) => o.id === targetId) : -1;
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
        const editDiff = pendingHumanEdits?.get(card.id);
        if (card.allowMultiple) {
          const selected = multiSelectedByCard.get(card.id) ?? new Set<string>();
          selected.add(SOUNDINGS_CUSTOM_OPTION_ID);
          multiSelectedByCard.set(card.id, selected);
          multiCustomLabelByCard.set(card.id, customLabel);
          multiTouchedByCard.add(card.id);
          multiPendingEmptyConfirm.delete(card.id);
          validationBanner = undefined;
          refresh();
          return;
        }
        stagedDispositions.set(card.id, {
          soundingId: card.id,
          action: card.status === "nisi" ? "override" : "answer",
          optionId: SOUNDINGS_CUSTOM_OPTION_ID,
          optionLabel: customLabel,
          isCustomAnswer: true,
          ...(editDiff !== undefined ? { humanEditDiff: editDiff } : {}),
        });
        advanceTab();
      }

      function stageOptionForCard(card: SoundingRecord, optIndex: number): void {
        const ordered = orderedOptionsForCard(card);
        const opt = ordered[optIndex];
        if (!opt) return;
        const editDiff = pendingHumanEdits?.get(card.id);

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
              ...(editDiff !== undefined ? { humanEditDiff: editDiff } : {}),
            });
          }
        } else {
          stagedDispositions.set(card.id, {
            soundingId: card.id,
            action: "answer",
            optionId: opt.id,
            optionLabel: opt.label,
            ...(editDiff !== undefined ? { humanEditDiff: editDiff } : {}),
          });
        }
        advanceTab();
      }

      function toggleableOptionIdsForCard(card: SoundingRecord): string[] {
        const completed = new Set(card.completedIds ?? []);
        return orderedOptionsForCard(card)
          .filter((o) => !completed.has(o.id))
          .map((o) => o.id);
      }

      function recommendedBatchIdsForCard(card: SoundingRecord): string[] {
        const toggleable = new Set(toggleableOptionIdsForCard(card));
        const raw =
          card.recommendedIds && card.recommendedIds.length > 0
            ? card.recommendedIds
            : card.recommendedId
              ? [card.recommendedId]
              : card.reversible && card.reversibleDefaultIds?.length
                ? card.reversibleDefaultIds
                : [];
        return raw.filter((id) => toggleable.has(id));
      }

      function toggleMultiOption(card: SoundingRecord, optId: string): void {
        const selected = multiSelectedByCard.get(card.id) ?? new Set<string>();
        if (selected.has(optId)) {
          selected.delete(optId);
        } else {
          selected.add(optId);
        }
        multiSelectedByCard.set(card.id, selected);
        multiPreSToggle.delete(card.id);
        multiPreAToggle.delete(card.id);
        multiTouchedByCard.add(card.id);
        multiPendingEmptyConfirm.delete(card.id);
        validationBanner = undefined;
        refresh();
      }

      function toggleMultiBatch(
        card: SoundingRecord,
        targetIds: readonly string[],
        mode: "s" | "a",
      ): void {
        if (targetIds.length === 0) return;
        const selected = multiSelectedByCard.get(card.id) ?? new Set<string>();
        const snapMap = mode === "s" ? multiPreSToggle : multiPreAToggle;
        const otherMap = mode === "s" ? multiPreAToggle : multiPreSToggle;
        const prevSnap = snapMap.get(card.id);
        const targetActive =
          prevSnap !== undefined ||
          (targetIds.every((id) => selected.has(id)) && selected.size === targetIds.length);

        if (targetActive && prevSnap !== undefined) {
          multiSelectedByCard.set(card.id, new Set(prevSnap));
          snapMap.delete(card.id);
        } else if (targetActive) {
          for (const id of targetIds) selected.delete(id);
          multiSelectedByCard.set(card.id, selected);
          snapMap.delete(card.id);
        } else {
          snapMap.set(card.id, new Set(selected));
          otherMap.delete(card.id);
          for (const id of targetIds) selected.add(id);
          multiSelectedByCard.set(card.id, selected);
        }
        multiTouchedByCard.add(card.id);
        multiPendingEmptyConfirm.delete(card.id);
        validationBanner = undefined;
        refresh();
      }

      function stageMultiForCard(card: SoundingRecord): void {
        const selected = multiSelectedByCard.get(card.id) ?? new Set<string>();
        const effectiveMin = card.minSelections ?? (card.supersedesId ? 0 : 1);

        if (card.maxSelections !== undefined && selected.size > card.maxSelections) {
          validationBanner = `Select at most ${card.maxSelections} option(s).`;
          refresh();
          return;
        }
        if (selected.size === 0) {
          if (effectiveMin > 0) {
            const recIds = recommendedBatchIdsForCard(card);
            validationBanner = `Select at least ${effectiveMin} option(s)${recIds.length > 0 ? " (or press s for recommended)" : ""}.`;
            refresh();
            return;
          }
          if (
            preferences.confirmEmptyMultiSelect &&
            !multiTouchedByCard.has(card.id) &&
            !multiPendingEmptyConfirm.has(card.id)
          ) {
            multiPendingEmptyConfirm.add(card.id);
            validationBanner =
              "You didn't select any option — was this intentional? Press Enter again to confirm empty.";
            refresh();
            return;
          }
        } else if (selected.size < effectiveMin) {
          validationBanner = `Select at least ${effectiveMin} option(s).`;
          refresh();
          return;
        }

        const canonicalIds: string[] = [];
        const canonicalLabels: string[] = [];
        for (const opt of card.options) {
          if (selected.has(opt.id)) {
            canonicalIds.push(opt.id);
            canonicalLabels.push(opt.label);
          }
        }
        const customLabel = multiCustomLabelByCard.get(card.id);
        const hasCustom = selected.has(SOUNDINGS_CUSTOM_OPTION_ID);
        if (hasCustom) {
          canonicalIds.push(SOUNDINGS_CUSTOM_OPTION_ID);
          canonicalLabels.push(customLabel ?? "Other");
        }

        const editDiff = pendingHumanEdits?.get(card.id);
        if (card.status === "nisi" && equalSetsArray(selected, card.chosenOptionIds ?? [])) {
          stagedDispositions.set(card.id, {
            soundingId: card.id,
            action: "ratify",
          });
        } else {
          stagedDispositions.set(card.id, {
            soundingId: card.id,
            action: card.status === "nisi" ? "override" : "answer",
            optionIds: canonicalIds,
            optionLabels: canonicalLabels,
            ...(hasCustom && customLabel !== undefined
              ? { customAnswerLabel: customLabel, isCustomAnswer: true }
              : {}),
            ...(multiPendingEmptyConfirm.has(card.id) ? { allowEmptyOverride: true } : {}),
            ...(editDiff !== undefined ? { humanEditDiff: editDiff } : {}),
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
        optionIndex = orderedOptionsForCard(card).length;
        editorMode = "other";
        const staged = stagedDispositions.get(card.id);
        const existingCustom = card.allowMultiple
          ? (multiCustomLabelByCard.get(card.id) ?? "")
          : staged &&
              (staged.action === "answer" || staged.action === "override") &&
              staged.isCustomAnswer
            ? (staged.optionLabel ?? "")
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
        const ordered = orderedOptionsForCard(card);
        const completedSet = new Set(card.completedIds ?? []);
        const allowOther = card.allowOther !== false;
        const enableNote = card.enableNote !== false;
        const choiceTotal = choiceCountForCard(card);
        const maxIdx = card.allowMultiple ? choiceTotal : Math.max(0, choiceTotal - 1);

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
        if (matchesKey(data, Key.pageUp)) {
          const step = Math.max(3, lastVisibleCount - 1);
          optionIndex = Math.max(0, optionIndex - step);
          refresh();
          return;
        }
        if (matchesKey(data, Key.pageDown)) {
          const step = Math.max(3, lastVisibleCount - 1);
          optionIndex = Math.min(maxIdx, optionIndex + step);
          refresh();
          return;
        }
        if (matchesKey(data, Key.home)) {
          optionIndex = 0;
          refresh();
          return;
        }
        if (matchesKey(data, Key.end)) {
          optionIndex = maxIdx;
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

        const commitIfSingleCard = (): void => {
          if (groupedCards.length === 1 && stagedDispositions.has(card.id)) {
            const dispositions = collectDispositions();
            if (dispositions.length > 0) {
              done({ submitted: true, dispositions });
            }
          }
        };

        if (card.allowMultiple) {
          if (data === " ") {
            if (optionIndex === choiceTotal) {
              stageMultiForCard(card);
              commitIfSingleCard();
              return;
            }
            if (allowOther && optionIndex === ordered.length) {
              const selected = multiSelectedByCard.get(card.id) ?? new Set<string>();
              if (selected.has(SOUNDINGS_CUSTOM_OPTION_ID)) {
                toggleMultiOption(card, SOUNDINGS_CUSTOM_OPTION_ID);
              } else {
                openOtherEditor(card);
              }
              return;
            }
            const opt = ordered[optionIndex];
            if (opt && !completedSet.has(opt.id)) {
              toggleMultiOption(card, opt.id);
            }
            return;
          }

          if (matchesKey(data, "s")) {
            const recIds = recommendedBatchIdsForCard(card);
            if (recIds.length > 0) {
              const capped =
                card.maxSelections !== undefined
                  ? recIds.slice(0, card.maxSelections)
                  : recIds;
              toggleMultiBatch(card, capped, "s");
            }
            return;
          }

          if (matchesKey(data, "a")) {
            const toggleable = toggleableOptionIdsForCard(card);
            if (
              card.maxSelections === undefined ||
              toggleable.length <= card.maxSelections
            ) {
              toggleMultiBatch(card, toggleable, "a");
            }
            return;
          }

          if (data.length === 1 && data >= "1" && data <= "9") {
            const idx = Number.parseInt(data, 10) - 1;
            const opt = ordered[idx];
            if (opt && !completedSet.has(opt.id)) {
              optionIndex = idx;
              toggleMultiOption(card, opt.id);
            }
            return;
          }

          if (matchesKey(data, Key.enter)) {
            if (optionIndex === choiceTotal) {
              stageMultiForCard(card);
              commitIfSingleCard();
              return;
            }
            if (
              allowOther &&
              optionIndex === ordered.length &&
              !(multiSelectedByCard.get(card.id)?.has(SOUNDINGS_CUSTOM_OPTION_ID)) &&
              (multiSelectedByCard.get(card.id)?.size ?? 0) === 0
            ) {
              openOtherEditor(card);
              return;
            }
            stageMultiForCard(card);
            return;
          }
          return;
        }

        if (matchesKey(data, Key.enter)) {
          if (allowOther && optionIndex === ordered.length) {
            openOtherEditor(card);
            return;
          }
          stageOptionForCard(card, optionIndex);
          return;
        }

        if (data.length === 1 && data >= "1" && data <= "9") {
          const idx = Number.parseInt(data, 10) - 1;
          if (idx < ordered.length) {
            optionIndex = idx;
            stageOptionForCard(card, idx);
          }
        }
      }

      function render(width: number): string[] {
        const termRows = tui.terminal?.rows;
        if (cachedLines && cachedWidth === width && cachedRows === termRows) {
          return cachedLines;
        }
        const renderWidth = Math.max(1, width);
        const topLines: string[] = [];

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
        const groupSummary = hasMultipleGroups
          ? ` · ${groups.map((g) => `${g.items.length} ${g.label}`).join(", ")}`
          : "";
        addWrappedWithPrefixTo(
          topLines,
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
        addWrappedWithPrefixTo(topLines, " ", tabParts.join(" "));
        topLines.push("");

        if (currentTab === groupedCards.length) {
          const lines = [...topLines];
          addWrappedWithPrefixTo(lines, " ", theme.fg("accent", theme.bold("Batch Review Summary")));
          lines.push("");
          let summaryIdx = 0;
          for (const group of groups) {
            if (hasMultipleGroups || group.kind !== "worker") {
              addWrappedWithPrefixTo(
                lines,
                " ",
                theme.fg("accent", `── ${group.label} (${group.items.length}) ──`),
              );
            }
            for (const c of group.items) {
              summaryIdx++;
              const disp = stagedDispositions.get(c.id);
              const note = effectiveNoteForCard(c).value;
              const summary = summarizeStagedAction(c, disp, note);
              addWrappedWithPrefixTo(
                lines,
                " ",
                theme.fg("muted", `#${summaryIdx} [${c.status}] `) +
                  theme.fg("text", c.question),
              );
              addWrappedWithPrefixTo(
                lines,
                "    ",
                theme.fg(disp ? "success" : "dim", summary),
              );
            }
          }
          lines.push("");
          if (submitCount > 0) {
            addWrappedWithPrefixTo(
              lines,
              " ",
              theme.fg("success", `Press Enter to commit ${submitCount} disposition(s)`),
            );
          } else {
            addWrappedWithPrefixTo(
              lines,
              " ",
              theme.fg("dim", "No staged dispositions yet. Tab back to pick/ratify, or Esc to close."),
            );
          }
          lines.push("");
          addWrappedWithPrefixTo(
            lines,
            " ",
            theme.fg("dim", "Tab/←→ navigate · Enter commit batch · Esc close"),
          );
          lines.push(theme.fg("accent", "─".repeat(renderWidth)));
          cachedLines = lines;
          cachedWidth = width;
          cachedRows = termRows;
          return lines;
        }

        const card = groupedCards[currentTab]!;
        const ordered = orderedOptionsForCard(card);
        const completedSet = new Set(card.completedIds ?? []);
        const amendDiff = card.amendmentDiff;
        const scopeChanged = Boolean(
          amendDiff && (amendDiff.questionChanged || amendDiff.contextChanged),
        );
        const patchedMap = new Map(
          (amendDiff?.patchedOptions ?? []).map((p) => [p.id, p]),
        );
        const addedSet = new Set(amendDiff?.addedOptionIds ?? []);
        const unchangedSet = new Set(
          !scopeChanged && amendDiff ? amendDiff.unchangedApprovedIds : [],
        );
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
        const nisiDisplay = formatRecordChoiceLabel(card) ?? "(none)";
        const statusBadge =
          card.status === "nisi"
            ? `PROVISIONAL (nisi) — "${nisiDisplay}" (${ageText})`
            : card.reversible
              ? `PENDING (reversible)${askedToken}`
              : `PENDING (irreversible — explicit choice required)${askedToken}`;
        const lineageSuffix = [
          card.petname,
          card.supersedesId ? `amends ${card.supersedesId} rev ${card.revision ?? 2}` : undefined,
          card.id,
        ]
          .filter(Boolean)
          .join(" · ");
        addWrappedWithPrefixTo(
          topLines,
          " ",
          theme.fg("accent", `[${originLabel}] `) +
            theme.fg(card.status === "nisi" ? "warning" : "muted", statusBadge) +
            theme.fg("dim", ` · ${lineageSuffix}`),
        );
        if (showDetails && card.reversalPlan) {
          addWrappedWithPrefixTo(
            topLines,
            " ",
            theme.fg("dim", `Reversal plan: ${card.reversalPlan}`),
          );
        }
        if (scopeChanged && amendDiff) {
          addWrappedWithPrefixTo(
            topLines,
            " ",
            theme.fg("warning", "! QUESTION / CONTEXT CHANGED — prior checks reset to [ ]"),
          );
        }
        topLines.push("");

        addWrappedWithPrefixTo(topLines, " ", theme.fg("text", theme.bold(card.question)));
        const recIdxInOptions = card.recommendedId
          ? ordered.findIndex((o) => o.id === card.recommendedId)
          : -1;
        const recOption = recIdxInOptions >= 0 ? ordered[recIdxInOptions] : undefined;
        const recBatch = recommendedBatchIdsForCard(card);
        if (recOption || (card.allowMultiple && recBatch.length > 0) || card.rationale) {
          const recLead = recOption
            ? `Recommend ${recIdxInOptions + 1}. ${recOption.label}`
            : card.allowMultiple && recBatch.length > 0
              ? `Recommend [${recBatch.join(", ")}]`
              : "Recommendation";
          const ratSuffix = card.rationale
            ? ` — ${truncateWords(card.rationale, 18, 110)}`
            : "";
          addWrappedWithPrefixTo(topLines, " ", theme.fg("accent", recLead) + theme.fg("muted", ratSuffix));
        }
        if (showDetails) {
          if (card.confidence) {
            addWrappedWithPrefixTo(
              topLines,
              " ",
              theme.fg("dim", `Confidence: ${truncateWords(card.confidence, 18, 110)}`),
            );
          }
          if (card.ifWrong) {
            addWrappedWithPrefixTo(
              topLines,
              " ",
              theme.fg("dim", `If wrong: ${truncateWords(card.ifWrong, 18, 110)}`),
            );
          }
          if (card.context) {
            addWrappedWithPrefixTo(topLines, " ", theme.fg("muted", `Context: ${card.context}`));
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

        const choiceBlocks: string[][] = [];
        const multiSet = multiSelectedByCard.get(card.id) ?? new Set<string>();
        for (let i = 0; i < ordered.length; i++) {
          const opt = ordered[i]!;
          const blk: string[] = [];
          const selected = i === optionIndex;
          const isCompleted = completedSet.has(opt.id);
          const prefix = selected ? theme.fg("accent", "> ") : "  ";
          const tags: string[] = [];
          if (opt.id === card.recommendedId || card.recommendedIds?.includes(opt.id)) {
            tags.push("recommended");
          }
          if (
            card.status === "nisi" &&
            (opt.id === card.chosenOptionId || card.chosenOptionIds?.includes(opt.id))
          ) {
            tags.push("current nisi default");
          }
          if (isCompleted) tags.push("completed · prior");
          else if (addedSet.has(opt.id)) tags.push("NEW");
          else if (patchedMap.has(opt.id)) tags.push("CHANGED -> forced unchecked");
          else if (unchangedSet.has(opt.id)) tags.push("unchanged · prior approved");
          const tagSuffix = tags.length > 0 ? theme.fg("dim", ` [${tags.join(", ")}]`) : "";
          const checkBox = card.allowMultiple
            ? isCompleted
              ? "✓  "
              : multiSet.has(opt.id)
                ? "[x] "
                : "[ ] "
            : "";
          const optLabel = card.randomizeOptions ? stripNumericPrefix(opt.label) : opt.label;
          addWrappedWithPrefixTo(
            blk,
            prefix,
            theme.fg(isCompleted ? "dim" : selected ? "accent" : "text", `${checkBox}${i + 1}. ${optLabel}`) + tagSuffix,
          );
          if (opt.description) {
            addWrappedWithPrefixTo(blk, "     ", theme.fg("muted", opt.description));
          }
          if (showDetails && opt.preview) {
            addWrappedWithPrefixTo(blk, "     ", theme.fg("dim", `Preview: ${opt.preview}`));
          }
          choiceBlocks.push(blk);
        }

        if (card.allowOther !== false) {
          const blk: string[] = [];
          const otherSelected = optionIndex === ordered.length;
          const otherPrefix = otherSelected ? theme.fg("accent", "> ") : "  ";
          const customLabel = multiCustomLabelByCard.get(card.id);
          const otherBox = card.allowMultiple
            ? multiSet.has(SOUNDINGS_CUSTOM_OPTION_ID)
              ? "[x] "
              : "[ ] "
            : "";
          const otherText =
            card.allowMultiple && multiSet.has(SOUNDINGS_CUSTOM_OPTION_ID) && customLabel
              ? `0. Other: "${customLabel}"`
              : "0. Other — write custom response";
          addWrappedWithPrefixTo(
            blk,
            otherPrefix,
            theme.fg(
              otherSelected || editorMode === "other" ? "accent" : "text",
              `${otherBox}${otherText}`,
            ),
          );
          choiceBlocks.push(blk);
        }

        const bottomLines: string[] = [];
        const choiceTotal = choiceBlocks.length;
        if (card.allowMultiple) {
          bottomLines.push("");
          const submitFocused = optionIndex === choiceTotal;
          const submitPrefix = submitFocused ? theme.fg("accent", "> ") : "  ";
          const submitColor = submitFocused
            ? "accent"
            : multiSet.size > 0
              ? "success"
              : "muted";
          const actionText =
            groupedCards.length === 1
              ? `[ ✓ Submit selection (${multiSet.size} checked) ]`
              : `[ ✓ Stage card #${currentTab + 1} (${multiSet.size} checked) -> Next ]`;
          addWrappedWithPrefixTo(bottomLines, submitPrefix, theme.fg(submitColor, actionText));
        }

        if (staged) {
          bottomLines.push("");
          addWrappedWithPrefixTo(
            bottomLines,
            " ",
            theme.fg("success", `Staged: ${summarizeStagedAction(card, staged, stagedNote)}`),
          );
        } else if (stagedNote) {
          bottomLines.push("");
          addWrappedWithPrefixTo(bottomLines, " ", theme.fg("muted", `Note: ${stagedNote}`));
        }

        if (validationBanner) {
          bottomLines.push("");
          addWrappedWithPrefixTo(bottomLines, " ", theme.fg("warning", validationBanner));
        }

        if (editorMode === "note") {
          bottomLines.push("");
          addWrappedWithPrefixTo(bottomLines, " ", theme.fg("muted", "Note (Enter saves, Esc closes):"));
          for (const line of editor.render(Math.max(1, renderWidth - 2))) {
            bottomLines.push(` ${line}`);
          }
        } else if (editorMode === "other") {
          bottomLines.push("");
          addWrappedWithPrefixTo(
            bottomLines,
            " ",
            theme.fg("muted", "Custom response (Enter stages, Esc back):"),
          );
          for (const line of editor.render(Math.max(1, renderWidth - 2))) {
            bottomLines.push(` ${line}`);
          }
        }

        bottomLines.push("");
        const cardHelpParts = card.allowMultiple
          ? ["Tab/←→ cards", "↑↓ option", "Space/1-9 toggle"]
          : ["Tab/←→ cards", "↑↓ option"];
        if (card.allowMultiple && recommendedBatchIdsForCard(card).length > 0) {
          cardHelpParts.push("s recommended");
        }
        if (
          card.allowMultiple &&
          (card.maxSelections === undefined ||
            toggleableOptionIdsForCard(card).length <= card.maxSelections)
        ) {
          cardHelpParts.push("a all");
        }
        if (card.status === "nisi") cardHelpParts.push("r ratify");
        if (card.allowOther !== false) cardHelpParts.push("0/o other");
        cardHelpParts.push(
          card.allowMultiple
            ? groupedCards.length === 1
              ? "Enter stage/submit"
              : "Enter stage batch"
            : card.status === "nisi"
              ? "Enter pick/override"
              : "Enter answer",
        );
        if (card.enableNote !== false) cardHelpParts.push("n note");
        if (cardHasDetails(card)) {
          cardHelpParts.push(showDetails ? "? less" : "? details");
        }
        cardHelpParts.push("x cancel", "Esc close");
        const help =
          editorMode === "note"
            ? "Enter save note · Esc back"
            : editorMode === "other"
              ? "Enter stage custom response · Esc back"
              : cardHelpParts.join(" · ");
        addWrappedWithPrefixTo(bottomLines, " ", theme.fg("dim", help));
        bottomLines.push(theme.fg("accent", "─".repeat(renderWidth)));

        const vp = renderBoundedViewport({
          termRows,
          maxWidth: renderWidth,
          topLines,
          choiceBlocks,
          bottomLines,
          focusedChoiceIdx: Math.min(optionIndex, Math.max(0, choiceBlocks.length - 1)),
          prevScrollStart: scrollStartByCard.get(card.id) ?? 0,
          totalOptionCount: ordered.length,
          ...(card.allowMultiple ? { checkedCount: multiSet.size } : {}),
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

        scrollStartByCard.set(card.id, vp.scrollStart);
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
    if (card.allowMultiple) {
      const selected = new Set<string>(
        card.status === "nisi"
          ? (card.chosenOptionIds ?? card.reversibleDefaultIds ?? [])
          : !card.amendmentDiff?.questionChanged && !card.amendmentDiff?.contextChanged
            ? (card.amendmentDiff?.unchangedApprovedIds ?? [])
            : [],
      );
      let customLabel = card.customAnswerLabel ?? "";
      while (true) {
        const items: string[] = [];
        if (card.status === "nisi") {
          items.push(`Ratify default: ${formatRecordChoiceLabel(card) ?? "(none)"}`);
        }
        items.push("Done — stage checked items");
        const completed = new Set(card.completedIds ?? []);
        const opts = getOrderedDisplayOptions(card).filter((o) => !completed.has(o.id));
        for (const o of opts) {
          items.push(`${selected.has(o.id) ? "[x]" : "[ ]"} ${o.label}`);
        }
        if (card.allowOther !== false) {
          items.push(
            `${selected.has(SOUNDINGS_CUSTOM_OPTION_ID) ? "[x]" : "[ ]"} 0. Other${customLabel ? `: ${customLabel}` : ""}`,
          );
        }
        items.push("Skip for now");
        const pick = await ctx.ui.select(`[${origin.label} · ${card.status}] ${card.question}`, items);
        if (!pick || pick === "Skip for now") break;
        if (card.status === "nisi" && pick.startsWith("Ratify default:")) {
          dispositions.push({ soundingId: card.id, action: "ratify" });
          break;
        }
        if (pick === "Done — stage checked items") {
          const orderedIds = card.options
            .filter((o) => selected.has(o.id))
            .map((o) => o.id);
          const orderedLabels = card.options
            .filter((o) => selected.has(o.id))
            .map((o) => o.label);
          if (selected.has(SOUNDINGS_CUSTOM_OPTION_ID)) {
            orderedIds.push(SOUNDINGS_CUSTOM_OPTION_ID);
            orderedLabels.push(customLabel || "Other");
          }
          dispositions.push({
            soundingId: card.id,
            action: card.status === "nisi" ? "override" : "answer",
            optionIds: orderedIds,
            optionLabels: orderedLabels,
            ...(selected.has(SOUNDINGS_CUSTOM_OPTION_ID) && customLabel
              ? { customAnswerLabel: customLabel, isCustomAnswer: true }
              : {}),
          });
          break;
        }
        if (pick.includes("0. Other")) {
          const input = await ctx.ui.input("Custom response:", customLabel);
          const trimmed = input?.trim();
          if (trimmed) {
            customLabel = trimmed;
            selected.add(SOUNDINGS_CUSTOM_OPTION_ID);
          } else {
            selected.delete(SOUNDINGS_CUSTOM_OPTION_ID);
          }
          continue;
        }
        const optIdx = items.indexOf(pick) - (card.status === "nisi" ? 2 : 1);
        const opt = optIdx >= 0 ? opts[optIdx] : undefined;
        if (opt) {
          if (selected.has(opt.id)) selected.delete(opt.id);
          else selected.add(opt.id);
        }
      }
      continue;
    }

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
  onlyIds?: ReadonlySet<string>;
  pendingHumanEdits?: ReadonlyMap<string, SoundingHumanEditDiff>;
}): Promise<ApplyDispositionsResult | null> {
  const { pi, ctx, store, now, presence, onlyIds, pendingHumanEdits } = params;
  const preferences = params.preferences ?? DEFAULT_SOUNDINGS_PREFERENCES;
  const sessionId = ctx.sessionManager?.getSessionId?.();
  const branchIds = getBranchEntryIds(ctx);
  const allRecords = store.listForBranch(sessionId, branchIds);
  const cards = allRecords.filter(
    (r) =>
      (r.status === "pending" || r.status === "nisi") &&
      (!onlyIds || onlyIds.has(r.id)),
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
      ? await runTuiTray(ctx, cards, now, preferences, pendingHumanEdits)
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
      "Open the sounding book: /soundings [status | list | amend <id> | revoke <id> | clear-resolved | prefs | watch on|off]",
    getArgumentCompletions: (prefix: string) => {
      const options = [
        { value: "status", label: "status — Show sounding book counts" },
        { value: "list", label: "list — List all soundings in workspace" },
        { value: "amend ", label: "amend <id|SND-*> — Amend an approved/active sounding scope" },
        { value: "revoke ", label: "revoke <id|SND-*> — Revoke an active/pending sounding" },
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
      const rawTrimmed = args.trim();
      const trimmed = rawTrimmed.toLowerCase();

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

      if (trimmed === "revoke" || trimmed.startsWith("revoke ")) {
        const rest = rawTrimmed.slice("revoke".length).trim();
        const spaceIdx = rest.search(/\s/);
        const targetId = spaceIdx === -1 ? rest : rest.slice(0, spaceIdx);
        const revokeNote = spaceIdx === -1 ? undefined : rest.slice(spaceIdx + 1).trim();
        if (!targetId) {
          sendReply("Usage: /soundings revoke <soundingId|SND-HANDLE> [note]", "warning");
          return;
        }
        const resolved = store.resolve(targetId);
        if (!resolved || !isRecordVisibleOnBranch(resolved, sessionId, branchIds)) {
          sendReply(`Sounding "${targetId}" not found on active workspace/branch.`, "warning");
          return;
        }
        try {
          const outcome = store.revoke(resolved.id, revokeNote);
          emitAnsweredEvent(
            pi,
            outcome.record,
            "cancelled",
            outcome.previousOptionId,
            now(),
            outcome.previousOptionIds !== undefined
              ? { previousOptionIds: outcome.previousOptionIds }
              : {},
          );
          refreshSoundingsStatusPill(ctx, store);
          emitBearingsContribution(pi, ctx, store, now());

          if (resolved.resolvedBy === "human" && typeof pi.sendMessage === "function") {
            const content = formatFollowUpNotification([
              {
                record: outcome.record,
                resolution: "cancelled",
                ...(outcome.previousOptionId !== undefined
                  ? { previousOptionId: outcome.previousOptionId }
                  : {}),
                ...(outcome.previousOptionIds !== undefined
                  ? { previousOptionIds: outcome.previousOptionIds }
                  : {}),
              },
            ]);
            pi.sendMessage(
              {
                customType: "pi-soundings:resolution",
                content,
                display: true,
                details: {
                  resolutions: [
                    {
                      soundingId: outcome.record.id,
                      resolution: "cancelled",
                      status: "cancelled",
                      ...(outcome.record.petname !== undefined
                        ? { petname: outcome.record.petname }
                        : {}),
                      previousOptionId: outcome.previousOptionId,
                      previousOptionIds: outcome.previousOptionIds,
                      note: outcome.record.note,
                    },
                  ],
                },
              },
              { deliverAs: "followUp", triggerTurn: true },
            );
          }

          sendReply(
            `[pi-soundings v${SOUNDINGS_VERSION}] Revoked ${outcome.record.id} -> cancelled.`,
            "info",
          );
        } catch (err) {
          sendReply(
            `[pi-soundings v${SOUNDINGS_VERSION}] ${err instanceof Error ? err.message : String(err)}`,
            "warning",
          );
        }
        return;
      }

      if (trimmed === "amend" || trimmed.startsWith("amend ")) {
        const targetId = rawTrimmed.slice("amend".length).trim();
        if (!targetId) {
          sendReply("Usage: /soundings amend <soundingId|SND-HANDLE>", "warning");
          return;
        }
        const resolved = store.resolve(targetId);
        if (!resolved || !isRecordVisibleOnBranch(resolved, sessionId, branchIds)) {
          sendReply(`Sounding "${targetId}" not found on active workspace/branch.`, "warning");
          return;
        }
        if (resolved.status === "superseded") {
          sendReply(
            `Sounding "${resolved.id}" is already superseded; amend "${resolved.supersededById ?? "latest"}" instead.`,
            "warning",
          );
          return;
        }
        if (!ctx.hasUI) {
          sendReply("Interactive UI required for /soundings amend (or use `soundings amend` CLI).", "warning");
          return;
        }

        const editedQ = await ctx.ui.input(
          `Amend question (${resolved.petname ?? resolved.id}):`,
          resolved.question,
        );
        if (editedQ === undefined) return;
        const nextQuestion = editedQ.trim() || resolved.question;

        const editedCtx = await ctx.ui.input(
          "Amend context/scope (leave blank to keep):",
          resolved.context ?? "",
        );
        if (editedCtx === undefined) return;
        const nextContext = editedCtx.trim()
          ? editedCtx.trim()
          : resolved.context;

        const qChanged = nextQuestion !== resolved.question;
        const cChanged = (nextContext ?? "") !== (resolved.context ?? "");
        const humanEditDiff: SoundingHumanEditDiff | undefined =
          qChanged || cChanged
            ? {
                ...(qChanged ? { previousQuestion: resolved.question, question: nextQuestion } : {}),
                ...(cChanged
                  ? { previousContext: resolved.context ?? "", context: nextContext ?? "" }
                  : {}),
                editedAt: now(),
              }
            : undefined;

        try {
          const draft = store.create({
            ...(sessionId !== undefined ? { sessionId } : {}),
            branchAnchorId: ctx.sessionManager?.getLeafId?.() ?? null,
            source: "command",
            requester: "soundings",
            originatorKind: "worker",
            ...(resolved.authoredBy !== undefined ? { authoredBy: resolved.authoredBy } : {}),
            ...(resolved.visibility !== undefined ? { visibility: resolved.visibility } : {}),
            amendsId: resolved.id,
            question: nextQuestion,
            ...(nextContext !== undefined ? { context: nextContext } : {}),
            options: resolved.options,
            ...(resolved.recommendedId !== undefined
              ? { recommendedId: resolved.recommendedId }
              : {}),
            ...(resolved.recommendedIds !== undefined
              ? { recommendedIds: resolved.recommendedIds }
              : {}),
            reversible: resolved.reversible,
            ...(resolved.allowMultiple !== undefined
              ? { allowMultiple: resolved.allowMultiple }
              : {}),
            ...(resolved.minSelections !== undefined
              ? { minSelections: resolved.minSelections }
              : {}),
            ...(resolved.maxSelections !== undefined
              ? { maxSelections: resolved.maxSelections }
              : {}),
            ...(resolved.allowOther !== undefined ? { allowOther: resolved.allowOther } : {}),
            ...(resolved.enableNote !== undefined ? { enableNote: resolved.enableNote } : {}),
            timeoutMs: resolved.timeoutMs,
          });
          emitAskedEvent(pi, draft, now());
          refreshSoundingsStatusPill(ctx, store);
          emitBearingsContribution(pi, ctx, store, now());

          const pendingEdits = humanEditDiff
            ? new Map([[draft.id, humanEditDiff]])
            : undefined;
          await openSoundingsTray({
            pi,
            ctx,
            store,
            now,
            preferences: prefs,
            onlyIds: new Set([draft.id]),
            ...(pendingEdits ? { pendingHumanEdits: pendingEdits } : {}),
            ...(presence ? { presence } : {}),
          });
        } catch (err) {
          sendReply(
            `[pi-soundings v${SOUNDINGS_VERSION}] ${err instanceof Error ? err.message : String(err)}`,
            "warning",
          );
        }
        return;
      }

      if (trimmed.length > 0) {
        sendReply(
          `[pi-soundings v${SOUNDINGS_VERSION}] Unknown subcommand "${args.trim()}". Use: /soundings [status | list | amend <id> | revoke <id> | clear-resolved | prefs | watch on|off]`,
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
