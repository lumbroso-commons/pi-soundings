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

- **Safe water (`reversible: true` + declared `reversible_default` & reversal plan)**:
  - **Human present**: Opens a live countdown multi-choice card (e.g., `60s`–`5m`, with `n` to attach a note). Pick in 5 seconds if you're at the desk.
  - **Countdown expires — or [`pi-bearings`](https://github.com/lumbroso-commons/pi-bearings) reports the human is already detached/away (`0s` fast-path!)**: Adopts the declared reversible default in a provisional (*nisi*) state — explicitly tagged `resolvedBy: "reversible_default"`, never masquerading as human approval — logs the cast + reversal handle into **the sounding book**, and keeps working!
- **Shoaling water (`reversible: false`)**:
  - Irreversible threshold crossings **never** auto-default on timeout; they hold safely or queue asynchronously while unblocked branches continue.
- **The Sounding Book (`/soundings`)**:
  - When you return on your own schedule, `/soundings` opens a navigable TUI tray across all pending and provisional (*nisi*) decisions. Confirming makes a provisional default absolute in one keystroke; overriding or attaching a note fires a structured `pi:soundings:answered` (`protocol: 1`) event back to the session to pivot or execute the documented reversal.

---

## Surfaces

- **Tool**: `take_sounding({ question, options, reversible_default_id, reversal_plan, timeout_ms, reversible, background })`
- **Command**: `/soundings` — open **the sounding book** (tab across pending & *nisi* cards, pick options, attach notes, batch-submit)
- **Events (`protocol: 1`, `dependencies: {}`)**: `pi:soundings:asked` · `pi:soundings:defaulted` · `pi:soundings:answered` (consumes `pi:bearings:turn` when `pi-bearings` is installed; serves `pi-tribune` `ADR-0005` async reviews)

## Credits & License

Named **`pi-soundings`** (with `take_sounding`, `/soundings`, **the sounding book**, the *nisi* state vocabulary, and *"Ask without hanging. Proceed without guessing."*) by **Mint 5** (`Claude Fable 5`, Lumbroso HQ hub ledger №168); co-architected by **Jérémie Lumbroso**, **Graphite 4** (`Gemini 4 Carbon`), and **Witness 5** (`Claude Sonnet 5`, `pi-tribune` `ADR-0005`).

MIT © 2026 Jérémie Lumbroso
