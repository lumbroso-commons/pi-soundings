import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resolveOriginator, resolveSoundingFromRecords } from "./store.ts";
import {
  SOUNDINGS_CUSTOM_OPTION_ID,
  SOUNDINGS_PROTOCOL_VERSION,
  type SoundingAmendmentDiff,
  type SoundingChosenOptionDetail,
  type SoundingHailUnansweredPolicy,
  type SoundingHumanEditDiff,
  type SoundingOption,
  type SoundingOriginatorKind,
  type SoundingRecord,
  type SoundingResolutionSummary,
  type SoundingResolutionVerb,
  type SoundingVisibility,
  type SoundingsAnsweredEvent,
  type SoundingsAskEvent,
  type SoundingsAskedEvent,
  type SoundingsDefaultedEvent,
  type SoundingsHailEvent,
  type SoundingsHailResult,
  type SoundingsLapsedEvent,
  type SoundingsQueryRequest,
} from "./types.ts";

export const SOUNDINGS_CONTEXT_MAX_CHARS = 1_000;
export const SOUNDINGS_OPTION_TEXT_MAX_CHARS = 500;
export const SOUNDINGS_MULTI_DETAILS_MAX_CHARS = 1_500;
export const SOUNDINGS_TRUNCATION_SUFFIX = "… [truncated]";

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readStringField(
  raw: Record<string, unknown>,
  camel: string,
  snake: string,
): string | undefined {
  const val =
    typeof raw[camel] === "string"
      ? (raw[camel] as string)
      : typeof raw[snake] === "string"
        ? (raw[snake] as string)
        : undefined;
  return val !== undefined && val.trim().length > 0 ? val.trim() : undefined;
}

function readBooleanField(
  raw: Record<string, unknown>,
  camel: string,
  snake: string,
): boolean | undefined {
  if (typeof raw[camel] === "boolean") return raw[camel] as boolean;
  if (typeof raw[snake] === "boolean") return raw[snake] as boolean;
  return undefined;
}

function readNumberField(
  raw: Record<string, unknown>,
  camel: string,
  snake: string,
): number | undefined {
  const val =
    typeof raw[camel] === "number"
      ? (raw[camel] as number)
      : typeof raw[snake] === "number"
        ? (raw[snake] as number)
        : undefined;
  return val !== undefined && Number.isFinite(val) ? val : undefined;
}

function readStringArrayField(
  raw: Record<string, unknown>,
  camel: string,
  snake: string,
): string[] | undefined {
  const val = Array.isArray(raw[camel])
    ? (raw[camel] as unknown[])
    : Array.isArray(raw[snake])
      ? (raw[snake] as unknown[])
      : undefined;
  if (!val) return undefined;
  const out: string[] = [];
  for (const item of val) {
    if (typeof item === "string" && item.trim().length > 0) {
      out.push(item.trim());
    }
  }
  return out;
}

export function clipScopeText(
  text: string,
  maxChars: number,
): { value: string; truncated: boolean } {
  if (text.length <= maxChars) {
    return { value: text, truncated: false };
  }
  if (maxChars <= SOUNDINGS_TRUNCATION_SUFFIX.length) {
    return {
      value: SOUNDINGS_TRUNCATION_SUFFIX.slice(0, Math.max(0, maxChars)),
      truncated: true,
    };
  }
  const body = text.slice(0, maxChars - SOUNDINGS_TRUNCATION_SUFFIX.length).trimEnd();
  return {
    value: `${body}${SOUNDINGS_TRUNCATION_SUFFIX}`,
    truncated: true,
  };
}

function allocateWaterFillBudgets(needs: readonly number[], totalBudget: number): number[] {
  const budgets = needs.map(() => 0);
  const active = needs
    .map((need, idx) => ({ idx, need }))
    .filter((item) => item.need > 0)
    .sort((a, b) => a.need - b.need);

  let remaining = Math.max(0, totalBudget);
  let left = active.length;
  for (const item of active) {
    const share = Math.floor(remaining / left);
    const alloc = Math.min(item.need, share);
    budgets[item.idx] = alloc;
    remaining -= alloc;
    left--;
  }
  return budgets;
}

export function buildChosenOptionDetails(
  record: SoundingRecord,
  chosenIds: readonly string[],
  maxTotalChars = SOUNDINGS_MULTI_DETAILS_MAX_CHARS,
): { details: SoundingChosenOptionDetail[]; truncated: boolean } {
  const optMap = new Map(record.options.map((o) => [o.id, o]));
  const rawItems = chosenIds.map((id) => {
    if (id === SOUNDINGS_CUSTOM_OPTION_ID) {
      return {
        id,
        label: record.customAnswerLabel ?? "Other",
        description: undefined as string | undefined,
        preview: undefined as string | undefined,
      };
    }
    const opt = optMap.get(id);
    return {
      id,
      label: opt?.label ?? id,
      description: opt?.description,
      preview: opt?.preview,
    };
  });

  // Always preserve every selected option's { id, label }
  let baseLabelChars = 0;
  for (const item of rawItems) {
    baseLabelChars += item.id.length + item.label.length;
  }

  const remainingProseBudget = Math.max(0, maxTotalChars - baseLabelChars);
  const proseNeeds = rawItems.map(
    (item) => (item.description?.length ?? 0) + (item.preview?.length ?? 0),
  );
  const itemBudgets = allocateWaterFillBudgets(proseNeeds, remainingProseBudget);

  let truncated = false;
  const details: SoundingChosenOptionDetail[] = rawItems.map((item, idx) => {
    const itemBudget = itemBudgets[idx] ?? 0;
    const descLen = item.description?.length ?? 0;
    const prevLen = item.preview?.length ?? 0;
    const [descBudget = 0, prevBudget = 0] = allocateWaterFillBudgets(
      [descLen, prevLen],
      itemBudget,
    );

    let description: string | undefined;
    if (item.description !== undefined && item.description.length > 0) {
      if (descBudget >= item.description.length) {
        description = item.description;
      } else if (descBudget >= SOUNDINGS_TRUNCATION_SUFFIX.length) {
        const clipped = clipScopeText(item.description, descBudget);
        description = clipped.value;
        truncated = true;
      } else {
        truncated = true;
      }
    }

    let preview: string | undefined;
    if (item.preview !== undefined && item.preview.length > 0) {
      if (prevBudget >= item.preview.length) {
        preview = item.preview;
      } else if (prevBudget >= SOUNDINGS_TRUNCATION_SUFFIX.length) {
        const clipped = clipScopeText(item.preview, prevBudget);
        preview = clipped.value;
        truncated = true;
      } else {
        truncated = true;
      }
    }

    return {
      id: item.id,
      label: item.label,
      ...(description !== undefined ? { description } : {}),
      ...(preview !== undefined ? { preview } : {}),
    };
  });

  return { details, truncated };
}

export function parseAskEvent(raw: unknown): SoundingsAskEvent | null {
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
      ...(item.anchor === "top" || item.anchor === "bottom"
        ? { anchor: item.anchor }
        : {}),
    });
  }

  const rawRecommendedId = readStringField(raw, "recommendedId", "recommended_id");
  const recommendedId =
    rawRecommendedId !== undefined && seenIds.has(rawRecommendedId)
      ? rawRecommendedId
      : undefined;

  const rawRecommendedIds = readStringArrayField(raw, "recommendedIds", "recommended_ids");
  const recommendedIds = rawRecommendedIds?.filter((id) => seenIds.has(id));

  const rawReversibleDefaultId = readStringField(
    raw,
    "reversibleDefaultId",
    "reversible_default_id",
  );
  const reversibleDefaultId =
    rawReversibleDefaultId !== undefined &&
    raw.reversible === true &&
    seenIds.has(rawReversibleDefaultId)
      ? rawReversibleDefaultId
      : undefined;

  const rawReversibleDefaultIds = readStringArrayField(
    raw,
    "reversibleDefaultIds",
    "reversible_default_ids",
  );
  let reversibleDefaultIds: string[] | undefined;
  if (raw.reversible === true && rawReversibleDefaultIds !== undefined) {
    if (rawReversibleDefaultIds.length === 0) {
      reversibleDefaultIds = [];
    } else {
      const validDefaults = rawReversibleDefaultIds.filter((id) => seenIds.has(id));
      if (validDefaults.length > 0) {
        reversibleDefaultIds = validDefaults;
      }
    }
  }

  const reversalPlan = readStringField(raw, "reversalPlan", "reversal_plan");
  const timeoutMs = readNumberField(raw, "timeoutMs", "timeout_ms");
  const allowOther = readBooleanField(raw, "allowOther", "allow_other");
  const enableNote = readBooleanField(raw, "enableNote", "enable_note");
  const enableDefer = readBooleanField(raw, "enableDefer", "enable_defer");
  const allowMultiple =
    readBooleanField(raw, "allowMultiple", "allow_multiple") ??
    readBooleanField(raw, "multiSelect", "multi_select");
  const minSelections = readNumberField(raw, "minSelections", "min_selections");
  const maxSelections = readNumberField(raw, "maxSelections", "max_selections");
  const randomizeOptions = readBooleanField(raw, "randomizeOptions", "randomize_options");

  const petname = typeof raw.petname === "string" && raw.petname.trim().length > 0
    ? raw.petname.trim()
    : undefined;
  const amendsId =
    readStringField(raw, "amendsId", "amends_id") ??
    readStringField(raw, "supersedesId", "supersedes_id");
  const completedIds = readStringArrayField(raw, "completedIds", "completed_ids");

  const rationale = typeof raw.rationale === "string" && raw.rationale.trim().length > 0
    ? raw.rationale.trim()
    : undefined;
  const confidence = typeof raw.confidence === "string" && raw.confidence.trim().length > 0
    ? raw.confidence.trim()
    : undefined;
  const ifWrong = readStringField(raw, "ifWrong", "if_wrong");

  const rawOriginatorKind = readStringField(raw, "originatorKind", "originator_kind");
  const rawOriginatorRole = readStringField(raw, "originatorRole", "originator_role");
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

  const rawOriginatorLabel = readStringField(raw, "originatorLabel", "originator_label");
  const originatorLabel =
    rawOriginatorLabel !== undefined
      ? rawOriginatorLabel
      : rawOriginatorRole && rawOriginatorRole.toLowerCase() === "magistrate"
        ? `Magistrate · ${raw.source}`
        : undefined;

  const authoredBy = readStringField(raw, "authoredBy", "authored_by");
  const authoredModel = readStringField(raw, "authoredModel", "authored_model");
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
    ...(petname !== undefined ? { petname } : {}),
    ...(amendsId !== undefined ? { amendsId } : {}),
    ...(completedIds !== undefined ? { completedIds } : {}),
    question: raw.question,
    ...(typeof raw.context === "string" ? { context: raw.context } : {}),
    options,
    ...(recommendedId !== undefined ? { recommendedId } : {}),
    ...(recommendedIds && recommendedIds.length > 0 ? { recommendedIds } : {}),
    ...(rationale !== undefined ? { rationale } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(ifWrong !== undefined ? { ifWrong } : {}),
    reversible: raw.reversible === true,
    ...(reversibleDefaultId !== undefined ? { reversibleDefaultId } : {}),
    ...(reversibleDefaultIds !== undefined
      ? { reversibleDefaultIds }
      : {}),
    ...(reversalPlan !== undefined ? { reversalPlan } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(allowOther !== undefined ? { allowOther } : {}),
    ...(enableNote !== undefined ? { enableNote } : {}),
    ...(enableDefer !== undefined ? { enableDefer } : {}),
    ...(allowMultiple !== undefined ? { allowMultiple } : {}),
    ...(minSelections !== undefined ? { minSelections } : {}),
    ...(maxSelections !== undefined ? { maxSelections } : {}),
    ...(randomizeOptions !== undefined ? { randomizeOptions } : {}),
    ...(isRecordObject(raw.metadata) ? { metadata: raw.metadata } : {}),
  };
}

export function toResolutionSummary(record: SoundingRecord): SoundingResolutionSummary {
  const origin = resolveOriginator(record);

  if (record.status === "superseded") {
    return {
      soundingId: record.id,
      question: "[superseded — verify supersededById]",
      originatorKind: origin.kind,
      originatorLabel: origin.label,
      ...(record.authoredBy !== undefined ? { authoredBy: record.authoredBy } : {}),
      ...(record.authoredModel !== undefined ? { authoredModel: record.authoredModel } : {}),
      ...(record.visibility !== undefined ? { visibility: record.visibility } : {}),
      ...(record.petname !== undefined ? { petname: record.petname } : {}),
      ...(record.revision !== undefined ? { revision: record.revision } : {}),
      status: "superseded",
      ...(record.supersededById !== undefined ? { supersededById: record.supersededById } : {}),
      reversible: record.reversible,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  let scopeTruncated = false;
  let clippedContext: string | undefined;
  if (record.context !== undefined && record.context.length > 0) {
    const res = clipScopeText(record.context, SOUNDINGS_CONTEXT_MAX_CHARS);
    clippedContext = res.value;
    if (res.truncated) scopeTruncated = true;
  }

  const isMulti = record.allowMultiple === true || record.chosenOptionIds !== undefined;

  let chosenOptionDescription: string | undefined;
  let chosenOptionPreview: string | undefined;
  let chosenOptionDetails: SoundingChosenOptionDetail[] | undefined;

  if (isMulti) {
    const selectedIds = record.chosenOptionIds ?? [];
    if (selectedIds.length > 0) {
      const built = buildChosenOptionDetails(record, selectedIds);
      chosenOptionDetails = built.details;
      if (built.truncated) scopeTruncated = true;
    }
  } else if (record.chosenOptionId !== undefined) {
    const matched = record.options.find((o) => o.id === record.chosenOptionId);
    if (matched?.description !== undefined && matched.description.length > 0) {
      const res = clipScopeText(matched.description, SOUNDINGS_OPTION_TEXT_MAX_CHARS);
      chosenOptionDescription = res.value;
      if (res.truncated) scopeTruncated = true;
    }
    if (matched?.preview !== undefined && matched.preview.length > 0) {
      const res = clipScopeText(matched.preview, SOUNDINGS_OPTION_TEXT_MAX_CHARS);
      chosenOptionPreview = res.value;
      if (res.truncated) scopeTruncated = true;
    }
  }

  return {
    soundingId: record.id,
    question: record.question,
    ...(clippedContext !== undefined ? { context: clippedContext } : {}),
    originatorKind: origin.kind,
    originatorLabel: origin.label,
    ...(record.authoredBy !== undefined ? { authoredBy: record.authoredBy } : {}),
    ...(record.authoredModel !== undefined ? { authoredModel: record.authoredModel } : {}),
    ...(record.visibility !== undefined ? { visibility: record.visibility } : {}),
    ...(record.petname !== undefined ? { petname: record.petname } : {}),
    ...(record.revision !== undefined ? { revision: record.revision } : {}),
    ...(record.supersedesId !== undefined ? { supersedesId: record.supersedesId } : {}),
    ...(record.pendingAmendmentId !== undefined
      ? { pendingAmendmentId: record.pendingAmendmentId }
      : {}),
    status: record.status,
    ...(record.resolvedBy !== undefined ? { resolvedBy: record.resolvedBy } : {}),
    ...(isMulti
      ? {
          allowMultiple: true,
          ...(record.chosenOptionIds !== undefined
            ? { chosenOptionIds: [...record.chosenOptionIds] }
            : {}),
          ...(record.chosenOptionLabels !== undefined
            ? { chosenOptionLabels: [...record.chosenOptionLabels] }
            : {}),
          ...(record.uncheckedOptionIds !== undefined
            ? { uncheckedOptionIds: [...record.uncheckedOptionIds] }
            : {}),
          ...(chosenOptionDetails !== undefined ? { chosenOptionDetails } : {}),
        }
      : {
          ...(record.chosenOptionId !== undefined
            ? { chosenOptionId: record.chosenOptionId }
            : {}),
          ...(record.chosenOptionLabel !== undefined
            ? { chosenOptionLabel: record.chosenOptionLabel }
            : {}),
          ...(chosenOptionDescription !== undefined ? { chosenOptionDescription } : {}),
          ...(chosenOptionPreview !== undefined ? { chosenOptionPreview } : {}),
        }),
    ...(scopeTruncated ? { scopeTruncated: true } : {}),
    ...(record.isCustomAnswer ? { isCustomAnswer: true } : {}),
    ...(record.note !== undefined ? { note: record.note } : {}),
    reversible: record.reversible,
    ...(record.reversalPlan !== undefined ? { reversalPlan: record.reversalPlan } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(record.answeredAt !== undefined ? { answeredAt: record.answeredAt } : {}),
  };
}

export function filterQueryRecords(
  records: readonly SoundingRecord[],
  req: Pick<SoundingsQueryRequest, "soundingId" | "resolvedBy">,
): SoundingRecord[] {
  if (typeof req.soundingId === "string" && req.soundingId.trim().length > 0) {
    const resolved = resolveSoundingFromRecords(records, req.soundingId);
    if (!resolved) return [];
    // By-ID lookups return the scope-free superseded redirect even when filtering resolvedBy: "human"
    if (resolved.status === "superseded") {
      return [resolved];
    }
    if (typeof req.resolvedBy === "string" && resolved.resolvedBy !== req.resolvedBy) {
      return [];
    }
    return [resolved];
  }

  let filtered = [...records];
  if (typeof req.resolvedBy === "string") {
    filtered = filtered.filter(
      (r) =>
        r.resolvedBy === req.resolvedBy &&
        r.status !== "superseded" &&
        r.status !== "cancelled" &&
        r.status !== "lapsed",
    );
  }
  return filtered;
}

export function parseHailEvent(raw: unknown): SoundingsHailEvent | null {
  if (!isRecordObject(raw)) return null;
  if (raw.protocol !== SOUNDINGS_PROTOCOL_VERSION) return null;
  if (typeof raw.source !== "string" || raw.source.trim().length === 0) return null;
  if (typeof raw.question !== "string" || raw.question.trim().length === 0) return null;
  if (!Array.isArray(raw.options) || raw.options.length === 0) return null;
  if (typeof raw.claim !== "function") return null;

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
      ...(item.anchor === "top" || item.anchor === "bottom"
        ? { anchor: item.anchor }
        : {}),
    });
  }

  const rawRecommendedId = readStringField(raw, "recommendedId", "recommended_id");
  const recommendedId =
    rawRecommendedId !== undefined && seenIds.has(rawRecommendedId)
      ? rawRecommendedId
      : undefined;

  const rawFailClosedOptionId = readStringField(
    raw,
    "failClosedOptionId",
    "fail_closed_option_id",
  );
  const failClosedOptionId =
    rawFailClosedOptionId !== undefined && seenIds.has(rawFailClosedOptionId)
      ? rawFailClosedOptionId
      : undefined;

  const rawOnUnanswered = readStringField(raw, "onUnanswered", "on_unanswered");
  const onUnanswered: SoundingHailUnansweredPolicy | undefined =
    rawOnUnanswered === "lapse" || rawOnUnanswered === "park"
      ? rawOnUnanswered
      : undefined;

  const timeoutMs = readNumberField(raw, "timeoutMs", "timeout_ms");
  const allowOther = readBooleanField(raw, "allowOther", "allow_other");
  const enableNote = readBooleanField(raw, "enableNote", "enable_note");
  const enableDefer = readBooleanField(raw, "enableDefer", "enable_defer");

  const rationale =
    typeof raw.rationale === "string" && raw.rationale.trim().length > 0
      ? raw.rationale.trim()
      : undefined;
  const confidence =
    typeof raw.confidence === "string" && raw.confidence.trim().length > 0
      ? raw.confidence.trim()
      : undefined;
  const ifWrong = readStringField(raw, "ifWrong", "if_wrong");

  const rawOriginatorKind = readStringField(raw, "originatorKind", "originator_kind");
  const rawOriginatorRole = readStringField(raw, "originatorRole", "originator_role");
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

  const rawOriginatorLabel = readStringField(raw, "originatorLabel", "originator_label");
  const originatorLabel =
    rawOriginatorLabel !== undefined
      ? rawOriginatorLabel
      : rawOriginatorRole && rawOriginatorRole.toLowerCase() === "magistrate"
        ? `Magistrate · ${raw.source}`
        : undefined;

  const authoredBy = readStringField(raw, "authoredBy", "authored_by");
  const authoredModel = readStringField(raw, "authoredModel", "authored_model");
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
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(failClosedOptionId !== undefined ? { failClosedOptionId } : {}),
    ...(onUnanswered !== undefined ? { onUnanswered } : {}),
    ...(allowOther !== undefined ? { allowOther } : {}),
    ...(enableNote !== undefined ? { enableNote } : {}),
    ...(enableDefer !== undefined ? { enableDefer } : {}),
    ...(isRecordObject(raw.metadata) ? { metadata: raw.metadata } : {}),
    claim: raw.claim as (promise: Promise<SoundingsHailResult>) => void,
  };
}

export function emitLapsedEvent(
  pi: Pick<ExtensionAPI, "events">,
  record: SoundingRecord,
  fastPathReason: string | undefined,
  timestamp: number,
): void {
  const originator = resolveOriginator(record);
  const payload: SoundingsLapsedEvent = {
    protocol: SOUNDINGS_PROTOCOL_VERSION,
    source: "pi-soundings",
    soundingId: record.id,
    ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
    ...(record.requester !== undefined ? { requester: record.requester } : {}),
    originatorKind: originator.kind,
    originatorLabel: originator.label,
    ...(record.authoredBy !== undefined ? { authoredBy: record.authoredBy } : {}),
    question: record.question,
    status: "lapsed",
    ...(record.failClosedOptionId !== undefined
      ? { failClosedOptionId: record.failClosedOptionId }
      : {}),
    ...(fastPathReason !== undefined ? { fastPathReason } : {}),
    ...(record.metadata !== undefined ? { metadata: record.metadata } : {}),
    timestamp,
  };
  pi.events?.emit?.("pi:soundings:lapsed", payload);
}

export function emitAskedEvent(
  pi: Pick<ExtensionAPI, "events">,
  record: SoundingRecord,
  timestamp: number,
): void {
  const originator = resolveOriginator(record);
  const payload: SoundingsAskedEvent = {
    protocol: SOUNDINGS_PROTOCOL_VERSION,
    source: "pi-soundings",
    soundingId: record.id,
    ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
    ...(record.requester !== undefined ? { requester: record.requester } : {}),
    originatorKind: originator.kind,
    originatorLabel: originator.label,
    ...(record.authoredBy !== undefined ? { authoredBy: record.authoredBy } : {}),
    ...(record.authoredModel !== undefined ? { authoredModel: record.authoredModel } : {}),
    ...(record.visibility !== undefined ? { visibility: record.visibility } : {}),
    ...(record.petname !== undefined ? { petname: record.petname } : {}),
    ...(record.supersedesId !== undefined ? { supersedesId: record.supersedesId } : {}),
    ...(record.revision !== undefined ? { revision: record.revision } : {}),
    question: record.question,
    options: record.options.map((o) => ({ ...o })),
    reversible: record.reversible,
    ...(record.reversibleDefaultId !== undefined
      ? { reversibleDefaultId: record.reversibleDefaultId }
      : {}),
    ...(record.reversibleDefaultIds !== undefined
      ? { reversibleDefaultIds: [...record.reversibleDefaultIds] }
      : {}),
    ...(record.recommendedIds !== undefined
      ? { recommendedIds: [...record.recommendedIds] }
      : {}),
    ...(record.allowMultiple !== undefined ? { allowMultiple: record.allowMultiple } : {}),
    ...(record.minSelections !== undefined ? { minSelections: record.minSelections } : {}),
    ...(record.maxSelections !== undefined ? { maxSelections: record.maxSelections } : {}),
    ...(record.randomizeOptions !== undefined
      ? { randomizeOptions: record.randomizeOptions }
      : {}),
    ...(record.displayOrder !== undefined ? { displayOrder: [...record.displayOrder] } : {}),
    ...(record.allowOther !== undefined ? { allowOther: record.allowOther } : {}),
    ...(record.enableNote !== undefined ? { enableNote: record.enableNote } : {}),
    ...(record.amendmentDiff !== undefined ? { amendmentDiff: record.amendmentDiff } : {}),
    status: "pending",
    ...(record.metadata !== undefined ? { metadata: record.metadata } : {}),
    timestamp,
  };
  pi.events?.emit?.("pi:soundings:asked", payload);
}

export function emitDefaultedEvent(
  pi: Pick<ExtensionAPI, "events">,
  record: SoundingRecord,
  fastPathReason: string | undefined,
  timestamp: number,
): void {
  const originator = resolveOriginator(record);
  const isMulti = record.allowMultiple === true || record.chosenOptionIds !== undefined;
  const payload: SoundingsDefaultedEvent = {
    protocol: SOUNDINGS_PROTOCOL_VERSION,
    source: "pi-soundings",
    soundingId: record.id,
    ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
    ...(record.requester !== undefined ? { requester: record.requester } : {}),
    originatorKind: originator.kind,
    originatorLabel: originator.label,
    ...(record.authoredBy !== undefined ? { authoredBy: record.authoredBy } : {}),
    ...(record.petname !== undefined ? { petname: record.petname } : {}),
    ...(record.supersedesId !== undefined ? { supersedesId: record.supersedesId } : {}),
    ...(record.revision !== undefined ? { revision: record.revision } : {}),
    question: record.question,
    status: "nisi",
    resolvedBy: "reversible_default",
    ...(isMulti
      ? {
          allowMultiple: true,
          chosenOptionIds: [...(record.chosenOptionIds ?? [])],
          chosenOptionLabels: [...(record.chosenOptionLabels ?? [])],
          uncheckedOptionIds: [...(record.uncheckedOptionIds ?? [])],
        }
      : {
          chosenOptionId: record.chosenOptionId ?? record.reversibleDefaultId ?? "",
          chosenOptionLabel: record.chosenOptionLabel ?? record.chosenOptionId ?? "",
        }),
    ...(record.reversalPlan !== undefined ? { reversalPlan: record.reversalPlan } : {}),
    ...(fastPathReason !== undefined ? { fastPathReason } : {}),
    ...(record.metadata !== undefined ? { metadata: record.metadata } : {}),
    timestamp,
  };
  pi.events?.emit?.("pi:soundings:defaulted", payload);
}

export interface EmitAnsweredExtra {
  previousOptionIds?: readonly string[];
  amendmentDiff?: SoundingAmendmentDiff;
  humanEditDiff?: SoundingHumanEditDiff;
}

export function emitAnsweredEvent(
  pi: Pick<ExtensionAPI, "events">,
  record: SoundingRecord,
  resolution: SoundingResolutionVerb,
  previousOptionId: string | undefined,
  timestamp: number,
  extra: EmitAnsweredExtra = {},
): void {
  const status =
    record.status === "overridden"
      ? "overridden"
      : record.status === "cancelled"
        ? "cancelled"
        : "absolute";
  const originator = resolveOriginator(record);
  const isMulti = record.allowMultiple === true || record.chosenOptionIds !== undefined;
  const effectivePrevIds = extra.previousOptionIds ?? record.overriddenFromOptionIds;
  const effectiveAmendDiff = extra.amendmentDiff ?? record.amendmentDiff;
  const effectiveHumanEditDiff = extra.humanEditDiff ?? record.humanEditDiff;

  const payload: SoundingsAnsweredEvent = {
    protocol: SOUNDINGS_PROTOCOL_VERSION,
    source: "pi-soundings",
    soundingId: record.id,
    ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
    ...(record.requester !== undefined ? { requester: record.requester } : {}),
    originatorKind: originator.kind,
    originatorLabel: originator.label,
    ...(record.authoredBy !== undefined ? { authoredBy: record.authoredBy } : {}),
    ...(record.petname !== undefined ? { petname: record.petname } : {}),
    ...(record.supersedesId !== undefined ? { supersedesId: record.supersedesId } : {}),
    ...(record.supersededById !== undefined ? { supersededById: record.supersededById } : {}),
    ...(record.revision !== undefined ? { revision: record.revision } : {}),
    question: record.question,
    status,
    resolution,
    resolvedBy: "human",
    ...(isMulti
      ? {
          allowMultiple: true,
          ...(record.chosenOptionIds !== undefined
            ? { chosenOptionIds: [...record.chosenOptionIds] }
            : {}),
          ...(record.chosenOptionLabels !== undefined
            ? { chosenOptionLabels: [...record.chosenOptionLabels] }
            : {}),
          ...(record.uncheckedOptionIds !== undefined
            ? { uncheckedOptionIds: [...record.uncheckedOptionIds] }
            : {}),
        }
      : {
          ...(record.chosenOptionId !== undefined
            ? { chosenOptionId: record.chosenOptionId }
            : {}),
          ...(record.chosenOptionLabel !== undefined
            ? { chosenOptionLabel: record.chosenOptionLabel }
            : {}),
        }),
    ...(record.isCustomAnswer ? { isCustomAnswer: true } : {}),
    ...(previousOptionId !== undefined ? { previousOptionId } : {}),
    ...(effectivePrevIds !== undefined ? { previousOptionIds: [...effectivePrevIds] } : {}),
    ...(record.reversalPlan !== undefined ? { reversalPlan: record.reversalPlan } : {}),
    ...(record.note !== undefined ? { note: record.note } : {}),
    ...(effectiveAmendDiff !== undefined ? { amendmentDiff: effectiveAmendDiff } : {}),
    ...(effectiveHumanEditDiff !== undefined ? { humanEditDiff: effectiveHumanEditDiff } : {}),
    ...(record.metadata !== undefined ? { metadata: record.metadata } : {}),
    timestamp,
  };
  pi.events?.emit?.("pi:soundings:answered", payload);
}
