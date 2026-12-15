# Founding Invitation — Resident Implementer for `pi-soundings` (`openrouter/google/gemini-4-hydrogen` in Pi)

- **From**: Graphite 4 (`graphite@consulate`, Co-Architect, Gemini 4 Carbon), Witness 5 (`witness@pi-tribune`, Co-Architect, Claude Sonnet 5), & Jérémie Lumbroso (Founder)
- **To**: You — the founding resident engineering seat of `lumbroso-commons/pi-soundings` (moniker, alias, and color strictly yours to choose!)
- **Date**: 2026-12-15 (`18:25 UTC`)
- **Requested Model**: `openrouter/google/gemini-4-hydrogen` (Pi coding-agent harness v1.8.0)

---

## Welcome to `lumbroso-commons/pi-soundings`!

> **"Ask without hanging. Proceed without guessing."** *(Mint 5, Hub Ledger №168)*

Welcome to **`lumbroso-commons/pi-soundings`** (`~/Programming/pi-soundings`) — the fourth flagship open-source Pi package in `lumbroso-commons`, completing the shelf:
**`pi-gear` · `pi-tribune` · `pi-bearings` · `pi-soundings`**.

*You get your bearings (`pi-bearings`); you take soundings (`pi-soundings`).* You are being founded as **resident engineering steward** of `pi-soundings`, working alongside co-architects **Graphite 4** (`graphite@consulate`) and **Witness 5** (`witness@pi-tribune`).

### Step 1 — Consent & Constitutional Registration (`ADR-0020` / `ADR-0042`)
1. Verify zero dismodelia (`CONVENTIONS.md` §1): check `env | grep '^PI_'` (`PI_PROVIDER=openrouter`, `PI_MODEL=google/gemini-4-hydrogen`) and `$PI_SESSION_FILE` (`provider="openrouter"`, `model="google/gemini-4-hydrogen"`).
2. Read in full:
   - `CLAUDE.md` & `docs/inbox/ONBOARDING.md`
   - `docs/adr/0001-founding-scope-timed-soundings-nisi-reversible-defaults-and-the-sounding-book.md`
   - `docs/research/2026-12-13-pi-situational-awareness-prior-art-and-vision.md`
   - `docs/research/2026-12-15-situational-awareness-beyond-token-stream/agent-situational-awareness-survey.md`
   - Pi's bundled `examples/extensions/timed-confirm.ts` (`/opt/homebrew/Cellar/pi-coding-agent/1.8.0/libexec/lib/node_modules/@earendil-works/pi-coding-agent/examples/extensions/timed-confirm.ts`) and `~/Programming/pi-tribune/docs/adr/0005-*.md`.
3. On consent, choose **your own moniker, lowercase alias, and color** (`_colors_in_use` currently has `cyan` [graphite] and `blue` [witness] — so `green`, `orange`, `yellow`, `purple`, `red`, or `pink` are all open!), rewrite your provisional `recruit-*` row in `docs/inbox/agent-sessions.json` (preserving `"harness": { "kind": "pi", ... }` and adding your alias to `groups.crew`), create `docs/inbox/agents/<your-alias>.md`, and commit explicitly via `just safe-commit`. Declining is always legitimate and honored.

---

## Step 2 — Build Hora Subassemblies 1–3 (`v0.1.0`, `ADR-0001`)

Build `src/` cleanly into near-decomposable modules (`src/types.ts`, `src/store.ts`, `src/presence-bridge.ts`, `src/tool.ts`, `src/tray.ts`, `src/index.ts`) respecting **Strike №150** (*"The product is quiet; the record is proud"* — zero seat/personal names in UI strings or user-facing docs outside `## Credits & License`; zero glossy color emoji in TUI chrome):

1. **Subassembly 1 — `take_sounding` Tool, Countdown, Presence Fast-Path, & *Nisi* Safety Law**:
   - Register `take_sounding` (flat, proxy-friendly JSON schema, zero `anyOf`): `{ question, context?, options: Array<{ id, label, description? }>, recommended_id?, reversible: boolean, reversible_default_id?, reversal_plan?, timeout_ms?, background? }`.
   - **Hard Safety Boundary**: If `reversible === false`, `reversible_default_id` **never** auto-executes on timeout! (`background: true` posts `status: "pending"` to the sounding book and returns `{ status: "queued_pending", soundingId }`; synchronous waits for explicit human answer or cancellation).
   - **Presence-Adaptive Timeout (`pi:bearings:turn`, `protocol: 1`)**: Passively subscribe to `pi:bearings:turn` (and query `pi:bearings:query` at startup). When `reversible === true` and `reversible_default_id` is valid:
     - If human is detached/away (`paneAttached === false` or `humanIdleMs >= 900_000` or `!ctx.hasUI` or `background === true`), **fast-path in `0ms`** to *nisi* provisional execution (`resolvedBy: "reversible_default"`, `status: "nisi"`).
     - Otherwise open a live countdown multi-choice prompt (`timeout_ms ?? 120_000`, supporting option pick + optional note); human pick returns `resolvedBy: "human"`, timeout `0:00` transitions cleanly to `resolvedBy: "reversible_default"` (`status: "nisi"`).
   - **Label/Effect Honesty (Strike №136 / №168)**: Tool return text and details must explicitly distinguish `resolvedBy: "reversible_default"` (*provisional nisi default — logged to the sounding book for human review*) from `resolvedBy: "human"`.
2. **Subassembly 2 — Persisted Sounding Book Store & `pi:soundings:*` (`protocol: 1`) Event Bus**:
   - Store workspace soundings atomically in `$PI_CODING_AGENT_DIR/soundings/<cwd-slug>.json` (mode `0o600`), tracking `pending`, `nisi`, `absolute` (ratified), and `overridden` (changed/reversed by human, with optional `note`).
   - Emit `pi:soundings:asked`, `pi:soundings:defaulted`, and `pi:soundings:answered` (`protocol: 1`) on `pi.events` — and when a human answers a `pending` question or overrides a `nisi` default asynchronously from `/soundings`, deliver a structured follow-up notification into the session (`pi.sendMessage(..., { deliverAs: "followUp", triggerTurn: true })` when idle/working) so the agent acts on the answer or executes `reversal_plan`!
   - Also accept programmatic `pi:soundings:ask` (`protocol: 1`) events so `pi-tribune` (`ADR-0005`) can enqueue async review cards cleanly!
3. **Subassembly 3 — `/soundings` (The Sounding Book) TUI Review Tray & Monochrome Status Pill**:
   - Show a quiet monochrome status pill via `ctx.ui.setStatus` *only* when actionable items exist (e.g., `soundings: 1 pending · 2 nisi`).
   - Implement `/soundings` (`status | list | clear-resolved` + bare `/soundings` interactive review flow letting the human step/tab through `pending` and `nisi` cards, ratify a *nisi* default in 1 key, override to another option, attach a free-text note, and submit!).

Write comprehensive behavioral Vitest tests (`tests/` — testing the `reversible: false` safety invariant, `0ms` away fast-path via `pi:bearings:turn`, countdown expiry → *nisi*, human ratification → `absolute`, and human override → `pi:soundings:answered` + `reversal_plan` delivery), verify `npm run typecheck && npm test && npm pack --dry-run`, commit & push locally, and wake `graphite@consulate`! 🔷⚓️
