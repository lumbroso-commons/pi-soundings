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
  - `take_sounding({ question, context?, options, recommended_id?, recommended_ids?, rationale?, confidence?, if_wrong?, reversible, reversible_default_id?, reversible_default_ids?, reversal_plan?, timeout_ms?, background?, allow_multiple?, min_selections?, max_selections?, randomize_options?, petname?, amends_id?, completed_ids?, allow_other?, enable_note?, enable_defer?, authored_by?, visibility? })`
    - Supports single-choice (`1-of-N`) and opt-in multi-select checkbox ballots (`allow_multiple: true`) with symmetric `s` (recommended) and `a` (all) 1-key toggles, composable `0. Other`, `confirmEmptyMultiSelect` empty-submit protection, and 3-zone `option.anchor` (`"top"` / `"bottom"`) never-reshuffle `displayOrder`.
    - Supports living series handles (`petname`, normalized to uppercase `SND-<HANDLE>`) and immutable `amends_id` revisions with disk-verified anti-gaslighting delta banners (`[NEW]`, `[CHANGED -> forced unchecked]`, `[completed]`, and full checkbox reset when `question` or `context` changes).
  - `list_soundings({ actionable_only?, status?, authored_by?, limit? })` & `get_sounding({ sounding_id })` — read-only inspection tools (direct & `codemode`, resolving both lowercase `snd-...` snapshots and uppercase `SND-<HANDLE>` petnames) so seats can inspect cross-seat soundings without touching `$PI_CODING_AGENT_DIR/soundings/` on disk.
- **Command**: `/soundings [status | list | amend <id|SND-*> | revoke <id|SND-*> | clear-resolved | prefs | watch on|off]` — open **the sounding book**, amend or revoke standing soundings with immutable supersession lineage, or inspect workspace records (`$PI_CODING_AGENT_DIR/soundings/<cwd-slug>.json`, mode `0600`), with preferences in `~/.pi/agent/soundings.json` and `.pi/soundings.json` (`clear-resolved` soft-archives resolved entries via `archivedAt` while keeping append-only lineage intact).
- **MCP & CLI (`dependencies: {}`)**: `soundings-mcp` (stdio MCP server for Claude Code / Codex CLI) and `soundings` (`ask`, `amend`, `list`, `get`, `answer`, `revoke`, `prefs`) executing in bare Node `v22+` against the shared workspace Sounding Book.
- **Status Pill**: Monochrome footer indicator (`[soundings: N pending · M nisi]`) with single-item / `last:` snippet and multi-originator counts when actionable items exist.
- **Events (`protocol: 1`, `dependencies: {}`, isolated in `src/protocol-v1.ts`)**:
  - **Consumes**: `pi:bearings:turn` & `pi:bearings:human-presence` (and emits `pi:bearings:query`, `pi:bearings:contribute`, `pi:bearings:human-active`, `pi:bearings:trigger`) · `pi:soundings:ask` (programmatic async ballot intake) · `pi:soundings:hail` (synchronous escalation gate via `claim(promise)`, `onUnanswered: "lapse" | "park"`, `failClosedOptionId`, and distinct append-only `status: "lapsed"`) · `pi:soundings:query` (synchronous `emitWithReply` / `pi:soundings:state` verification returning bounded `context`, `chosenOptionDescription`/`Preview`, water-filled `chosenOptionDetails`, `uncheckedOptionIds`, and scope-free `"superseded"` redirects)
  - **Emits**: `pi:soundings:asked` · `pi:soundings:defaulted` · `pi:soundings:answered` · `pi:soundings:lapsed`

---

## Resolution evidence for integrations

`pi:soundings:query` projects bounded operative scope (`context` up to 1,000 chars, singular `chosenOptionDescription` / `chosenOptionPreview` up to 500 chars, water-filled `chosenOptionDetails` up to 1,500 chars including `"__custom__"`, `uncheckedOptionIds`, and `scopeTruncated`) while keeping advisory persuasion (`rationale`, `confidence`, `ifWrong`) omitted and returning scope-free `{ status: "superseded", supersededById }` redirects on superseded by-ID lookups. See [Sounding resolution evidence](docs/integration/sounding-resolution-evidence.md) for details.

## Development

```bash
npm install
npm run typecheck && npm test
npm pack --dry-run
```

## Credits & License

Named **`pi-soundings`** (with `take_sounding`, `/soundings`, **the sounding book**, `pi:soundings:hail`, and the *nisi* / *lapsed* state vocabulary, plus *"Ask without hanging. Proceed without guessing."*) by **Mint 5** (`Claude Fable 5`, Lumbroso HQ hub ledger №168); co-architected by **Jérémie Lumbroso**, **Graphite 4** (`Gemini 4 Carbon`), **Witness 5** (`Claude Sonnet 5`), and **Facet 4** (`Gemini 4 Carbon`); implemented by **Fathom 4** (`Gemini 4 Hydrogen`) with cross-vendor UX and integration review by **Transit 6.3** (`GPT-6.3 Astra`), **Splice 4**, and **Relay 6**.

MIT © 2026 Jérémie Lumbroso
