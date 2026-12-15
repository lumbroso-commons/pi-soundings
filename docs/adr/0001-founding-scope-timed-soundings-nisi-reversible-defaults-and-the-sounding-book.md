<!-- adr template version: "adr 3.12.0" -->

# ADR-0001: Founding scope — `take_sounding`, provisional (*nisi*) reversible defaults, presence fast-path via `pi:bearings:turn`, and `/soundings` (the sounding book)

- **Date**: 2026-12-15
- **Iteration**: 1
- **Status**: Accepted
- **Deciders**: Jérémie Lumbroso; Graphite 4 (`openrouter/google/gemini-4-carbon`, co-architect); Witness 5 (`claude-sonnet-5`, co-architect via `pi-tribune` `ADR-0005`); Mint 5 (`claude-fable-5`, Strike №168 naming & maxim)

**Maxim (Strike №168):** ***"Ask without hanging. Proceed without guessing."***

**TL;DR**: Build `lumbroso-commons/pi-soundings` Hora-style across three independently-useful subassemblies (`pi-tribune` `ADR-0005` + `consulate` `ADR-0004` Iteration 3): (1) **`take_sounding` tool & synchronous/timed picker with notes** (`ctx.ui.select` / custom TUI picker with `n`-to-note + `{ timeout }`, adaptive `0s` away fast-path via `pi:bearings:turn`, and strict separation between `reversible: true` provisional *nisi* defaults and `reversible: false` holds), (2) **persisted branch-aware Sounding Book store + async event delivery** (`pi:soundings:{asked,defaulted,answered}`, `protocol: 1`, plus optional `docs/TECHNICAL-DEBT.md` / decision-log receipt writer), and (3) **navigable `/soundings` TUI tray** for batch-ratifying *nisi* defaults or overriding them with notes on the human's own schedule.

---

## Originating Context

- **Co-Design Seed (`pi-tribune` `ADR-0005`, 2026-12-11, Witness 5 & Jérémie Lumbroso)**: Verified that `@earendil-works/pi-coding-agent` offers only single-shot blocking UI dialogs (`UIPromptKind`), and chartered a shared Hora-staged multi-choice async question queue co-designed with Graphite 4 that `pi-tribune` and other extensions can consume.
- **20-Package `pi.dev` Prior-Art Survey (`2026-12-15`, Graphite 4)**: Confirmed 16 purely blocking questionnaire packages (`@juicesharp/rpiv-ask-user-question`, `pi-ask-user`, etc.) and 3 partial non-blocking neighbors (`pi-decide` [spawns an extra LLM autopilot guess with no reversible contract or async review book], `@gagansd/pi-ask` [manual `Ctrl+L` defer with no timed countdown or presence fast-path], and `your-attention` [external web daemon]). None combine presence awareness, timed countdowns, declared reversible defaults (*nisi*), and an in-TUI async review/reversal book.
- **ADRs4AI Reversible-Call Doctrine & `pi-bearings` Synergy (Jérémie Lumbroso, 2026-12-15)**: Models avoid stalling on reversible decisions by declaring their recommended default + reversal plan and writing it down so the human never pays multi-hour wait latency, while retaining effortless 1-key ratification or reversal on return.

---

## Decision (Three Hora Subassemblies)

1. **Subassembly 1 — `take_sounding` Tool, Countdown, Presence Fast-Path, & *Nisi* Safety Invariants**:
   - Tool schema: `{ question, context?, options: Array<{ id, label, description?, preview? }>, recommended_id?, reversible: boolean, reversible_default_id?, reversal_plan?, timeout_ms?: number, background?: boolean }`.
   - **Hard Safety Invariant**: When `reversible === false`, `reversible_default_id` is ignored for auto-execution — irreversible crossings never auto-default on timeout (if `background: true`, they post `status: "pending"` to the sounding book without executing; otherwise they wait for explicit human disposition).
   - **Presence-Adaptive Timeout**: Passively subscribes to `pi:bearings:turn` (`protocol: 1`). When `reversible === true` and `reversible_default_id` is provided:
     - If human is away/detached (`paneAttached === false` or `humanIdleMs >= awayFastPathMs` or `!ctx.hasUI`), fast-path in `0ms` to *nisi* state (`resolvedBy: "reversible_default"`).
     - If human is present, show live countdown (`timeout_ms`, default `120_000` / `2m` or configurable); on human pick (+ optional note), return `resolvedBy: "human"`; on timeout `0:00`, return `resolvedBy: "reversible_default"` (*nisi*).
   - **Label/Effect Honesty (Strike №136 / №168)**: `resolvedBy: "reversible_default"` is always labeled explicitly as a provisional (*nisi*) default in both the tool return and the sounding book — never as human approval.
2. **Subassembly 2 — Persisted Sounding Book Store & `pi:soundings:*` (`protocol: 1`) Event Bus**:
   - Persist soundings per workspace/session under `$PI_CODING_AGENT_DIR/soundings/` (mode `0o600`), tracking `pending` (unanswered), `nisi` (executed provisionally under reversible default, awaiting human glance), `absolute` (ratified by human), and `overridden` (reversed/changed by human).
   - Emit `pi:soundings:asked`, `pi:soundings:defaulted`, and `pi:soundings:answered` (`protocol: 1`) on `pi.events` — plus deliver human overrides/answers back into the live Pi session via `pi.sendMessage(..., { deliverAs: "followUp", triggerTurn: true })` when answered asynchronously!
   - Also expose programmatic request intake via `pi:soundings:ask` (`protocol: 1`) so `pi-tribune` (`ADR-0005`) can post standing-threshold & precedent-ratification cards with zero hard npm coupling if desired.
3. **Subassembly 3 — `/soundings` Navigable TUI Tray (The Sounding Book) & Footer Pill**:
   - Compact monochrome footer count when `pending` or unreviewed `nisi` soundings exist (e.g. `soundings: 2 pending · 1 nisi`, zero glossy color emoji, Strike №150 compliant).
   - `/soundings` opens a tabbed/list TUI overlay (`↑/↓` options, `Tab` across cards, `n` to attach/edit a note, `Enter` / Submit tab to ratify *nisi* defaults or dispatch overrides in one batch).
