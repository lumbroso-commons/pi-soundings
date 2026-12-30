import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolveAgentBaseDir } from "./config.ts";
import {
  SOUNDINGS_CUSTOM_OPTION_ID,
  SOUNDINGS_PROTOCOL_VERSION,
  SOUNDINGS_STATUS_KEY,
  type SoundingAmendmentDiff,
  type SoundingAmendmentOptionPatch,
  type SoundingBookCounts,
  type SoundingBookFile,
  type SoundingHailUnansweredPolicy,
  type SoundingHumanEditDiff,
  type SoundingOption,
  type SoundingOriginatorKind,
  type SoundingRecord,
  type SoundingResolutionVerb,
  type SoundingsTimestampMode,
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
  petname?: string;
  amendsId?: string;
  completedIds?: string[];
  question: string;
  context?: string;
  options: SoundingOption[];
  recommendedId?: string;
  recommendedIds?: string[];
  rationale?: string;
  confidence?: string;
  ifWrong?: string;
  reversible: boolean;
  reversibleDefaultId?: string;
  reversibleDefaultIds?: string[];
  failClosedOptionId?: string;
  onUnanswered?: SoundingHailUnansweredPolicy;
  reversalPlan?: string;
  timeoutMs: number;
  allowOther?: boolean;
  enableNote?: boolean;
  enableDefer?: boolean;
  allowMultiple?: boolean;
  minSelections?: number;
  maxSelections?: number;
  randomizeOptions?: boolean;
  rng?: () => number;
  metadata?: Record<string, unknown>;
}

export interface AnswerSoundingParams {
  optionId?: string;
  optionLabel?: string;
  optionIds?: string[];
  customAnswerLabel?: string;
  isCustomAnswer?: boolean;
  note?: string;
  answeredAt?: number;
  allowEmptyOverride?: boolean;
  humanEditDiff?: SoundingHumanEditDiff;
}

export interface AnswerSoundingOutcome {
  record: SoundingRecord;
  resolution: Exclude<SoundingResolutionVerb, "cancelled">;
  previousOptionId?: string;
  previousOptionIds?: string[];
  supersededRecord?: SoundingRecord;
}

export interface RevokeSoundingOutcome {
  record: SoundingRecord;
  previousOptionId?: string;
  previousOptionIds?: string[];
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
  let superseded = 0;
  let lapsed = 0;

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
      case "superseded":
        superseded++;
        break;
      case "lapsed":
        lapsed++;
        break;
    }
  }

  return {
    pending,
    nisi,
    absolute,
    overridden,
    cancelled,
    superseded,
    lapsed,
    actionable: pending + nisi,
    total: records.length,
  };
}

const PETNAME_REGEX = /^SND-[A-Z0-9]+(-[A-Z0-9]+)*$/;

export function normalizeSoundingPetname(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-zA-Z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toUpperCase();
  if (!cleaned) {
    throw new Error(`Invalid sounding petname "${raw}": expected SND-<HANDLE>`);
  }
  const withPrefix = cleaned.startsWith("SND-") ? cleaned : `SND-${cleaned}`;
  if (!PETNAME_REGEX.test(withPrefix)) {
    throw new Error(`Invalid sounding petname "${raw}": expected SND-<HANDLE>`);
  }
  return withPrefix;
}

export function tryNormalizeSoundingPetname(raw: string): string | undefined {
  try {
    return normalizeSoundingPetname(raw);
  } catch {
    return undefined;
  }
}

export function stripNumericPrefix(label: string): string {
  return label.replace(/^\d{1,2}[.)]\s+/, "");
}

function fisherYatesShuffle<T>(items: T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const raw = rng();
    const clamped = Number.isFinite(raw) ? Math.min(0.999999999999, Math.max(0, raw)) : 0;
    const j = Math.floor(clamped * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

export function computeDisplayOrder(
  options: readonly SoundingOption[],
  opts: {
    randomize?: boolean;
    priorDisplayOrder?: readonly string[];
    rng?: () => number;
  } = {},
): string[] {
  const zoneOf = new Map<string, "top" | "middle" | "bottom">();
  const topAll: string[] = [];
  const middleAll: string[] = [];
  const bottomAll: string[] = [];

  for (const opt of options) {
    const zone = opt.anchor ?? "middle";
    zoneOf.set(opt.id, zone);
    if (zone === "top") topAll.push(opt.id);
    else if (zone === "bottom") bottomAll.push(opt.id);
    else middleAll.push(opt.id);
  }

  if (opts.priorDisplayOrder && opts.priorDisplayOrder.length > 0) {
    const seen = new Set<string>();
    const topSurviving: string[] = [];
    const middleSurviving: string[] = [];
    const bottomSurviving: string[] = [];

    for (const id of opts.priorDisplayOrder) {
      const zone = zoneOf.get(id);
      if (!zone || seen.has(id)) continue;
      seen.add(id);
      if (zone === "top") topSurviving.push(id);
      else if (zone === "bottom") bottomSurviving.push(id);
      else middleSurviving.push(id);
    }

    const topAdded = topAll.filter((id) => !seen.has(id));
    const middleAdded = middleAll.filter((id) => !seen.has(id));
    const bottomAdded = bottomAll.filter((id) => !seen.has(id));

    return [
      ...topSurviving,
      ...topAdded,
      ...middleSurviving,
      ...middleAdded,
      ...bottomSurviving,
      ...bottomAdded,
    ];
  }

  if (opts.randomize) {
    const rng =
      opts.rng ?? (() => randomBytes(4).readUInt32BE(0) / 0x1_0000_0000);
    return [...topAll, ...fisherYatesShuffle(middleAll, rng), ...bottomAll];
  }

  return [...topAll, ...middleAll, ...bottomAll];
}

export function getOrderedDisplayOptions(
  record: Pick<SoundingRecord, "options" | "displayOrder">,
): SoundingOption[] {
  if (!record.displayOrder || record.displayOrder.length === 0) {
    return record.options.map((o) => ({ ...o }));
  }
  const byId = new Map(record.options.map((o) => [o.id, o]));
  const ordered: SoundingOption[] = [];
  const seen = new Set<string>();
  for (const id of record.displayOrder) {
    const opt = byId.get(id);
    if (opt && !seen.has(id)) {
      seen.add(id);
      ordered.push({ ...opt });
    }
  }
  for (const opt of record.options) {
    if (!seen.has(opt.id)) {
      seen.add(opt.id);
      ordered.push({ ...opt });
    }
  }
  return ordered;
}

export function resolveSoundingFromRecords(
  records: readonly SoundingRecord[],
  idOrPetname: string,
): SoundingRecord | undefined {
  const trimmed = idOrPetname.trim();
  if (!trimmed) return undefined;

  const exact = records.find((r) => r.id === trimmed);
  if (exact) return exact;

  const normalized = tryNormalizeSoundingPetname(trimmed);
  if (!normalized) return undefined;

  const matches = records.filter((r) => r.petname === normalized);
  if (matches.length === 0) return undefined;

  // Prefer latest non-superseded resolved record so a pending draft never shadows an active grant
  for (let i = matches.length - 1; i >= 0; i--) {
    const r = matches[i]!;
    if (r.status === "absolute" || r.status === "overridden" || r.status === "nisi") {
      return r;
    }
  }
  for (let i = matches.length - 1; i >= 0; i--) {
    if (matches[i]!.status === "pending") {
      return matches[i]!;
    }
  }
  for (let i = matches.length - 1; i >= 0; i--) {
    if (matches[i]!.status === "cancelled" || matches[i]!.status === "lapsed") {
      return matches[i]!;
    }
  }
  return matches[matches.length - 1];
}

function canonicalizeSelectedOptionIds(
  options: readonly SoundingOption[],
  rawIds: readonly string[],
): { chosenOptionIds: string[]; hasCustom: boolean } {
  const selectedSet = new Set(rawIds);
  const chosenOptionIds: string[] = [];
  for (const opt of options) {
    if (selectedSet.has(opt.id)) {
      chosenOptionIds.push(opt.id);
    }
  }
  const hasCustom = selectedSet.has(SOUNDINGS_CUSTOM_OPTION_ID);
  if (hasCustom) {
    chosenOptionIds.push(SOUNDINGS_CUSTOM_OPTION_ID);
  }
  return { chosenOptionIds, hasCustom };
}

function equalIdArrays(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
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

  listAll(opts?: { includeArchived?: boolean }): SoundingRecord[] {
    const all = this.readBook().records;
    if (opts?.includeArchived) return all;
    return all.filter((r) => r.archivedAt === undefined);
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
    opts?: { includeArchived?: boolean },
  ): SoundingRecord[] {
    return this.readBook().records.filter(
      (r) =>
        (opts?.includeArchived || r.archivedAt === undefined) &&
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

  resolve(idOrPetname: string): SoundingRecord | undefined {
    return resolveSoundingFromRecords(this.readBook().records, idOrPetname);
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

    const requestedPetname =
      params.petname !== undefined ? normalizeSoundingPetname(params.petname) : undefined;
    const optionIdSet = new Set(params.options.map((o) => o.id));

    let parentIdx = -1;
    let parent: SoundingRecord | undefined;
    let effectivePetname = requestedPetname;
    let effectiveReversible = params.reversible;
    let effectiveReversibleDefaultId = params.reversible ? params.reversibleDefaultId : undefined;
    let effectiveReversibleDefaultIds: string[] | undefined;
    if (params.reversible && params.reversibleDefaultIds !== undefined) {
      if (params.reversibleDefaultIds.length === 0) {
        effectiveReversibleDefaultIds = [];
      } else {
        const filteredDefaults = params.reversibleDefaultIds.filter((id) => optionIdSet.has(id));
        if (filteredDefaults.length > 0) {
          effectiveReversibleDefaultIds = filteredDefaults;
        }
      }
    }
    let revision: number | undefined;
    let amendmentDiff: SoundingAmendmentDiff | undefined;
    let completedIds: string[] | undefined;
    let priorDisplayOrder: readonly string[] | undefined;

    if (params.amendsId !== undefined && params.amendsId.trim().length > 0) {
      const resolvedParent = resolveSoundingFromRecords(book.records, params.amendsId);
      if (!resolvedParent) {
        throw new Error(`Cannot amend: parent sounding "${params.amendsId}" not found`);
      }
      parentIdx = book.records.findIndex((r) => r.id === resolvedParent.id);
      parent = resolvedParent;

      if (parent.status === "superseded") {
        throw new Error(
          `Cannot amend superseded sounding "${parent.id}"; amend "${parent.supersededById ?? "latest"}" instead`,
        );
      }
      if (parent.pendingAmendmentId) {
        const pendingChild = book.records.find((r) => r.id === parent!.pendingAmendmentId);
        if (
          pendingChild &&
          (pendingChild.status === "pending" || pendingChild.status === "nisi")
        ) {
          throw new Error(
            `Cannot amend "${parent.id}": concurrent pending amendment "${pendingChild.id}" already exists`,
          );
        }
      }

      if (requestedPetname && parent.petname && requestedPetname !== parent.petname) {
        throw new Error(
          `Cannot change petname from "${parent.petname}" to "${requestedPetname}" via amends_id`,
        );
      }
      effectivePetname = parent.petname ?? requestedPetname;
      if (!parent.petname && effectivePetname) {
        const collision = book.records.find((r) => r.petname === effectivePetname);
        if (collision) {
          throw new Error(
            `Petname "${effectivePetname}" is already claimed by "${collision.id}"; pass amends_id targeting that series`,
          );
        }
      }

      // Hard safety invariant (S3b): amending an irreversible record locks reversible: false
      if (!parent.reversible) {
        effectiveReversible = false;
        effectiveReversibleDefaultId = undefined;
        effectiveReversibleDefaultIds = undefined;
      }

      const questionChanged = parent.question.trim() !== params.question.trim();
      const contextChanged = (parent.context ?? "").trim() !== (params.context ?? "").trim();

      const parentOptMap = new Map(parent.options.map((o) => [o.id, o]));
      const parentApprovedIds = new Set<string>();
      if (parent.resolvedBy === "human" && parent.status !== "cancelled") {
        if (parent.chosenOptionIds && parent.chosenOptionIds.length > 0) {
          for (const cid of parent.chosenOptionIds) {
            if (cid !== SOUNDINGS_CUSTOM_OPTION_ID) {
              parentApprovedIds.add(cid);
            }
          }
        } else if (
          parent.chosenOptionId &&
          parent.chosenOptionId !== SOUNDINGS_CUSTOM_OPTION_ID
        ) {
          parentApprovedIds.add(parent.chosenOptionId);
        }
      }

      const normalizedCompleted: string[] = [];
      const completedSet = new Set<string>();
      if (params.completedIds) {
        for (const cid of params.completedIds) {
          if (optionIdSet.has(cid) && !completedSet.has(cid)) {
            completedSet.add(cid);
            normalizedCompleted.push(cid);
          }
        }
      }
      if (normalizedCompleted.length > 0) {
        completedIds = normalizedCompleted;
      }

      const unchangedApprovedIds: string[] = [];
      const patchedOptionIds: string[] = [];
      const patchedOptions: SoundingAmendmentOptionPatch[] = [];
      const addedOptionIds: string[] = [];

      for (const opt of params.options) {
        const prev = parentOptMap.get(opt.id);
        if (!prev) {
          addedOptionIds.push(opt.id);
          continue;
        }
        const changed =
          prev.label !== opt.label ||
          (prev.description ?? "") !== (opt.description ?? "") ||
          (prev.preview ?? "") !== (opt.preview ?? "");
        if (changed) {
          patchedOptionIds.push(opt.id);
          patchedOptions.push({
            id: opt.id,
            previous: { ...prev },
            current: { ...opt },
          });
        } else if (
          !questionChanged &&
          !contextChanged &&
          parentApprovedIds.has(opt.id) &&
          !completedSet.has(opt.id)
        ) {
          unchangedApprovedIds.push(opt.id);
        }
      }

      const removedOptionIds = parent.options
        .filter((o) => !optionIdSet.has(o.id))
        .map((o) => o.id);

      amendmentDiff = {
        questionChanged,
        contextChanged,
        ...(questionChanged ? { previousQuestion: parent.question } : {}),
        ...(contextChanged ? { previousContext: parent.context ?? "" } : {}),
        unchangedApprovedIds,
        newlyApprovedIds: [],
        completedIds: normalizedCompleted,
        patchedOptionIds,
        ...(patchedOptions.length > 0 ? { patchedOptions } : {}),
        addedOptionIds,
        removedOptionIds,
      };

      revision = (parent.revision ?? 1) + 1;
      priorDisplayOrder = parent.displayOrder ?? parent.options.map((o) => o.id);
    } else if (effectivePetname) {
      const collision = book.records.find((r) => r.petname === effectivePetname);
      if (collision) {
        throw new Error(
          `Petname "${effectivePetname}" is already claimed by "${collision.id}"; pass amends_id to amend the existing series`,
        );
      }
    }

    const hasAnchoredOption = params.options.some((o) => o.anchor !== undefined);
    const effectiveRandomizeOptions =
      params.randomizeOptions ?? parent?.randomizeOptions;
    const shouldPersistDisplayOrder =
      effectiveRandomizeOptions === true || hasAnchoredOption || priorDisplayOrder !== undefined;
    const displayOrder = shouldPersistDisplayOrder
      ? computeDisplayOrder(params.options, {
          randomize: effectiveRandomizeOptions === true && priorDisplayOrder === undefined,
          ...(priorDisplayOrder !== undefined ? { priorDisplayOrder } : {}),
          ...(params.rng !== undefined ? { rng: params.rng } : {}),
        })
      : undefined;

    const cleanRecommendedIds = params.recommendedIds?.filter((id) => optionIdSet.has(id));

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
      ...(effectivePetname !== undefined ? { petname: effectivePetname } : {}),
      ...(parent !== undefined ? { supersedesId: parent.id } : {}),
      ...(revision !== undefined ? { revision } : {}),
      ...(completedIds !== undefined ? { completedIds } : {}),
      ...(amendmentDiff !== undefined ? { amendmentDiff } : {}),
      question: params.question,
      ...(params.context !== undefined ? { context: params.context } : {}),
      options: params.options.map((opt) => ({ ...opt })),
      ...(params.recommendedId !== undefined ? { recommendedId: params.recommendedId } : {}),
      ...(cleanRecommendedIds && cleanRecommendedIds.length > 0
        ? { recommendedIds: cleanRecommendedIds }
        : {}),
      ...(params.rationale !== undefined ? { rationale: params.rationale } : {}),
      ...(params.confidence !== undefined ? { confidence: params.confidence } : {}),
      ...(params.ifWrong !== undefined ? { ifWrong: params.ifWrong } : {}),
      reversible: effectiveReversible,
      ...(effectiveReversible && effectiveReversibleDefaultId !== undefined
        ? { reversibleDefaultId: effectiveReversibleDefaultId }
        : {}),
      ...(effectiveReversible && effectiveReversibleDefaultIds !== undefined
        ? { reversibleDefaultIds: effectiveReversibleDefaultIds }
        : {}),
      ...(params.failClosedOptionId !== undefined
        ? { failClosedOptionId: params.failClosedOptionId }
        : {}),
      ...(params.onUnanswered !== undefined ? { onUnanswered: params.onUnanswered } : {}),
      ...(params.reversalPlan !== undefined ? { reversalPlan: params.reversalPlan } : {}),
      timeoutMs: params.timeoutMs,
      ...(params.allowOther !== undefined ? { allowOther: params.allowOther } : {}),
      ...(params.enableNote !== undefined ? { enableNote: params.enableNote } : {}),
      ...(params.enableDefer !== undefined ? { enableDefer: params.enableDefer } : {}),
      ...(params.allowMultiple !== undefined ? { allowMultiple: params.allowMultiple } : {}),
      ...(params.minSelections !== undefined ? { minSelections: params.minSelections } : {}),
      ...(params.maxSelections !== undefined ? { maxSelections: params.maxSelections } : {}),
      ...(effectiveRandomizeOptions !== undefined
        ? { randomizeOptions: effectiveRandomizeOptions }
        : {}),
      ...(displayOrder !== undefined ? { displayOrder } : {}),
      status: "pending",
      ...(params.metadata !== undefined ? { metadata: params.metadata } : {}),
    };

    if (parentIdx !== -1 && parent) {
      book.records[parentIdx] = {
        ...parent,
        pendingAmendmentId: record.id,
        updatedAt: nowMs,
      };
    }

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

    if (existing.allowMultiple) {
      return this.markDefaultedMulti(id, [optionId]);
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

  markDefaultedMulti(id: string, optionIds: readonly string[]): SoundingRecord {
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

    const { chosenOptionIds } = canonicalizeSelectedOptionIds(existing.options, optionIds);
    const selectedSet = new Set(chosenOptionIds);
    const optMap = new Map(existing.options.map((o) => [o.id, o]));
    const chosenOptionLabels = chosenOptionIds.map((cid) => optMap.get(cid)?.label ?? cid);
    const uncheckedOptionIds = existing.options
      .filter((o) => !selectedSet.has(o.id))
      .map((o) => o.id);

    const {
      chosenOptionId: _dropSingleId,
      chosenOptionLabel: _dropSingleLabel,
      ...rest
    } = existing;

    const updated: SoundingRecord = {
      ...rest,
      status: "nisi",
      resolvedBy: "reversible_default",
      chosenOptionIds,
      chosenOptionLabels,
      uncheckedOptionIds,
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
    if (existing.status === "superseded") {
      throw new Error(
        `Cannot answer superseded sounding "${id}"; answer "${existing.supersededById ?? "successor"}" instead`,
      );
    }

    let mergedNote: string | undefined;
    if (params.note === undefined) {
      mergedNote = existing.note;
    } else {
      const trimmedNote = params.note.trim();
      mergedNote = trimmedNote.length > 0 ? trimmedNote : undefined;
    }

    const isMultiMode = existing.allowMultiple === true || params.optionIds !== undefined;
    let updated: SoundingRecord;
    let resolution: Exclude<SoundingResolutionVerb, "cancelled">;
    let previousOptionId: string | undefined;
    let previousOptionIds: string[] | undefined;

    if (isMultiMode) {
      const rawIds = [
        ...(params.optionIds ?? (params.optionId !== undefined ? [params.optionId] : [])),
      ];
      if (params.isCustomAnswer && !rawIds.includes(SOUNDINGS_CUSTOM_OPTION_ID)) {
        rawIds.push(SOUNDINGS_CUSTOM_OPTION_ID);
      }

      const validOptionIds = new Set(existing.options.map((o) => o.id));
      for (const candidate of rawIds) {
        if (candidate !== SOUNDINGS_CUSTOM_OPTION_ID && !validOptionIds.has(candidate)) {
          throw new Error(`Unknown option id "${candidate}" for sounding "${id}"`);
        }
      }

      const { chosenOptionIds, hasCustom } = canonicalizeSelectedOptionIds(
        existing.options,
        rawIds,
      );
      if (hasCustom && existing.allowOther === false) {
        throw new Error(
          `Closed ballot "${id}" does not permit custom ("Other") answers`,
        );
      }
      if (existing.maxSelections !== undefined && chosenOptionIds.length > existing.maxSelections) {
        throw new Error(
          `Sounding "${id}" allows at most ${existing.maxSelections} selection(s), got ${chosenOptionIds.length}`,
        );
      }
      if (
        existing.minSelections !== undefined &&
        existing.minSelections > 0 &&
        chosenOptionIds.length < existing.minSelections &&
        !params.allowEmptyOverride
      ) {
        throw new Error(
          `Sounding "${id}" requires at least ${existing.minSelections} selection(s), got ${chosenOptionIds.length}`,
        );
      }

      const selectedSet = new Set(chosenOptionIds);
      const optMap = new Map(existing.options.map((o) => [o.id, o]));
      const customLabel =
        params.customAnswerLabel?.trim() ||
        (params.optionId === SOUNDINGS_CUSTOM_OPTION_ID ? params.optionLabel?.trim() : undefined) ||
        existing.customAnswerLabel ||
        "Other";
      const chosenOptionLabels = chosenOptionIds.map((cid) =>
        cid === SOUNDINGS_CUSTOM_OPTION_ID ? customLabel : (optMap.get(cid)?.label ?? cid),
      );
      const uncheckedOptionIds = existing.options
        .filter((o) => !selectedSet.has(o.id))
        .map((o) => o.id);

      let nextStatus: "absolute" | "overridden";
      if (existing.status === "nisi") {
        const priorIds = existing.chosenOptionIds ?? [];
        if (equalIdArrays(chosenOptionIds, priorIds)) {
          resolution = "ratified";
          nextStatus = "absolute";
        } else {
          resolution = "overridden";
          nextStatus = "overridden";
          previousOptionIds = [...priorIds];
        }
      } else if (existing.status === "overridden") {
        resolution = "overridden";
        nextStatus = "overridden";
        previousOptionIds = existing.overriddenFromOptionIds ?? existing.chosenOptionIds;
      } else {
        resolution = "answered";
        nextStatus = "absolute";
      }

      let nextAmendmentDiff = existing.amendmentDiff;
      if (nextAmendmentDiff) {
        const unchangedSet = new Set(nextAmendmentDiff.unchangedApprovedIds);
        nextAmendmentDiff = {
          ...nextAmendmentDiff,
          newlyApprovedIds: chosenOptionIds.filter(
            (cid) => cid !== SOUNDINGS_CUSTOM_OPTION_ID && !unchangedSet.has(cid),
          ),
        };
      }

      const {
        note: _priorNote,
        chosenOptionId: _dropSingleId,
        chosenOptionLabel: _dropSingleLabel,
        customAnswerLabel: _priorCustomLabel,
        isCustomAnswer: _priorIsCustom,
        ...existingClean
      } = existing;

      updated = {
        ...existingClean,
        status: nextStatus,
        resolvedBy: "human",
        chosenOptionIds,
        chosenOptionLabels,
        uncheckedOptionIds,
        answeredAt: nowMs,
        updatedAt: nowMs,
        ...(nextAmendmentDiff !== undefined ? { amendmentDiff: nextAmendmentDiff } : {}),
        ...(params.humanEditDiff !== undefined ? { humanEditDiff: params.humanEditDiff } : {}),
        ...(hasCustom ? { isCustomAnswer: true, customAnswerLabel: customLabel } : {}),
        ...(nextStatus === "absolute" ? { ratifiedAt: nowMs } : {}),
        ...(previousOptionIds !== undefined
          ? { overriddenFromOptionIds: previousOptionIds }
          : {}),
        ...(mergedNote !== undefined ? { note: mergedNote } : {}),
      };
    } else {
      const optionId = params.optionId;
      if (!optionId) {
        throw new Error(`optionId is required when answering single-select sounding "${id}"`);
      }
      const isCustomAnswer =
        params.isCustomAnswer === true || optionId === SOUNDINGS_CUSTOM_OPTION_ID;
      if (isCustomAnswer && existing.allowOther === false) {
        throw new Error(
          `Closed ballot "${id}" does not permit custom ("Other") answers`,
        );
      }

      const matchedOption = existing.options.find((o) => o.id === optionId);
      const resolvedLabel = params.optionLabel ?? matchedOption?.label ?? optionId;

      let nextStatus: "absolute" | "overridden";
      if (existing.status === "nisi") {
        if (optionId === existing.chosenOptionId) {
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

      let nextAmendmentDiff = existing.amendmentDiff;
      if (nextAmendmentDiff && optionId !== SOUNDINGS_CUSTOM_OPTION_ID) {
        const unchangedSet = new Set(nextAmendmentDiff.unchangedApprovedIds);
        nextAmendmentDiff = {
          ...nextAmendmentDiff,
          newlyApprovedIds: unchangedSet.has(optionId) ? [] : [optionId],
        };
      }

      const { note: _priorNote, ...existingWithoutNote } = existing;
      updated = {
        ...existingWithoutNote,
        status: nextStatus,
        resolvedBy: "human",
        chosenOptionId: optionId,
        chosenOptionLabel: resolvedLabel,
        answeredAt: nowMs,
        updatedAt: nowMs,
        ...(nextAmendmentDiff !== undefined ? { amendmentDiff: nextAmendmentDiff } : {}),
        ...(params.humanEditDiff !== undefined ? { humanEditDiff: params.humanEditDiff } : {}),
        ...(isCustomAnswer ? { isCustomAnswer: true } : {}),
        ...(nextStatus === "absolute" ? { ratifiedAt: nowMs } : {}),
        ...(previousOptionId !== undefined ? { overriddenFromOptionId: previousOptionId } : {}),
        ...(mergedNote !== undefined ? { note: mergedNote } : {}),
      };
    }

    let supersededRecord: SoundingRecord | undefined;
    if (existing.supersedesId) {
      const parentIdx = book.records.findIndex((r) => r.id === existing.supersedesId);
      if (parentIdx !== -1) {
        const parent = book.records[parentIdx]!;
        const { pendingAmendmentId: _dropPending, ...parentClean } = parent;
        supersededRecord = {
          ...parentClean,
          status: "superseded",
          supersededById: updated.id,
          updatedAt: nowMs,
        };
        book.records[parentIdx] = supersededRecord;
      }
    }

    book.records[idx] = updated;
    book.updatedAt = nowMs;
    this.writeBook(book);
    return {
      record: updated,
      resolution,
      ...(previousOptionId !== undefined ? { previousOptionId } : {}),
      ...(previousOptionIds !== undefined ? { previousOptionIds } : {}),
      ...(supersededRecord !== undefined ? { supersededRecord } : {}),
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
    return this.revoke(id, note).record;
  }

  markLapsed(
    id: string,
    opts: { failClosedOptionId?: string; fastPathReason?: string } = {},
  ): SoundingRecord {
    const book = this.readBook();
    const nowMs = this.now();
    const idx = book.records.findIndex((r) => r.id === id);
    if (idx === -1) {
      throw new Error(`Sounding "${id}" not found`);
    }
    const existing = book.records[idx]!;
    const failClosedOptionId = opts.failClosedOptionId ?? existing.failClosedOptionId;
    const fastPathReason = opts.fastPathReason;
    const nextMetadata: Record<string, unknown> | undefined =
      existing.metadata || failClosedOptionId !== undefined || fastPathReason !== undefined
        ? {
            ...(existing.metadata ?? {}),
            ...(failClosedOptionId !== undefined ? { failClosedOptionId } : {}),
            ...(fastPathReason !== undefined ? { fastPathReason } : {}),
          }
        : undefined;

    const updated: SoundingRecord = {
      ...existing,
      status: "lapsed",
      lapsedAt: nowMs,
      updatedAt: nowMs,
      ...(failClosedOptionId !== undefined ? { failClosedOptionId } : {}),
      ...(fastPathReason !== undefined ? { fastPathReason } : {}),
      ...(nextMetadata !== undefined ? { metadata: nextMetadata } : {}),
    };

    if (existing.supersedesId) {
      const parentIdx = book.records.findIndex((r) => r.id === existing.supersedesId);
      if (parentIdx !== -1) {
        const parent = book.records[parentIdx]!;
        if (parent.pendingAmendmentId === existing.id) {
          const { pendingAmendmentId: _dropPending, ...parentClean } = parent;
          book.records[parentIdx] = {
            ...parentClean,
            updatedAt: nowMs,
          };
        }
      }
    }

    book.records[idx] = updated;
    book.updatedAt = nowMs;
    this.writeBook(book);
    return updated;
  }

  revoke(idOrPetname: string, note?: string): RevokeSoundingOutcome {
    const book = this.readBook();
    const nowMs = this.now();
    const resolved = resolveSoundingFromRecords(book.records, idOrPetname);
    if (!resolved) {
      throw new Error(`Sounding "${idOrPetname}" not found`);
    }
    const idx = book.records.findIndex((r) => r.id === resolved.id);
    const existing = book.records[idx]!;
    if (existing.status === "superseded") {
      throw new Error(
        `Cannot revoke superseded sounding "${existing.id}"; revoke "${existing.supersededById ?? "successor"}" instead`,
      );
    }

    const previousOptionId = existing.chosenOptionId;
    const previousOptionIds = existing.chosenOptionIds
      ? [...existing.chosenOptionIds]
      : undefined;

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

    if (existing.supersedesId) {
      const parentIdx = book.records.findIndex((r) => r.id === existing.supersedesId);
      if (parentIdx !== -1) {
        const parent = book.records[parentIdx]!;
        if (parent.pendingAmendmentId === existing.id) {
          const { pendingAmendmentId: _dropPending, ...parentClean } = parent;
          book.records[parentIdx] = {
            ...parentClean,
            updatedAt: nowMs,
          };
        }
      }
    }

    book.updatedAt = nowMs;
    this.writeBook(book);
    return {
      record: updated,
      ...(previousOptionId !== undefined ? { previousOptionId } : {}),
      ...(previousOptionIds !== undefined ? { previousOptionIds } : {}),
    };
  }

  clearResolved(): number {
    const book = this.readBook();
    const nowMs = this.now();
    let archived = 0;
    const nextRecords = book.records.map((r) => {
      if (
        r.archivedAt === undefined &&
        r.status !== "pending" &&
        r.status !== "nisi"
      ) {
        archived++;
        return {
          ...r,
          archivedAt: nowMs,
        };
      }
      return r;
    });
    if (archived > 0) {
      book.records = nextRecords;
      book.updatedAt = nowMs;
      this.writeBook(book);
    }
    return archived;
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
      supersededCount: counts.superseded,
      lapsedCount: counts.lapsed,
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
