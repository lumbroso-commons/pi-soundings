# Changelog

All notable changes to `pi-soundings` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.1] - 2026-12-30

### Fixed

- **Bounded 3-zone viewport scrolling for tall checklists (`src/viewport.ts`, `src/tool.ts`, `src/tray.ts`)**: Constrained `take_sounding` and `/soundings` choice lists to `tui.terminal.rows` with a pinned header, a scrollable choice window with `↑`/`↓` item-count scroll indicators (`[N/M · K checked]`), and a pinned bottom footer so options `#26+`, `0. Other`, inline note/custom editors, and action hints never clip off-screen.
- **Focusable `[ ✓ Submit selection ]` row & `PgUp`/`PgDn`/`Home`/`End` navigation**: Added a pinned focusable submit/stage row reachable via `↓` or `End` (committing directly in one keypress on single-card `/soundings` multi-select reviews), plus `PgUp`/`PgDn` page scrolling and `capturesViewportInput: true` so fullscreen Pi viewports forward paging keys cleanly to the modal.

## [0.2.0] - 2026-12-30

### Added

- **Multi-select checkbox soundings (`ADR-0007`)**: Opt-in `allow_multiple: true` across `take_sounding`, `/soundings`, `soundings-mcp`, `soundings` CLI, and `protocol: 1` events (`chosenOptionIds`, `chosenOptionLabels`, `uncheckedOptionIds`, `min_selections`, `max_selections`, `recommended_ids`, and `reversible_default_ids` including empty `[]` *nisi* defaults). Fresh cards start unchecked; `Space`/`1..9` toggle without submitting; `s` (recommended) and `a` (all) toggle symmetrically in one keypress; `0. Other` composes alongside checked options; and `confirmEmptyMultiSelect` guards accidental empty submits.
- **Anti-gaslighting amendments & `SND-<HANDLE>` petnames (`ADR-0006`, `ADR-0007`)**: Formal uppercase `SND-<HANDLE>` living-series petnames alongside immutable lowercase `snd-<ts36>-<rand6>` snapshots, `amends_id` disk-verified delta loading (`completed_ids`, `[NEW]`, `[CHANGED -> forced unchecked]`, and full checkbox reset with `p` carry-prior on `question`/`context` changes), anti-diamond & `reversible: false` safety locks, and `/soundings amend <id|SND-*>` / `/soundings revoke <id|SND-*>` (with `soundings amend` / `revoke` CLI parity).
- **Deterministic anchored option ordering (`ADR-0007`)**: Opt-in `randomize_options` with 3-zone `option.anchor` (`"top"` / `"bottom"`), leading numeric-prefix stripping, and hard never-reshuffle `displayOrder` preserved across re-renders and `amends_id` revisions.
- **Bounded operative scope projection (`ADR-0006`)**: Isolated `src/protocol-v1.ts` wire adapter projecting bounded `context` (`<= 1,000` chars), `chosenOptionDescription` / `chosenOptionPreview` (`<= 500` chars), two-pass water-filled `chosenOptionDetails` (`<= 1,500`-char shared budget preserving every `{ id, label }` + `"__custom__"`), `scopeTruncated`, and by-ID `"superseded"` redirects without leaking stale scope.
- **Synchronous escalation hails & `status: "lapsed"` (`ADR-0008`)**: Added `pi:soundings:hail` (`protocol: 1`) with synchronous `claim(promise)` ownership transfer, `onUnanswered: "lapse" | "park"`, `failClosedOptionId`, and distinct append-only `status: "lapsed"` persistence for unanswered timeouts and `away`/`no_ui` fast-paths (kept separate from active `"cancelled"` withdrawal).
- **Multi-seat attribution, live sync, & standalone bridges (`ADR-0005`)**: Added `authored_by` (`SEAT_ALIAS` / `PI_SEAT_ALIAS` / `SOUNDINGS_AUTHOR`), `visibility: "workspace" | "session"`, `~/.pi/agent/soundings.json` & `.pi/soundings.json` preferences, read-only `list_soundings` & `get_sounding` Pi tools, `pi:bearings:human-presence` sync, opt-in `crossSessionWatch`, standalone bare-Node `soundings-mcp` & `soundings` CLI, and append-only soft-archiving in `clearResolved()`.

### Fixed

- **Footer status pill & `clearResolved()` lineage**: Eliminated `· ·` double-dot footer collision with `pi-bearings`, ensured `/soundings` always refreshes the pill when empty, and preserved resolved standing records on disk (`archivedAt`) so `pi:soundings:query` and `amends_id` diffs survive `/soundings clear-resolved`.

## [0.1.2] - 2026-12-20

### Added

- **Progressive-disclosure calm cards (`ADR-0004`)**: Kept the default `take_sounding` and `/soundings` card view compact (question, 1-line recommendation/rationale, options, `0. Other`, and 1-line footer), tucking `Context`, `Confidence`, `If wrong`, option `Preview`, and `Reversal plan` behind a `?` / `i` details toggle.
- **Gesture-paused, 15m-idle-resumed timeout (`ADR-0004`)**: Replaced per-second countdown ticks on standard prompts (`timeout_ms >= 15s`) with calm coarse intervals (`~2m`, `~1m`, `~45s`), pausing immediately on any modal gesture (`↑`/`↓`, `?`/`i`, `n`, `0`/`o`, exiting text entry) and resuming only after `idleResumeMs` (`900_000` ms default); added `enable_defer` (`enableDefer`) opt-out.
- **`pi-bearings@0.3.5` telemetry & presence sync**: Emits active Sounding Book counts via `pi:bearings:contribute` (`id: "pi-soundings"`, `key: "pending"`, `cadence: "when_non_empty"`) and answers `pi:bearings:providers:query`; `PresenceBridge` now honors canonical `humanPresent` and `draftStartedBeforePrevEndMs` composition signals.

### Changed

- **Merged identical `Recommend` / `nisi default` headers**: Collapsed duplicate recommendation lines in `take_sounding` when `recommended_id === reversible_default_id`.
- **Verified cross-package `pi-tribune` loop**: Confirmed `nisi` provisional isolation, originator grouping, and `sounding_resolution_list` / `sounding_resolution_get` round-trips (`34/34` Vitest tests).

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

[0.2.1]: https://github.com/lumbroso-commons/pi-soundings/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/lumbroso-commons/pi-soundings/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/lumbroso-commons/pi-soundings/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/lumbroso-commons/pi-soundings/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/lumbroso-commons/pi-soundings/releases/tag/v0.1.0
