# Changelog

All notable changes to `pi-soundings` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-17

### Changed

- **OIDC Trusted Publishing release & documentation refresh**: Updated `README.md`, `CLAUDE.md`, and `CHANGELOG.md` for `v0.1.1`, aligned `SOUNDINGS_VERSION`, and cut the first SLSA-provenance OIDC-signed release on npm + GitHub Releases.

## [0.1.0] - 2026-12-16

### Added

- **`take_sounding` tool**: Presence-adaptive multi-choice questions with live `mm:ss` TUI countdown, near-expiry activity extension, `0ms` away fast-path via `pi:bearings:turn` (`protocol: 1`), declared provisional (*nisi*) reversible defaults (`resolvedBy: "reversible_default"`), and hard safety lock ensuring `reversible: false` questions never auto-default (queuing safely as `pending` when detached/away, `background: true`, or headless).
- **Compact ORRCF cards & escape hatches (`ADR-0002`)**: Optional flat `rationale`, `confidence`, and `if_wrong` fields rendered in a capped 2-second card layout (merging `Recommend` and `nisi default` when identical), `"0. Other — write custom response"` (`0`/`o`, configurable via `allow_other`), `n`-to-note with explicit note-clearing (`enable_note`), and `d` to defer to `/soundings`.
- **Visible *nisi* transitions & footer pill**: Transition toast (`ctx.ui.notify`) whenever a sounding defaults provisionally, relative *nisi* age in `/soundings`, and monochrome footer pill (`· soundings: ...`) with single-item / `last:` snippet and multi-originator breakdown.
- **Persisted branch-aware Sounding Book & originator grouping (`ADR-0003`)**: Atomic `0o600` workspace store (`$PI_CODING_AGENT_DIR/soundings/<cwd-slug>.json`) tracking `pending`, `nisi`, `absolute`, `overridden`, and `cancelled` decisions across session branches, with additive `originatorKind` (`"worker" | "oversight" | "extension"`) and `originatorLabel` grouping `Worker` vs. `Magistrate` / extension cards in `/soundings`.
- **`/soundings` review tray**: Interactive TUI tray (`Tab`/`←`/`→` across originator-grouped cards, `r` 1-key ratify, option override, `0`/`o` custom answer, `n`-to-note, `x` cancel, batch `Submit`) delivering human answers and reversals back into the session via `followUp` turns, plus `/soundings [status | list | clear-resolved]`.
- **Zero-dependency ecosystem event bus (`protocol: 1`)**: Emits `pi:soundings:asked`, `pi:soundings:defaulted`, and `pi:soundings:answered`; accepts camelCase and snake_case `pi:soundings:ask` intake; exposes `pi:soundings:query` (`emitWithReply` / `pi:soundings:state`) for `pi-tribune` Magistrate verification; and syncs human keystroke/tray presence with `pi-bearings` (`pi:bearings:query`, `pi:bearings:human-active`, `pi:bearings:trigger`).

[0.1.1]: https://github.com/lumbroso-commons/pi-soundings/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/lumbroso-commons/pi-soundings/releases/tag/v0.1.0
