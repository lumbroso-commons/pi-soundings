import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolveAgentBaseDir } from "./config.ts";
import {
  SOUNDINGS_CUSTOM_OPTION_ID,
  SOUNDINGS_PROTOCOL_VERSION,
  SOUNDINGS_STATUS_KEY,
  type SoundingsAnsweredEvent,
  type SoundingsAskedEvent,
  type SoundingsDefaultedEvent,
  type SoundingsTimestampMode,
  type SoundingBookCounts,
  type SoundingBookFile,
  type SoundingOption,
  type SoundingOriginatorKind,
  type SoundingRecord,
  type SoundingResolutionVerb,
  type SoundingVisibility,
} from "./types.ts";

export interface SoundingStoreOptions {
  cwd: string;
  agentDir?: string;
  env?: Record<string, string | undefined>;
  now?: () => number;
}

export interface CreateSoundingParams {
  id?: string;
  sessionId?: string;
  branchAnchorId?: string | null;
  source: "tool" | "event" | "command" | "mcp" | "cli";
  requester?: string;
  originatorKind?: SoundingOriginatorKind;
  originatorLabel?: string;
  authoredBy?: string;
  authoredModel?: string;
  visibility?: SoundingVisibility;
  question: string;
  context?: string;
  options: SoundingOption[];
  recommendedId?: string;
  rationale?: string;
  confidence?: string;
  ifWrong?: string;
  reversible: boolean;
  reversibleDefaultId?: string;
  reversalPlan?: string;
  timeoutMs: number;
  allowOther?: boolean;
  enableNote?: boolean;
  enableDefer?: boolean;
  metadata?: Record<string, unknown>;
}

export interface AnswerSoundingParams {
  optionId: string;
  optionLabel?: string;
  isCustomAnswer?: boolean;
  note?: string;
  answeredAt?: number;
}

export interface AnswerSoundingOutcome {
  record: SoundingRecord;
  resolution: Exclude<SoundingResolutionVerb, "cancelled">;
  previousOptionId?: string;
}

export function slugifyCwd(cwd: string): string {
  const normalized = path.resolve(cwd);
  const base =
    normalized
      .replace(/^\/+/, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "") || "root";
  const hash = createHash("sha256").update(normalized).digest("hex").slice(0, 8);
  return `${base.slice(0, 96)}-${hash}`;
}

export function resolveSoundingsDir(
  options: Pick<SoundingStoreOptions, "agentDir" | "env"> = {},
): string {
  return path.join(resolveAgentBaseDir(options), "soundings");
}

export function computeCounts(records: readonly SoundingRecord[]): SoundingBookCounts {
  let pending = 0;
  let nisi = 0;
  let absolute = 0;
  let overridden = 0;
  let cancelled = 0;

  for (const r of records) {
    switch (r.status) {
      case "pending":
        pending++;
        break;
      case "nisi":
        nisi++;
        break;
      case "absolute":
        absolute++;
        break;
      case "overridden":
        overridden++;
        break;
      case "cancelled":
        cancelled++;
        break;
    }
  }

  return {
    pending,
    nisi,
    absolute,
    overridden,
    cancelled,
    actionable: pending + nisi,
    total: records.length,
  };
}

export function isRecordVisibleOnBranch(
  record: SoundingRecord,
  sessionId: string | undefined,
  branchEntryIds: ReadonlySet<string> | undefined,
): boolean {
  if (record.visibility === "session" && sessionId && record.sessionId !== sessionId) {
    return false;
  }
  if (!sessionId || !branchEntryIds || branchEntryIds.size === 0) {
    return true;
  }
  if (record.sessionId !== sessionId) {
    return true;
  }
  if (!record.branchAnchorId) {
    return true;
  }
  return branchEntryIds.has(record.branchAnchorId);
}

function generateSoundingId(nowMs: number): string {
  const ts = nowMs.toString(36);
  const rand = randomBytes(3).toString("hex");
  return `snd-${ts}-${rand}`;
}

export function resolveOriginator(record: Pick<
  SoundingRecord,
  "source" | "requester" | "originatorKind" | "originatorLabel" | "authoredBy" | "metadata"
>): { kind: SoundingOriginatorKind; label: string; groupKey: string } {
  let kind: SoundingOriginatorKind;
  if (
    record.originatorKind === "worker" ||
    record.originatorKind === "oversight" ||
    record.originatorKind === "extension"
  ) {
    kind = record.originatorKind;
  } else if (
    record.source === "tool" ||
    record.source === "command" ||
    record.source === "mcp" ||
    record.source === "cli"
  ) {
    kind = "worker";
  } else {
    const metaRole =
      record.metadata && typeof record.metadata.originatorRole === "string"
        ? record.metadata.originatorRole.toLowerCase()
        : undefined;
    if (metaRole === "magistrate" || metaRole === "oversight" || metaRole === "appellate") {
      kind = "oversight";
    } else if (record.requester && /tribune|magistrate/i.test(record.requester)) {
      kind = "oversight";
    } else {
      kind = "extension";
    }
  }

  let label: string;
  if (record.originatorLabel && record.originatorLabel.trim().length > 0) {
    label = record.originatorLabel.trim();
  } else if (kind === "worker") {
    const author = record.authoredBy?.trim();
    label = author && author.toLowerCase() !== "worker" ? `Worker · ${author}` : "Worker";
  } else if (kind === "oversight") {
    const metaRole =
      record.metadata && typeof record.metadata.originatorRole === "string"
        ? record.metadata.originatorRole.trim()
        : undefined;
    if (metaRole && metaRole.toLowerCase() === "magistrate") {
      label = record.requester ? `Magistrate · ${record.requester}` : "Magistrate";
    } else {
      label = record.requester ? `Oversight · ${record.requester}` : "Oversight";
    }
  } else {
    label = record.requester?.trim() || "Extension";
  }

  return {
    kind,
    label,
    groupKey: `${kind}:${label}`,
  };
}

export function groupSoundingsByOriginator<
  T extends Pick<
    SoundingRecord,
    "source" | "requester" | "originatorKind" | "originatorLabel" | "authoredBy" | "metadata"
  >,
>(records: readonly T[]): Array<{ kind: SoundingOriginatorKind; label: string; groupKey: string; items: T[] }> {
  const rank: Record<SoundingOriginatorKind, number> = {
    worker: 0,
    oversight: 1,
    extension: 2,
  };
  const groups = new Map<string, { kind: SoundingOriginatorKind; label: string; groupKey: string; items: T[] }>();
  for (const r of records) {
    const info = resolveOriginator(r);
    let bucket = groups.get(info.groupKey);
    if (!bucket) {
      bucket = { ...info, items: [] };
      groups.set(info.groupKey, bucket);
    }
    bucket.items.push(r);
  }
  return Array.from(groups.values()).sort((a, b) => rank[a.kind] - rank[b.kind]);
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class SoundingBookStore {
  readonly cwd: string;
  readonly filePath: string;
  private readonly now: () => number;

  constructor(options: SoundingStoreOptions) {
    this.cwd = path.resolve(options.cwd);
    const dir = resolveSoundingsDir(options);
    this.filePath = path.join(dir, `${slugifyCwd(this.cwd)}.json`);
    this.now = options.now ?? (() => Date.now());
  }

  private readBook(): SoundingBookFile {
    try {
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (isRecordObject(parsed) && Array.isArray(parsed.records)) {
        return {
          version: 1,
          cwd: typeof parsed.cwd === "string" ? parsed.cwd : this.cwd,
          updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : this.now(),
          records: parsed.records as SoundingRecord[],
        };
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code === "ENOENT") {
        return {
          version: 1,
          cwd: this.cwd,
          updatedAt: this.now(),
          records: [],
        };
      }
      // Malformed or unreadable file: do not crash the extension; start from empty view
    }
    return {
      version: 1,
      cwd: this.cwd,
      updatedAt: this.now(),
      records: [],
    };
  }

  private writeBook(book: SoundingBookFile): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${this.filePath}.tmp.${process.pid}.${randomBytes(4).toString("hex")}`;
    const payload = JSON.stringify(book, null, 2) + "\n";
    fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
    fs.chmodSync(tmpPath, 0o600);
    fs.renameSync(tmpPath, this.filePath);
  }

  listAll(): SoundingRecord[] {
    return this.readBook().records;
  }

  getBookMtimeMs(): number | null {
    try {
      return fs.statSync(this.filePath).mtimeMs;
    } catch {
      return null;
    }
  }

  listForBranch(
    sessionId: string | undefined,
    branchEntryIds: ReadonlySet<string> | undefined,
  ): SoundingRecord[] {
    return this.readBook().records.filter((r) =>
      isRecordVisibleOnBranch(r, sessionId, branchEntryIds),
    );
  }

  listActionable(
    sessionId?: string,
    branchEntryIds?: ReadonlySet<string>,
  ): SoundingRecord[] {
    return this.listForBranch(sessionId, branchEntryIds).filter(
      (r) => r.status === "pending" || r.status === "nisi",
    );
  }

  counts(
    sessionId?: string,
    branchEntryIds?: ReadonlySet<string>,
  ): SoundingBookCounts {
    return computeCounts(this.listForBranch(sessionId, branchEntryIds));
  }

  get(id: string): SoundingRecord | undefined {
    return this.readBook().records.find((r) => r.id === id);
  }

  create(params: CreateSoundingParams): SoundingRecord {
    const book = this.readBook();
    const nowMs = this.now();

    if (params.id) {
      const existing = book.records.find((r) => r.id === params.id);
      if (existing) {
        return existing;
      }
    }

    const originator = resolveOriginator({
      source: params.source,
      ...(params.requester !== undefined ? { requester: params.requester } : {}),
      ...(params.originatorKind !== undefined ? { originatorKind: params.originatorKind } : {}),
      ...(params.originatorLabel !== undefined ? { originatorLabel: params.originatorLabel } : {}),
      ...(params.authoredBy !== undefined ? { authoredBy: params.authoredBy } : {}),
      ...(params.metadata !== undefined ? { metadata: params.metadata } : {}),
    });

    const record: SoundingRecord = {
      id: params.id ?? generateSoundingId(nowMs),
      createdAt: nowMs,
      updatedAt: nowMs,
      ...(params.sessionId !== undefined ? { sessionId: params.sessionId } : {}),
      ...(params.branchAnchorId !== undefined ? { branchAnchorId: params.branchAnchorId } : {}),
      source: params.source,
      ...(params.requester !== undefined ? { requester: params.requester } : {}),
      originatorKind: originator.kind,
      originatorLabel: originator.label,
      ...(params.authoredBy !== undefined ? { authoredBy: params.authoredBy } : {}),
      ...(params.authoredModel !== undefined ? { authoredModel: params.authoredModel } : {}),
      ...(params.visibility !== undefined ? { visibility: params.visibility } : {}),
      question: params.question,
      ...(params.context !== undefined ? { context: params.context } : {}),
      options: params.options.map((opt) => ({ ...opt })),
      ...(params.recommendedId !== undefined ? { recommendedId: params.recommendedId } : {}),
      ...(params.rationale !== undefined ? { rationale: params.rationale } : {}),
      ...(params.confidence !== undefined ? { confidence: params.confidence } : {}),
      ...(params.ifWrong !== undefined ? { ifWrong: params.ifWrong } : {}),
      reversible: params.reversible,
      ...(params.reversibleDefaultId !== undefined
        ? { reversibleDefaultId: params.reversibleDefaultId }
        : {}),
      ...(params.reversalPlan !== undefined ? { reversalPlan: params.reversalPlan } : {}),
      timeoutMs: params.timeoutMs,
      ...(params.allowOther !== undefined ? { allowOther: params.allowOther } : {}),
      ...(params.enableNote !== undefined ? { enableNote: params.enableNote } : {}),
      ...(params.enableDefer !== undefined ? { enableDefer: params.enableDefer } : {}),
      status: "pending",
      ...(params.metadata !== undefined ? { metadata: params.metadata } : {}),
    };

    book.records.push(record);
    book.updatedAt = nowMs;
    this.writeBook(book);
    return record;
  }

  markDefaulted(id: string, optionId: string, optionLabel?: string): SoundingRecord {
    const book = this.readBook();
    const nowMs = this.now();
    const idx = book.records.findIndex((r) => r.id === id);
    if (idx === -1) {
      throw new Error(`Sounding "${id}" not found`);
    }
    const existing = book.records[idx]!;
    if (!existing.reversible) {
      throw new Error(
        `Safety violation: refusing to adopt reversible_default on irreversible sounding "${id}"`,
      );
    }

    const matchedOption = existing.options.find((o) => o.id === optionId);
    const resolvedLabel = optionLabel ?? matchedOption?.label ?? optionId;

    const updated: SoundingRecord = {
      ...existing,
      status: "nisi",
      resolvedBy: "reversible_default",
      chosenOptionId: optionId,
      chosenOptionLabel: resolvedLabel,
      defaultedAt: nowMs,
      updatedAt: nowMs,
    };

    book.records[idx] = updated;
    book.updatedAt = nowMs;
    this.writeBook(book);
    return updated;
  }

  answer(id: string, params: AnswerSoundingParams): AnswerSoundingOutcome {
    const book = this.readBook();
    const nowMs = params.answeredAt ?? this.now();
    const idx = book.records.findIndex((r) => r.id === id);
    if (idx === -1) {
      throw new Error(`Sounding "${id}" not found`);
    }
    const existing = book.records[idx]!;
    const isCustomAnswer =
      params.isCustomAnswer === true || params.optionId === SOUNDINGS_CUSTOM_OPTION_ID;
    if (isCustomAnswer && existing.allowOther === false) {
      throw new Error(
        `Closed ballot "${id}" does not permit custom ("Other") answers`,
      );
    }

    const matchedOption = existing.options.find((o) => o.id === params.optionId);
    const resolvedLabel = params.optionLabel ?? matchedOption?.label ?? params.optionId;
    let mergedNote: string | undefined;
    if (params.note === undefined) {
      mergedNote = existing.note;
    } else {
      const trimmedNote = params.note.trim();
      mergedNote = trimmedNote.length > 0 ? trimmedNote : undefined;
    }

    let resolution: Exclude<SoundingResolutionVerb, "cancelled">;
    let nextStatus: "absolute" | "overridden";
    let previousOptionId: string | undefined;

    if (existing.status === "nisi") {
      if (params.optionId === existing.chosenOptionId) {
        resolution = "ratified";
        nextStatus = "absolute";
      } else {
        resolution = "overridden";
        nextStatus = "overridden";
        previousOptionId = existing.chosenOptionId;
      }
    } else if (existing.status === "overridden") {
      resolution = "overridden";
      nextStatus = "overridden";
      previousOptionId = existing.overriddenFromOptionId ?? existing.chosenOptionId;
    } else {
      resolution = "answered";
      nextStatus = "absolute";
    }

    const { note: _priorNote, ...existingWithoutNote } = existing;
    const updated: SoundingRecord = {
      ...existingWithoutNote,
      status: nextStatus,
      resolvedBy: "human",
      chosenOptionId: params.optionId,
      chosenOptionLabel: resolvedLabel,
      answeredAt: nowMs,
      updatedAt: nowMs,
      ...(isCustomAnswer ? { isCustomAnswer: true } : {}),
      ...(nextStatus === "absolute" ? { ratifiedAt: nowMs } : {}),
      ...(previousOptionId !== undefined ? { overriddenFromOptionId: previousOptionId } : {}),
      ...(mergedNote !== undefined ? { note: mergedNote } : {}),
    };

    book.records[idx] = updated;
    book.updatedAt = nowMs;
    this.writeBook(book);
    return {
      record: updated,
      resolution,
      ...(previousOptionId !== undefined ? { previousOptionId } : {}),
    };
  }

  attachNote(id: string, note: string | undefined): SoundingRecord {
    const book = this.readBook();
    const nowMs = this.now();
    const idx = book.records.findIndex((r) => r.id === id);
    if (idx === -1) {
      throw new Error(`Sounding "${id}" not found`);
    }
    const existing = book.records[idx]!;
    const trimmed = note?.trim();
    if (!trimmed) {
      return existing;
    }
    const updated: SoundingRecord = {
      ...existing,
      note: trimmed,
      updatedAt: nowMs,
    };
    book.records[idx] = updated;
    book.updatedAt = nowMs;
    this.writeBook(book);
    return updated;
  }

  cancel(id: string, note?: string): SoundingRecord {
    const book = this.readBook();
    const nowMs = this.now();
    const idx = book.records.findIndex((r) => r.id === id);
    if (idx === -1) {
      throw new Error(`Sounding "${id}" not found`);
    }
    const existing = book.records[idx]!;
    let nextNote: string | undefined;
    if (note === undefined) {
      nextNote = existing.note;
    } else {
      const trimmed = note.trim();
      nextNote = trimmed.length > 0 ? trimmed : undefined;
    }
    const { note: _priorNote, ...existingWithoutNote } = existing;
    const updated: SoundingRecord = {
      ...existingWithoutNote,
      status: "cancelled",
      updatedAt: nowMs,
      ...(nextNote !== undefined ? { note: nextNote } : {}),
    };
    book.records[idx] = updated;
    book.updatedAt = nowMs;
    this.writeBook(book);
    return updated;
  }

  clearResolved(): number {
    const book = this.readBook();
    const before = book.records.length;
    const remaining = book.records.filter(
      (r) => r.status === "pending" || r.status === "nisi",
    );
    const removed = before - remaining.length;
    if (removed > 0) {
      book.records = remaining;
      book.updatedAt = this.now();
      this.writeBook(book);
    }
    return removed;
  }
}

export function getBranchEntryIds(
  ctx: Pick<ExtensionContext, "sessionManager"> | undefined,
): ReadonlySet<string> | undefined {
  const entries = ctx?.sessionManager?.getBranch?.();
  if (!Array.isArray(entries) || entries.length === 0) {
    return undefined;
  }
  const ids = new Set<string>();
  for (const entry of entries) {
    if (typeof entry?.id === "string") {
      ids.add(entry.id);
    }
  }
  return ids.size > 0 ? ids : undefined;
}

export function truncateWords(text: string, maxWords = 18, maxChars = 110): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (!singleLine) return "";
  const words = singleLine.split(" ");
  let shortened = words.length > maxWords ? `${words.slice(0, maxWords).join(" ")}…` : singleLine;
  if (shortened.length > maxChars) {
    shortened = `${shortened.slice(0, maxChars - 1).trimEnd()}…`;
  }
  return shortened;
}

export function truncateSnippet(text: string, maxLen = 28): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLen) return singleLine;
  if (maxLen <= 1) return singleLine.slice(0, maxLen);
  return `${singleLine.slice(0, maxLen - 1).trimEnd()}…`;
}

export function formatRelativeAge(tsMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - tsMs) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

export function formatClockTime(tsMs: number): string {
  const d = new Date(tsMs);
  const hh = d.getHours().toString().padStart(2, "0");
  const mm = d.getMinutes().toString().padStart(2, "0");
  return `${hh}:${mm}`;
}

export function formatTimestampDisplay(
  tsMs: number,
  nowMs: number,
  mode: SoundingsTimestampMode,
): string | undefined {
  if (mode === "off") return undefined;
  if (mode === "clock") return formatClockTime(tsMs);
  return formatRelativeAge(tsMs, nowMs);
}

export function formatSoundingsStatusPill(
  counts: SoundingBookCounts,
  actionableRecords?: readonly SoundingRecord[],
): string | undefined {
  if (counts.actionable === 0) {
    return undefined;
  }
  const parts: string[] = [];
  if (counts.pending > 0) {
    parts.push(`${counts.pending} pending`);
  }
  if (counts.nisi > 0) {
    parts.push(`${counts.nisi} nisi`);
  }
  const summary = `soundings: ${parts.join(" · ")}`;
  if (!actionableRecords || actionableRecords.length === 0) {
    return `[${summary}]`;
  }

  const actionable = actionableRecords.filter(
    (r) => r.status === "pending" || r.status === "nisi",
  );
  if (actionable.length === 0) {
    return `[${summary}]`;
  }

  const kindCounts = new Map<SoundingOriginatorKind, number>();
  for (const r of actionable) {
    const info = resolveOriginator(r);
    kindCounts.set(info.kind, (kindCounts.get(info.kind) ?? 0) + 1);
  }
  const hasMultipleOriginators = kindCounts.size > 1;
  const originBreakdown = hasMultipleOriginators
    ? ` (${Array.from(kindCounts.entries())
        .map(([k, n]) => `${n} ${k === "oversight" ? "magistrate" : k}`)
        .join(", ")})`
    : "";

  if (actionable.length === 1) {
    const only = actionable[0]!;
    const onlyOrigin = resolveOriginator(only);
    const originTag = onlyOrigin.label !== "Worker" ? `[${onlyOrigin.label}] ` : "";
    return `[${summary} (${originTag}"${truncateSnippet(only.question, 26)}")]`;
  }

  let latest = actionable[0]!;
  for (let i = 1; i < actionable.length; i++) {
    const candidate = actionable[i]!;
    if (candidate.updatedAt >= latest.updatedAt) {
      latest = candidate;
    }
  }
  return `[${summary}${originBreakdown} (last: "${truncateSnippet(latest.question, 24)}")]`;
}

export function emitBearingsContribution(
  pi: Pick<ExtensionAPI, "events">,
  ctx: Pick<ExtensionContext, "sessionManager"> | undefined,
  store: SoundingBookStore,
  timestamp: number,
): void {
  const sessionId = ctx?.sessionManager?.getSessionId?.();
  const branchIds = getBranchEntryIds(ctx);
  const records = store.listForBranch(sessionId, branchIds);
  const counts = computeCounts(records);
  const hasActionable = counts.actionable > 0;
  pi.events?.emit?.("pi:bearings:contribute", {
    protocol: SOUNDINGS_PROTOCOL_VERSION,
    id: "pi-soundings",
    key: "pending",
    kind: hasActionable ? "set" : "clear",
    summary: hasActionable ? `${counts.pending}_pending (${counts.nisi}_nisi)` : "",
    cadence: "when_non_empty",
    details: {
      pendingCount: counts.pending,
      nisiCount: counts.nisi,
      absoluteCount: counts.absolute,
      overriddenCount: counts.overridden,
      cancelledCount: counts.cancelled,
      totalCount: counts.total,
    },
    ...(sessionId !== undefined ? { sessionId } : {}),
    timestamp,
  });
}

export function refreshSoundingsStatusPill(
  ctx: ExtensionContext | undefined,
  store: SoundingBookStore,
): void {
  if (!ctx?.hasUI || typeof ctx.ui?.setStatus !== "function") {
    return;
  }
  const sessionId = ctx.sessionManager?.getSessionId?.();
  const branchIds = getBranchEntryIds(ctx);
  const records = store.listForBranch(sessionId, branchIds);
  const counts = computeCounts(records);
  const text = formatSoundingsStatusPill(counts, records);
  if (!text) {
    ctx.ui.setStatus(SOUNDINGS_STATUS_KEY, undefined);
    return;
  }
  const styled = ctx.ui.theme?.fg ? ctx.ui.theme.fg("dim", text) : text;
  ctx.ui.setStatus(SOUNDINGS_STATUS_KEY, styled);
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
    question: record.question,
    options: record.options.map((o) => ({ ...o })),
    reversible: record.reversible,
    ...(record.reversibleDefaultId !== undefined
      ? { reversibleDefaultId: record.reversibleDefaultId }
      : {}),
    ...(record.allowOther !== undefined ? { allowOther: record.allowOther } : {}),
    ...(record.enableNote !== undefined ? { enableNote: record.enableNote } : {}),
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
  const payload: SoundingsDefaultedEvent = {
    protocol: SOUNDINGS_PROTOCOL_VERSION,
    source: "pi-soundings",
    soundingId: record.id,
    ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
    ...(record.requester !== undefined ? { requester: record.requester } : {}),
    originatorKind: originator.kind,
    originatorLabel: originator.label,
    ...(record.authoredBy !== undefined ? { authoredBy: record.authoredBy } : {}),
    question: record.question,
    status: "nisi",
    resolvedBy: "reversible_default",
    chosenOptionId: record.chosenOptionId ?? record.reversibleDefaultId ?? "",
    chosenOptionLabel: record.chosenOptionLabel ?? record.chosenOptionId ?? "",
    ...(record.reversalPlan !== undefined ? { reversalPlan: record.reversalPlan } : {}),
    ...(fastPathReason !== undefined ? { fastPathReason } : {}),
    ...(record.metadata !== undefined ? { metadata: record.metadata } : {}),
    timestamp,
  };
  pi.events?.emit?.("pi:soundings:defaulted", payload);
}

export function emitAnsweredEvent(
  pi: Pick<ExtensionAPI, "events">,
  record: SoundingRecord,
  resolution: SoundingResolutionVerb,
  previousOptionId: string | undefined,
  timestamp: number,
): void {
  const status =
    record.status === "overridden"
      ? "overridden"
      : record.status === "cancelled"
        ? "cancelled"
        : "absolute";
  const originator = resolveOriginator(record);
  const payload: SoundingsAnsweredEvent = {
    protocol: SOUNDINGS_PROTOCOL_VERSION,
    source: "pi-soundings",
    soundingId: record.id,
    ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
    ...(record.requester !== undefined ? { requester: record.requester } : {}),
    originatorKind: originator.kind,
    originatorLabel: originator.label,
    ...(record.authoredBy !== undefined ? { authoredBy: record.authoredBy } : {}),
    question: record.question,
    status,
    resolution,
    resolvedBy: "human",
    ...(record.chosenOptionId !== undefined ? { chosenOptionId: record.chosenOptionId } : {}),
    ...(record.chosenOptionLabel !== undefined
      ? { chosenOptionLabel: record.chosenOptionLabel }
      : {}),
    ...(record.isCustomAnswer ? { isCustomAnswer: true } : {}),
    ...(previousOptionId !== undefined ? { previousOptionId } : {}),
    ...(record.reversalPlan !== undefined ? { reversalPlan: record.reversalPlan } : {}),
    ...(record.note !== undefined ? { note: record.note } : {}),
    ...(record.metadata !== undefined ? { metadata: record.metadata } : {}),
    timestamp,
  };
  pi.events?.emit?.("pi:soundings:answered", payload);
}
