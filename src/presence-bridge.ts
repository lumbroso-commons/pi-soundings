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

const SYNTHETIC_WAKE_PREFIX =
  /^(?:\[(?:wake|async|cron)(?:\s+from\s+[^\]:\n]+)?\]|FOUNDING INVITATION\s+from\s+)/i;

export function isSyntheticWakeText(text: string): boolean {
  return SYNTHETIC_WAKE_PREFIX.test(text.trimStart());
}

export function parseBearingsTurnEvent(raw: unknown): BearingsTurnSnapshot | null {
  if (!isRecord(raw)) return null;
  if (raw.protocol !== SOUNDINGS_PROTOCOL_VERSION) return null;
  if (typeof raw.source !== "string") return null;
  if (typeof raw.triggerSource !== "string") return null;
  if (typeof raw.timestamp !== "number" || !Number.isFinite(raw.timestamp)) return null;

  const humanPresent =
    typeof raw.humanPresent === "boolean" ? raw.humanPresent : undefined;
  const humanIdleMs =
    typeof raw.humanIdleMs === "number" && Number.isFinite(raw.humanIdleMs)
      ? raw.humanIdleMs
      : null;
  const paneAttached =
    typeof raw.paneAttached === "boolean" ? raw.paneAttached : null;
  const terminalFocused =
    typeof raw.terminalFocused === "boolean" ? raw.terminalFocused : null;
  const rawKeystrokeAge =
    typeof raw.lastKeystrokeAgeMs === "number" && Number.isFinite(raw.lastKeystrokeAgeMs)
      ? raw.lastKeystrokeAgeMs
      : typeof raw.keystrokeIdleMs === "number" && Number.isFinite(raw.keystrokeIdleMs)
        ? raw.keystrokeIdleMs
        : null;
  const editorDraftLength =
    typeof raw.editorDraftLength === "number" && Number.isFinite(raw.editorDraftLength)
      ? raw.editorDraftLength
      : undefined;
  const draftStartedBeforePrevEndMs =
    typeof raw.draftStartedBeforePrevEndMs === "number" &&
    Number.isFinite(raw.draftStartedBeforePrevEndMs)
      ? raw.draftStartedBeforePrevEndMs
      : raw.draftStartedBeforePrevEndMs === null
        ? null
        : undefined;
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
    ...(humanPresent !== undefined ? { humanPresent } : {}),
    humanIdleMs,
    paneAttached,
    terminalFocused,
    lastKeystrokeAgeMs: rawKeystrokeAge,
    ...(editorDraftLength !== undefined ? { editorDraftLength } : {}),
    ...(draftStartedBeforePrevEndMs !== undefined ? { draftStartedBeforePrevEndMs } : {}),
    queuedBeforePrevEndMs,
    timestamp: raw.timestamp,
  };
}

export class PresenceBridge {
  private readonly awayFastPathMs: number;
  private readonly now: () => number;
  private latestSnapshot: BearingsTurnSnapshot | null = null;
  private lastLocalHumanActivityAt: number | null = null;
  private lastLocalKeystrokeAt: number | null = null;
  private preKeystrokeRevertAt: number | null = null;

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

  observeTerminalInput(data: string, atMs?: number): void {
    if (!data) return;
    const stripped = data.replace(/\x1b\[[IO]/g, "");
    if (stripped.length === 0) return;
    const ts = atMs ?? this.now();
    if (this.preKeystrokeRevertAt === null) {
      this.preKeystrokeRevertAt = this.lastLocalKeystrokeAt;
    }
    this.lastLocalKeystrokeAt = ts;
  }

  observeInputEvent(
    event: { source?: string; text?: string },
    atMs?: number,
  ): void {
    const ts = atMs ?? this.now();
    const text = event.text ?? "";
    if (event.source === "interactive" && isSyntheticWakeText(text)) {
      // Synthetic wake typed via tmux send-keys: roll back pending keystroke burst.
      this.lastLocalKeystrokeAt = this.preKeystrokeRevertAt;
      this.preKeystrokeRevertAt = null;
      return;
    }
    this.preKeystrokeRevertAt = null;
    if (event.source === "interactive" && text.trim().length > 0) {
      this.recordLocalHumanActivity(ts);
    }
  }

  recordLocalHumanActivity(atMs?: number): void {
    this.lastLocalHumanActivityAt = atMs ?? this.now();
    this.preKeystrokeRevertAt = null;
  }

  recordLocalKeystroke(atMs?: number): void {
    this.lastLocalKeystrokeAt = atMs ?? this.now();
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
    this.lastLocalKeystrokeAt = null;
    this.preKeystrokeRevertAt = null;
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
      const localKeystrokeIdleMs =
        this.lastLocalKeystrokeAt !== null
          ? Math.max(0, nowMs - this.lastLocalKeystrokeAt)
          : null;
      const localActivityIsNewer =
        (this.lastLocalHumanActivityAt !== null &&
          this.lastLocalHumanActivityAt > snapshot.timestamp) ||
        (this.lastLocalKeystrokeAt !== null &&
          this.lastLocalKeystrokeAt > snapshot.timestamp);

      // pi-bearings v0.3.5 draftStartedBeforePrevEndMs / editorDraftLength signals active composition.
      if (
        (snapshot.draftStartedBeforePrevEndMs !== undefined &&
          snapshot.draftStartedBeforePrevEndMs !== null) ||
        (snapshot.editorDraftLength !== undefined && snapshot.editorDraftLength > 0)
      ) {
        return {
          away: false,
          snapshot,
        };
      }

      // pi-bearings v0.3.5 canonical humanPresent boolean (honoring newer local activity).
      if (typeof snapshot.humanPresent === "boolean") {
        if (snapshot.humanPresent || localActivityIsNewer) {
          return {
            away: false,
            snapshot,
          };
        }
        return {
          away: true,
          reason:
            snapshot.paneAttached === false
              ? "pane detached (pi:bearings:turn)"
              : "humanPresent=false (pi:bearings:turn)",
          snapshot,
        };
      }

      if (snapshot.paneAttached === false && !localActivityIsNewer) {
        return {
          away: true,
          reason: "pane detached (pi:bearings:turn)",
          snapshot,
        };
      }

      // A peer-woken session can carry stale humanIdleMs (days since last human prompt)
      // even while the human is attached and actively typing. Take the minimum idle
      // across turn idle, reported keystroke age, and local TUI activity.
      const idleCandidates: number[] = [];
      if (snapshot.humanIdleMs !== null) idleCandidates.push(snapshot.humanIdleMs);
      if (snapshot.lastKeystrokeAgeMs !== undefined && snapshot.lastKeystrokeAgeMs !== null) {
        idleCandidates.push(snapshot.lastKeystrokeAgeMs);
      }
      if (localIdleMs !== null) idleCandidates.push(localIdleMs);
      if (localKeystrokeIdleMs !== null) idleCandidates.push(localKeystrokeIdleMs);

      if (idleCandidates.length > 0) {
        const effectiveIdleMs = Math.min(...idleCandidates);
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
