import { Type, type Static } from "typebox";

export const SOUNDINGS_PROTOCOL_VERSION = 1 as const;
export const SOUNDINGS_VERSION = "0.2.0" as const;
export const SOUNDINGS_STATUS_KEY = "pi-soundings" as const;
export const SOUNDINGS_DEFAULT_TIMEOUT_MS = 120_000;
export const SOUNDINGS_AWAY_IDLE_MS = 900_000;
export const SOUNDINGS_DEFAULT_IDLE_RESUME_MS = 900_000;
export const SOUNDINGS_CUSTOM_OPTION_ID = "__custom__" as const;

export type SoundingResolutionOrigin = "human" | "reversible_default" | "queued_pending";
export type SoundingOriginatorKind = "worker" | "oversight" | "extension";
export type SoundingVisibility = "workspace" | "session";
export type SoundingsTimestampMode = "age" | "clock" | "off";
export type SoundingStatus =
  | "pending"
  | "nisi"
  | "absolute"
  | "overridden"
  | "cancelled"
  | "superseded"
  | "lapsed";
export type SoundingResolutionVerb = "answered" | "ratified" | "overridden" | "cancelled";
export type SoundingOptionAnchor = "top" | "bottom";
export type SoundingHailUnansweredPolicy = "lapse" | "park";

export interface SoundingsPreferences {
  showAuthor: boolean;
  showTimestamp: SoundingsTimestampMode;
  idleResumeMs: number | null;
  enableDefer: boolean;
  allowOther: boolean;
  enableNote: boolean;
  crossSessionWatch: boolean;
  keystrokeSyncCooldownMs: number;
  randomizeOptions: boolean;
  confirmEmptyMultiSelect: boolean;
}

export const SoundingOptionSchema = Type.Object({
  id: Type.String({
    description: "Stable identifier for this option (e.g. 'sqlite' or 'option_a')",
  }),
  label: Type.String({
    description: "Short human-readable label for the choice",
  }),
  description: Type.Optional(
    Type.String({
      description: "Optional rationale or trade-off description shown below the label",
    }),
  ),
  preview: Type.Optional(
    Type.String({
      description: "Optional concise preview of the action taken when this option is selected",
    }),
  ),
  anchor: Type.Optional(
    Type.Unsafe<SoundingOptionAnchor>({
      type: "string",
      enum: ["top", "bottom"],
      description:
        "Optional ballot position anchor ('top' or 'bottom') honored when randomize_options is true.",
    }),
  ),
});

export const TakeSoundingParamsSchema = Type.Object({
  question: Type.String({
    description: "The decision question to ask the human",
  }),
  context: Type.Optional(
    Type.String({
      description: "Optional brief background or context for the decision",
    }),
  ),
  options: Type.Array(SoundingOptionSchema, {
    minItems: 1,
    description: "Available choices for the human to pick from",
  }),
  recommended_id: Type.Optional(
    Type.String({
      description: "Option id you recommend, if any",
    }),
  ),
  rationale: Type.Optional(
    Type.String({
      description:
        "Concise evidence-backed reason for recommended_id (aim <= 15 words; rendered on card)",
    }),
  ),
  confidence: Type.Optional(
    Type.String({
      description:
        "Confidence anchor with its because-clause (e.g. '0.85 — because tests passed')",
    }),
  ),
  if_wrong: Type.Optional(
    Type.String({
      description:
        "Concrete falsifier naming what observation would flip the recommendation (aim <= 15 words)",
    }),
  ),
  reversible: Type.Boolean({
    description:
      "True only if proceeding with reversible_default_id on timeout or away state is safely reversible. Must be false for irreversible actions.",
  }),
  reversible_default_id: Type.Optional(
    Type.String({
      description:
        "Option id to adopt provisionally (nisi) if the human is away or the countdown expires. Honored only when reversible is true.",
    }),
  ),
  reversal_plan: Type.Optional(
    Type.String({
      description:
        "Concrete steps to undo or swap away from the provisional default if the human overrides it later in /soundings",
    }),
  ),
  timeout_ms: Type.Optional(
    Type.Number({
      description:
        "Countdown duration in milliseconds when the human is present (defaults to 120000 ms)",
    }),
  ),
  background: Type.Optional(
    Type.Boolean({
      description:
        "If true, skip interactive waiting: reversible questions with a declared reversible_default_id fast-path to nisi; all others queue as pending in /soundings",
    }),
  ),
  allow_other: Type.Optional(
    Type.Boolean({
      description:
        "Whether to include a '0. Other — write custom response' choice alongside the listed options (default: true). Set false for strict closed-set ballots.",
    }),
  ),
  enable_note: Type.Optional(
    Type.Boolean({
      description:
        "Whether to allow attaching a free-text note ('n' shortcut) to any chosen option (default: true).",
    }),
  ),
  enable_defer: Type.Optional(
    Type.Boolean({
      description:
        "Whether to show and activate the 'd' shortcut to defer this card to /soundings (default: true).",
    }),
  ),
  authored_by: Type.Optional(
    Type.String({
      description:
        "Optional seat alias or author identifier signing this sounding (defaults to runtime SEAT_ALIAS when set).",
    }),
  ),
  visibility: Type.Optional(
    Type.String({
      description:
        "Optional visibility scope: 'workspace' (default, shared across seats in cwd) or 'session' (scoped to this session).",
    }),
  ),
  allow_multiple: Type.Optional(
    Type.Boolean({
      description:
        "If true, render checkboxes so the human can select zero or more options instead of a single choice (default: false).",
    }),
  ),
  min_selections: Type.Optional(
    Type.Number({
      description:
        "Minimum number of selections when allow_multiple is true (default: 1 on fresh cards; set 0 for optional/none-of-these).",
    }),
  ),
  max_selections: Type.Optional(
    Type.Number({
      description: "Optional maximum number of selections when allow_multiple is true.",
    }),
  ),
  recommended_ids: Type.Optional(
    Type.Array(Type.String(), {
      description: "Option ids recommended as a batch when allow_multiple is true.",
    }),
  ),
  reversible_default_ids: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Option ids to adopt provisionally (nisi) when allow_multiple is true and reversible is true.",
    }),
  ),
  randomize_options: Type.Optional(
    Type.Boolean({
      description:
        "If true, shuffle middle-pool options once at creation (preserving anchor: 'top'/'bottom' and '0. Other').",
    }),
  ),
  petname: Type.Optional(
    Type.String({
      description:
        "Optional living-series handle (normalized to uppercase SND-<HANDLE>, e.g. 'SND-PUBLIC-PODCASTS').",
    }),
  ),
  amends_id: Type.Optional(
    Type.String({
      description:
        "Prior sounding id (snd-...) or petname (SND-...) being amended into a new immutable revision.",
    }),
  ),
  supersedes_id: Type.Optional(
    Type.String({
      description: "Alias for amends_id.",
    }),
  ),
  completed_ids: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "Option ids already fulfilled from an amended record (rendered read-only as completed instead of pre-checked).",
    }),
  ),
});

export const ListSoundingsParamsSchema = Type.Object({
  actionable_only: Type.Optional(
    Type.Boolean({
      description:
        "If true, return only pending and provisional (nisi) soundings (default: false).",
    }),
  ),
  status: Type.Optional(
    Type.String({
      description:
        "Optional status filter: pending | nisi | absolute | overridden | cancelled | superseded | lapsed.",
    }),
  ),
  authored_by: Type.Optional(
    Type.String({
      description: "Optional filter matching the originating seat alias (authoredBy).",
    }),
  ),
  limit: Type.Optional(
    Type.Number({
      description: "Maximum number of newest records to return (default: 20).",
    }),
  ),
});

export const GetSoundingParamsSchema = Type.Object({
  sounding_id: Type.String({
    description: "Sounding id ('snd-...') or petname ('SND-...') to look up.",
  }),
});

export type ListSoundingsInput = Static<typeof ListSoundingsParamsSchema>;
export type GetSoundingInput = Static<typeof GetSoundingParamsSchema>;

export type SoundingOption = Static<typeof SoundingOptionSchema>;
export type TakeSoundingInput = Static<typeof TakeSoundingParamsSchema>;

export interface SoundingChosenOptionDetail {
  id: string;
  label: string;
  description?: string;
  preview?: string;
}

export interface SoundingAmendmentOptionPatch {
  id: string;
  previous: SoundingOption;
  current: SoundingOption;
}

export interface SoundingAmendmentDiff {
  questionChanged: boolean;
  contextChanged: boolean;
  previousQuestion?: string;
  previousContext?: string;
  unchangedApprovedIds: string[];
  newlyApprovedIds: string[];
  completedIds: string[];
  patchedOptionIds: string[];
  patchedOptions?: SoundingAmendmentOptionPatch[];
  addedOptionIds: string[];
  removedOptionIds: string[];
}

export interface SoundingHumanEditDiff {
  previousQuestion?: string;
  question?: string;
  previousContext?: string;
  context?: string;
  editedAt: number;
}

export interface SoundingRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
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
  supersedesId?: string;
  supersededById?: string;
  revision?: number;
  pendingAmendmentId?: string;
  completedIds?: string[];
  amendmentDiff?: SoundingAmendmentDiff;
  humanEditDiff?: SoundingHumanEditDiff;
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
  displayOrder?: string[];
  status: SoundingStatus;
  resolvedBy?: SoundingResolutionOrigin;
  chosenOptionId?: string;
  chosenOptionLabel?: string;
  chosenOptionIds?: string[];
  chosenOptionLabels?: string[];
  uncheckedOptionIds?: string[];
  customAnswerLabel?: string;
  isCustomAnswer?: boolean;
  note?: string;
  defaultedAt?: number;
  answeredAt?: number;
  ratifiedAt?: number;
  lapsedAt?: number;
  archivedAt?: number;
  fastPathReason?: string;
  overriddenFromOptionId?: string;
  overriddenFromOptionIds?: string[];
  metadata?: Record<string, unknown>;
}

export interface SoundingBookFile {
  version: 1;
  cwd: string;
  updatedAt: number;
  records: SoundingRecord[];
}

export interface SoundingBookCounts {
  pending: number;
  nisi: number;
  absolute: number;
  overridden: number;
  cancelled: number;
  superseded: number;
  lapsed: number;
  actionable: number;
  total: number;
}

/**
 * Inbound snapshot from pi-bearings (pi:bearings:turn, protocol: 1).
 */
export interface BearingsTurnSnapshot {
  protocol: 1;
  source: string;
  sessionId?: string;
  triggerSource:
    | "human_interactive"
    | "peer_wake"
    | "async_callback"
    | "rpc_or_cron"
    | "headless_print";
  triggerSender?: string;
  humanPresent?: boolean;
  humanIdleMs: number | null;
  paneAttached: boolean | null;
  terminalFocused: boolean | null;
  lastKeystrokeAgeMs?: number | null;
  editorDraftLength?: number;
  draftStartedBeforePrevEndMs?: number | null;
  queuedBeforePrevEndMs?: number | null;
  timestamp: number;
}

export interface PresenceAssessment {
  away: boolean;
  reason?: string;
  snapshot: BearingsTurnSnapshot | null;
}

/**
 * Outbound / inbound event contracts on pi.events (protocol: 1).
 */
export interface SoundingsAskedEvent {
  protocol: 1;
  source: "pi-soundings";
  soundingId: string;
  sessionId?: string;
  requester?: string;
  originatorKind?: SoundingOriginatorKind;
  originatorLabel?: string;
  authoredBy?: string;
  authoredModel?: string;
  visibility?: SoundingVisibility;
  petname?: string;
  supersedesId?: string;
  revision?: number;
  question: string;
  options: SoundingOption[];
  reversible: boolean;
  reversibleDefaultId?: string;
  reversibleDefaultIds?: string[];
  recommendedIds?: string[];
  allowMultiple?: boolean;
  minSelections?: number;
  maxSelections?: number;
  randomizeOptions?: boolean;
  displayOrder?: string[];
  allowOther?: boolean;
  enableNote?: boolean;
  amendmentDiff?: SoundingAmendmentDiff;
  status: "pending";
  metadata?: Record<string, unknown>;
  timestamp: number;
}

export interface SoundingsDefaultedEvent {
  protocol: 1;
  source: "pi-soundings";
  soundingId: string;
  sessionId?: string;
  requester?: string;
  originatorKind?: SoundingOriginatorKind;
  originatorLabel?: string;
  authoredBy?: string;
  petname?: string;
  supersedesId?: string;
  revision?: number;
  question: string;
  status: "nisi";
  resolvedBy: "reversible_default";
  allowMultiple?: boolean;
  chosenOptionId?: string;
  chosenOptionLabel?: string;
  chosenOptionIds?: string[];
  chosenOptionLabels?: string[];
  uncheckedOptionIds?: string[];
  reversalPlan?: string;
  fastPathReason?: string;
  metadata?: Record<string, unknown>;
  timestamp: number;
}

export interface SoundingsAnsweredEvent {
  protocol: 1;
  source: "pi-soundings";
  soundingId: string;
  sessionId?: string;
  requester?: string;
  originatorKind?: SoundingOriginatorKind;
  originatorLabel?: string;
  authoredBy?: string;
  petname?: string;
  supersedesId?: string;
  supersededById?: string;
  revision?: number;
  question: string;
  status: "absolute" | "overridden" | "cancelled";
  resolution: SoundingResolutionVerb;
  resolvedBy: "human";
  allowMultiple?: boolean;
  chosenOptionId?: string;
  chosenOptionLabel?: string;
  chosenOptionIds?: string[];
  chosenOptionLabels?: string[];
  uncheckedOptionIds?: string[];
  isCustomAnswer?: boolean;
  previousOptionId?: string;
  previousOptionIds?: string[];
  reversalPlan?: string;
  note?: string;
  amendmentDiff?: SoundingAmendmentDiff;
  humanEditDiff?: SoundingHumanEditDiff;
  metadata?: Record<string, unknown>;
  timestamp: number;
}

export interface SoundingsAskEvent {
  protocol: 1;
  source: string;
  /** Optional caller-assigned soundingId for correlation without waiting for `pi:soundings:asked`. */
  id?: string;
  sessionId?: string;
  originatorKind?: SoundingOriginatorKind;
  originatorLabel?: string;
  originatorRole?: string;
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
  reversalPlan?: string;
  timeoutMs?: number;
  allowOther?: boolean;
  enableNote?: boolean;
  enableDefer?: boolean;
  allowMultiple?: boolean;
  minSelections?: number;
  maxSelections?: number;
  randomizeOptions?: boolean;
  metadata?: Record<string, unknown>;
}

export interface SoundingResolutionSummary {
  soundingId: string;
  question: string;
  context?: string;
  originatorKind?: SoundingOriginatorKind;
  originatorLabel?: string;
  authoredBy?: string;
  authoredModel?: string;
  visibility?: SoundingVisibility;
  petname?: string;
  revision?: number;
  supersedesId?: string;
  supersededById?: string;
  pendingAmendmentId?: string;
  status: SoundingStatus;
  resolvedBy?: SoundingResolutionOrigin;
  allowMultiple?: boolean;
  chosenOptionId?: string;
  chosenOptionLabel?: string;
  chosenOptionDescription?: string;
  chosenOptionPreview?: string;
  chosenOptionIds?: string[];
  chosenOptionLabels?: string[];
  chosenOptionDetails?: SoundingChosenOptionDetail[];
  uncheckedOptionIds?: string[];
  scopeTruncated?: boolean;
  isCustomAnswer?: boolean;
  note?: string;
  reversible: boolean;
  reversalPlan?: string;
  createdAt: number;
  updatedAt: number;
  answeredAt?: number;
}

export interface SoundingsQueryRequest {
  protocol: 1;
  requester: string;
  soundingId?: string;
  sessionId?: string;
  resolvedBy?: SoundingResolutionOrigin;
  reply?: (result: SoundingsQueryResult) => void;
}

export interface SoundingsQueryResult {
  protocol: 1;
  source: "pi-soundings";
  sessionId?: string;
  records: SoundingResolutionSummary[];
  timestamp: number;
}

export interface TakeSoundingToolDetails {
  soundingId: string;
  question: string;
  status: SoundingStatus;
  resolvedBy: SoundingResolutionOrigin | "cancelled";
  reversible: boolean;
  allowMultiple?: boolean;
  chosenOptionId?: string;
  chosenOptionLabel?: string;
  chosenOptionIds?: string[];
  chosenOptionLabels?: string[];
  uncheckedOptionIds?: string[];
  petname?: string;
  supersedesId?: string;
  revision?: number;
  isCustomAnswer?: boolean;
  note?: string;
  reversalPlan?: string;
  fastPathReason?: string;
}

export interface SoundingsLapsedEvent {
  protocol: 1;
  source: "pi-soundings";
  soundingId: string;
  sessionId?: string;
  requester?: string;
  originatorKind?: SoundingOriginatorKind;
  originatorLabel?: string;
  authoredBy?: string;
  question: string;
  status: "lapsed";
  failClosedOptionId?: string;
  fastPathReason?: string;
  metadata?: Record<string, unknown>;
  timestamp: number;
}

export interface SoundingsHailResult {
  status: "answered" | "cancelled" | "lapsed" | "parked" | "unavailable";
  soundingId?: string;
  chosenOptionId?: string;
  chosenOptionLabel?: string;
  isCustomAnswer?: boolean;
  note?: string;
  fastPathReason?: string;
}

export interface SoundingsHailEvent {
  protocol: 1;
  source: string;
  id?: string;
  sessionId?: string;
  originatorKind?: SoundingOriginatorKind;
  originatorLabel?: string;
  originatorRole?: string;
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
  timeoutMs?: number;
  failClosedOptionId?: string;
  onUnanswered?: SoundingHailUnansweredPolicy;
  allowOther?: boolean;
  enableNote?: boolean;
  enableDefer?: boolean;
  metadata?: Record<string, unknown>;
  claim: (promise: Promise<SoundingsHailResult>) => void;
}
