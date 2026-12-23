# pi-soundings

> **Ask without hanging. Proceed without guessing.**

Soundings for the [Pi coding agent](https://pi.dev): timed multi-choice questions (`take_sounding`) with a declared reversible default — proceed while the human is away, review and reverse on return in `/soundings` (**the sounding book**).

```bash
pi install npm:pi-soundings
```

---

## Why `pi-soundings` Exists

You *get* your bearings ([`pi-bearings`](https://github.com/lumbroso-commons/pi-bearings)); you *take* soundings (`pi-soundings`).

Whenever an AI coding agent hits an ambiguity today, it faces a broken binary:
1. **Ask synchronously** — and **block the entire run for hours** if the human stepped away from the terminal.
2. **Guess silently** — hiding an unrecorded assumption that snowballs into multi-turn repair streaks.

`pi-soundings` replaces that binary with the nautical lead line:

- **Safe water (`reversible: true` + declared `reversible_default_id` & `reversal_plan`)**:
  - **Human present**: Opens a live countdown multi-choice card (`timeout_ms`, default `120000` ms) with compact ORRCF context (`rationale`, `confidence`, `if_wrong`), `0. Other` custom answer (`0`/`o`), `n` to attach a note, and `d` to defer to `/soundings`.
  - **Countdown expires — or [`pi-bearings`](https://github.com/lumbroso-commons/pi-bearings) reports the human is detached/away (`0ms` fast-path)**: Adopts the declared reversible default in a provisional (*nisi*) state — explicitly tagged `resolvedBy: "reversible_default"`, never masquerading as human approval — emits a visible notification, logs the choice and reversal plan into **the sounding book**, and keeps working.
- **Shoaling water (`reversible: false`)**:
  - Irreversible threshold crossings **never** auto-default on timeout or away state. When detached/away, `background: true`, or headless, they queue cleanly as `pending`; interactively, they wait for explicit human disposition or cancellation.
- **The Sounding Book (`/soundings`)**:
  - Return on your own schedule and run `/soundings` to open a navigable TUI tray grouped by originator (`Worker` vs. `Magistrate` / external extensions) across all `pending` and `nisi` cards (`Tab` / `←` / `→` between cards, `r` for 1-key ratification, `↑` / `↓` + `Enter` to answer or override, `0`/`o` for custom answer, `n` to attach/clear a note, `Enter` on `Submit` to commit the batch).
  - Answering a `pending` card or overriding a `nisi` card delivers a structured `followUp` turn (`triggerTurn: true`) back into the live session with any human notes and the `reversal_plan`.

---

## Surfaces & `protocol: 1` Event Bus

- **Tools**:
  - `take_sounding({ question, context?, options, recommended_id?, rationale?, confidence?, if_wrong?, reversible, reversible_default_id?, reversal_plan?, timeout_ms?, background?, allow_other?, enable_note?, enable_defer?, authored_by?, visibility? })`
  - `list_soundings({ actionable_only?, status?, authored_by?, limit? })` & `get_sounding({ sounding_id })` — read-only inspection tools (direct & `codemode`) so seats can inspect cross-seat soundings without touching `$PI_CODING_AGENT_DIR/soundings/` on disk
- **Command**: `/soundings [status | list | clear-resolved | prefs | watch on|off]` — open **the sounding book** or inspect workspace records (`$PI_CODING_AGENT_DIR/soundings/<cwd-slug>.json`, mode `0600`), with preferences in `~/.pi/agent/soundings.json` and `.pi/soundings.json`
- **MCP & CLI (`dependencies: {}`)**: `soundings-mcp` (stdio MCP server for Claude Code / Codex CLI) and `soundings` (`ask`, `list`, `get`, `answer`, `prefs`) sharing the same workspace Sounding Book
- **Status Pill**: Monochrome footer indicator (`[soundings: N pending · M nisi]`) with single-item / `last:` snippet and multi-originator counts when actionable items exist
- **Events (`protocol: 1`, `dependencies: {}`)**:
  - **Consumes**: `pi:bearings:turn` (and emits `pi:bearings:query`, `pi:bearings:human-active`, `pi:bearings:trigger`) · `pi:soundings:ask` (programmatic async card intake, e.g. from `pi-tribune`) · `pi:soundings:query` (synchronous `emitWithReply` / `pi:soundings:state` resolution verification)
  - **Emits**: `pi:soundings:asked` · `pi:soundings:defaulted` · `pi:soundings:answered`

---

## Resolution evidence for integrations

The `pi:soundings:query` response is a resolution summary, **not the full card**. In the inspected protocol it carries the question, chosen label and human note, but not `context` or option descriptions. See [Sounding resolution evidence](docs/integration/sounding-resolution-evidence.md) for the exact field mapping, visibility/discovery limits, a synthetic scope-loss example, and compatible authorization-documentation guidance.

## Development

```bash
npm install
npm run typecheck && npm test
npm pack --dry-run
```

## Credits & License

Named **`pi-soundings`** (with `take_sounding`, `/soundings`, **the sounding book**, the *nisi* state vocabulary, and *"Ask without hanging. Proceed without guessing."*) by **Mint 5** (`Claude Fable 5`, Lumbroso HQ hub ledger №168); co-architected by **Jérémie Lumbroso**, **Graphite 4** (`Gemini 4 Carbon`), and **Witness 5** (`Claude Sonnet 5`, `pi-tribune` `ADR-0005`); implemented by **Fathom 4** (`Gemini 4 Hydrogen`) with cross-vendor UX review by **Transit 6.3** (`GPT-6.3 Astra`).

MIT © 2026 Jérémie Lumbroso
