import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  SOUNDINGS_AWAY_IDLE_MS,
  SOUNDINGS_PROTOCOL_VERSION,
  type BearingsTurnSnapshot,
  type PresenceAssessment,
} from "./types.ts";

export interface PresenceBridgeOptions {
  awayFastPathMs?: number;
  now?: () => number;
}

export interface AssessPresenceInput {
  hasUI: boolean;
  background?: boolean;
  sessionId?: string;
  nowMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseBearingsTurnEvent(raw: unknown): BearingsTurnSnapshot | null {
  if (!isRecord(raw)) return null;
  if (raw.protocol !== SOUNDINGS_PROTOCOL_VERSION) return null;
  if (typeof raw.source !== "string") return null;
  if (typeof raw.triggerSource !== "string") return null;
  if (typeof raw.timestamp !== "number" || !Number.isFinite(raw.timestamp)) return null;

  const humanIdleMs =
    typeof raw.humanIdleMs === "number" && Number.isFinite(raw.humanIdleMs)
      ? raw.humanIdleMs
      : null;
  const paneAttached =
    typeof raw.paneAttached === "boolean" ? raw.paneAttached : null;
  const terminalFocused =
    typeof raw.terminalFocused === "boolean" ? raw.terminalFocused : null;
  const queuedBeforePrevEndMs =
    typeof raw.queuedBeforePrevEndMs === "number" &&
    Number.isFinite(raw.queuedBeforePrevEndMs)
      ? raw.queuedBeforePrevEndMs
      : null;

  return {
    protocol: 1,
    source: raw.source,
    ...(typeof raw.sessionId === "string" ? { sessionId: raw.sessionId } : {}),
    triggerSource: raw.triggerSource as BearingsTurnSnapshot["triggerSource"],
    ...(typeof raw.triggerSender === "string"
      ? { triggerSender: raw.triggerSender }
      : {}),
    humanIdleMs,
    paneAttached,
    terminalFocused,
    queuedBeforePrevEndMs,
    timestamp: raw.timestamp,
  };
}

export class PresenceBridge {
  private readonly awayFastPathMs: number;
  private readonly now: () => number;
  private latestSnapshot: BearingsTurnSnapshot | null = null;
  private lastLocalHumanActivityAt: number | null = null;

  constructor(options: PresenceBridgeOptions = {}) {
    this.awayFastPathMs = options.awayFastPathMs ?? SOUNDINGS_AWAY_IDLE_MS;
    this.now = options.now ?? (() => Date.now());
  }

  observeTurnEvent(raw: unknown, currentSessionId?: string): BearingsTurnSnapshot | null {
    const parsed = parseBearingsTurnEvent(raw);
    if (!parsed) return null;
    if (
      parsed.sessionId &&
      currentSessionId &&
      parsed.sessionId !== currentSessionId
    ) {
      return null;
    }
    this.latestSnapshot = parsed;
    return parsed;
  }

  recordLocalHumanActivity(atMs?: number): void {
    this.lastLocalHumanActivityAt = atMs ?? this.now();
  }

  getLastLocalHumanActivityAt(): number | null {
    return this.lastLocalHumanActivityAt;
  }

  getLatestSnapshot(): BearingsTurnSnapshot | null {
    return this.latestSnapshot;
  }

  clear(): void {
    this.latestSnapshot = null;
    this.lastLocalHumanActivityAt = null;
  }

  query(pi: Pick<ExtensionAPI, "events">, sessionId?: string): void {
    pi.events?.emit?.("pi:bearings:query", {
      protocol: SOUNDINGS_PROTOCOL_VERSION,
      requester: "pi-soundings",
      ...(sessionId ? { sessionId } : {}),
    });
  }

  assess(input: AssessPresenceInput): PresenceAssessment {
    const snapshot = this.latestSnapshot;
    const nowMs = input.nowMs ?? this.now();

    if (input.background === true) {
      return {
        away: true,
        reason: "background=true",
        snapshot,
      };
    }

    if (!input.hasUI) {
      return {
        away: true,
        reason: "non-interactive (no UI)",
        snapshot,
      };
    }

    if (
      snapshot &&
      (!snapshot.sessionId ||
        !input.sessionId ||
        snapshot.sessionId === input.sessionId)
    ) {
      const localIdleMs =
        this.lastLocalHumanActivityAt !== null
          ? Math.max(0, nowMs - this.lastLocalHumanActivityAt)
          : null;
      const localActivityIsNewer =
        this.lastLocalHumanActivityAt !== null &&
        this.lastLocalHumanActivityAt > snapshot.timestamp;

      if (snapshot.paneAttached === false && !localActivityIsNewer) {
        return {
          away: true,
          reason: "pane detached (pi:bearings:turn)",
          snapshot,
        };
      }

      if (snapshot.humanIdleMs !== null) {
        const effectiveIdleMs =
          localIdleMs !== null
            ? Math.min(snapshot.humanIdleMs, localIdleMs)
            : snapshot.humanIdleMs;
        if (effectiveIdleMs >= this.awayFastPathMs) {
          return {
            away: true,
            reason: `human idle ${Math.round(effectiveIdleMs / 60_000)}m (pi:bearings:turn)`,
            snapshot,
          };
        }
      }
    }

    return {
      away: false,
      snapshot,
    };
  }
}
