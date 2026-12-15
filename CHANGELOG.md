# Changelog

All notable changes to `pi-soundings` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-15

### Added

- **`take_sounding` tool**: Presence-adaptive multi-choice questions with live `mm:ss` TUI countdown (`n` to attach notes), `0ms` away fast-path via `pi:bearings:turn` (`protocol: 1`), declared provisional (*nisi*) reversible defaults (`resolvedBy: "reversible_default"`), and hard safety lock ensuring `reversible: false` questions never auto-default on timeout or away state.
- **Persisted branch-aware Sounding Book**: Atomic `0o600` workspace store (`$PI_CODING_AGENT_DIR/soundings/<cwd-slug>.json`) tracking `pending`, `nisi`, `absolute`, `overridden`, and `cancelled` decisions across session branches.
- **`/soundings` review tray & monochrome status pill**: Interactive TUI tray (`Tab` across cards, `r` 1-key ratify, option override, `n`-to-note, batch Submit) delivering human answers and reversals back into the session via `followUp` turns, plus `/soundings [status | list | clear-resolved]`.
- **Zero-dependency ecosystem event bus (`protocol: 1`)**: Emits `pi:soundings:asked`, `pi:soundings:defaulted`, and `pi:soundings:answered`, accepts programmatic `pi:soundings:ask` cards, and queries `pi:bearings:query` / `pi:bearings:turn` when `pi-bearings` is loaded.

[0.1.0]: https://github.com/lumbroso-commons/pi-soundings/releases/tag/v0.1.0
