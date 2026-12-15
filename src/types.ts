import { Type, type Static } from "typebox";

export const SOUNDINGS_PROTOCOL_VERSION = 1 as const;
export const SOUNDINGS_VERSION = "0.1.0" as const;
export const SOUNDINGS_STATUS_KEY = "pi-soundings" as const;
export const SOUNDINGS_DEFAULT_TIMEOUT_MS = 120_000;
export const SOUNDINGS_AWAY_IDLE_MS = 900_000;

export type SoundingResolutionOrigin = "human" | "reversible_default" | "queued_pending";
export type SoundingStatus = "pending" | "nisi" | "absolute" | "overridden" | "cancelled";
export type SoundingResolutionVerb = "answered" | "ratified" | "overridden" | "cancelled";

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
        "If true, skip interactive waiting: reversible questions fast-path to nisi; irreversible questions queue as pending in /soundings",
    }),
  ),
});

export type SoundingOption = Static<typeof SoundingOptionSchema>;
export type TakeSoundingInput = Static<typeof TakeSoundingParamsSchema>;

export interface SoundingRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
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
  status: SoundingStatus;
  resolvedBy?: SoundingResolutionOrigin;
  chosenOptionId?: string;
  chosenOptionLabel?: string;
  note?: string;
  defaultedAt?: number;
  answeredAt?: number;
  ratifiedAt?: number;
  overriddenFromOptionId?: string;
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
  humanIdleMs: number | null;
  paneAttached: boolean | null;
  terminalFocused: boolean | null;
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
  question: string;
  options: SoundingOption[];
  reversible: boolean;
  reversibleDefaultId?: string;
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
  status: "nisi";
  resolvedBy: "reversible_default";
  chosenOptionId: string;
  chosenOptionLabel: string;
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
  status: "absolute" | "overridden" | "cancelled";
  resolution: SoundingResolutionVerb;
  resolvedBy: "human";
  chosenOptionId?: string;
  chosenOptionLabel?: string;
  previousOptionId?: string;
  reversalPlan?: string;
  note?: string;
  metadata?: Record<string, unknown>;
  timestamp: number;
}

export interface SoundingsAskEvent {
  protocol: 1;
  source: string;
  id?: string;
  sessionId?: string;
  question: string;
  context?: string;
  options: SoundingOption[];
  recommendedId?: string;
  reversible: boolean;
  reversibleDefaultId?: string;
  reversalPlan?: string;
  timeoutMs?: number;
  metadata?: Record<string, unknown>;
}

export interface TakeSoundingToolDetails {
  soundingId: string;
  question: string;
  status: SoundingStatus;
  resolvedBy: SoundingResolutionOrigin | "cancelled";
  reversible: boolean;
  chosenOptionId?: string;
  chosenOptionLabel?: string;
  note?: string;
  reversalPlan?: string;
  fastPathReason?: string;
}
