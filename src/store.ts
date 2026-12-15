import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  SOUNDINGS_PROTOCOL_VERSION,
  SOUNDINGS_STATUS_KEY,
  type SoundingsAnsweredEvent,
  type SoundingsAskedEvent,
  type SoundingsDefaultedEvent,
  type SoundingBookCounts,
  type SoundingBookFile,
  type SoundingOption,
  type SoundingRecord,
  type SoundingResolutionVerb,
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
  source: "tool" | "event" | "command";
  requester?: string;
  question: string;
  context?: string;
  options: SoundingOption[];
  recommendedId?: string;
  reversible: boolean;
  reversibleDefaultId?: string;
  reversalPlan?: string;
  timeoutMs: number;
  metadata?: Record<string, unknown>;
}

export interface AnswerSoundingParams {
  optionId: string;
  optionLabel?: string;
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
  if (options.agentDir) {
    return path.join(options.agentDir, "soundings");
  }
  const envDir = options.env?.PI_CODING_AGENT_DIR ?? process.env.PI_CODING_AGENT_DIR;
  const base = envDir && envDir.trim().length > 0 ? envDir : getAgentDir();
  return path.join(base, "soundings");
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

    const record: SoundingRecord = {
      id: params.id ?? generateSoundingId(nowMs),
      createdAt: nowMs,
      updatedAt: nowMs,
      ...(params.sessionId !== undefined ? { sessionId: params.sessionId } : {}),
      ...(params.branchAnchorId !== undefined ? { branchAnchorId: params.branchAnchorId } : {}),
      source: params.source,
      ...(params.requester !== undefined ? { requester: params.requester } : {}),
      question: params.question,
      ...(params.context !== undefined ? { context: params.context } : {}),
      options: params.options.map((opt) => ({ ...opt })),
      ...(params.recommendedId !== undefined ? { recommendedId: params.recommendedId } : {}),
      reversible: params.reversible,
      ...(params.reversibleDefaultId !== undefined
        ? { reversibleDefaultId: params.reversibleDefaultId }
        : {}),
      ...(params.reversalPlan !== undefined ? { reversalPlan: params.reversalPlan } : {}),
      timeoutMs: params.timeoutMs,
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
    const matchedOption = existing.options.find((o) => o.id === params.optionId);
    const resolvedLabel = params.optionLabel ?? matchedOption?.label ?? params.optionId;
    const trimmedNote = params.note?.trim();
    const mergedNote =
      trimmedNote && trimmedNote.length > 0 ? trimmedNote : existing.note;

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

    const updated: SoundingRecord = {
      ...existing,
      status: nextStatus,
      resolvedBy: "human",
      chosenOptionId: params.optionId,
      chosenOptionLabel: resolvedLabel,
      answeredAt: nowMs,
      updatedAt: nowMs,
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
    const trimmedNote = note?.trim();
    const updated: SoundingRecord = {
      ...existing,
      status: "cancelled",
      updatedAt: nowMs,
      ...(trimmedNote && trimmedNote.length > 0 ? { note: trimmedNote } : {}),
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

export function formatSoundingsStatusPill(counts: SoundingBookCounts): string | undefined {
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
  return `· soundings: ${parts.join(" · ")}`;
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
  const counts = store.counts(sessionId, branchIds);
  const text = formatSoundingsStatusPill(counts);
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
  const payload: SoundingsAskedEvent = {
    protocol: SOUNDINGS_PROTOCOL_VERSION,
    source: "pi-soundings",
    soundingId: record.id,
    ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
    ...(record.requester !== undefined ? { requester: record.requester } : {}),
    question: record.question,
    options: record.options.map((o) => ({ ...o })),
    reversible: record.reversible,
    ...(record.reversibleDefaultId !== undefined
      ? { reversibleDefaultId: record.reversibleDefaultId }
      : {}),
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
  const payload: SoundingsDefaultedEvent = {
    protocol: SOUNDINGS_PROTOCOL_VERSION,
    source: "pi-soundings",
    soundingId: record.id,
    ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
    ...(record.requester !== undefined ? { requester: record.requester } : {}),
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
  const payload: SoundingsAnsweredEvent = {
    protocol: SOUNDINGS_PROTOCOL_VERSION,
    source: "pi-soundings",
    soundingId: record.id,
    ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
    ...(record.requester !== undefined ? { requester: record.requester } : {}),
    status,
    resolution,
    resolvedBy: "human",
    ...(record.chosenOptionId !== undefined ? { chosenOptionId: record.chosenOptionId } : {}),
    ...(record.chosenOptionLabel !== undefined
      ? { chosenOptionLabel: record.chosenOptionLabel }
      : {}),
    ...(previousOptionId !== undefined ? { previousOptionId } : {}),
    ...(record.reversalPlan !== undefined ? { reversalPlan: record.reversalPlan } : {}),
    ...(record.note !== undefined ? { note: record.note } : {}),
    ...(record.metadata !== undefined ? { metadata: record.metadata } : {}),
    timestamp,
  };
  pi.events?.emit?.("pi:soundings:answered", payload);
}
