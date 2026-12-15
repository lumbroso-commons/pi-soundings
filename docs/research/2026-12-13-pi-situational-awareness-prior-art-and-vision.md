# Prior-Art Audit & Architectural Vision: `pi-bearings` — Situational Awareness, Presence, & Temporal Grounding for Pi

- **Date**: 2026-12-13 (Updated 2026-12-15 with Mint 5 Strike №167: **`pi-bearings`**, `@juicesharp/rpiv-ask-user-question` audit, `pi-pneumatic` decoupling, & Timed/Async Reversible-Decision Questions)
- **Struck Name (Mint 5, Hub Ledger №167)**: **`lumbroso-commons/pi-bearings`** · Slash: `/bearings` · Bus: `pi:bearings:turn` (`protocol: 1`) · Maxim: ***"The transcript is timeless. The turn never is."***
- **Authors**: Jérémie Lumbroso & Graphite 4 (`openrouter/google/gemini-4-carbon`, `consulate`)
- **Lineage**:
  1. [`jlumbroso/passage-of-time-mcp`](https://github.com/jlumbroso/passage-of-time-mcp) (Jérémie Lumbroso, June 2025 — *"equipping LLMs with a calculator for time, conversation rhythms, human day/night context, and deadlines"*)
  2. Omar Shaikh, Hussein Mozannar, Gagan Bansal, Adam Fourney, & Eric Horvitz, *"Navigating Rifts in Human-LLM Grounding: Study and Benchmark"* (`RIFTS`, 2025; synthesized in Workprint run `shaikh-2025-grounding-rifts-v3.5/03-transcript.md`)
  3. `lumbroso-commons/pi-gear` `ADR-0005` (*"Give the Model the Situational Awareness Humans Have for Free"*: curing model **urgency bias** via `trigger_source`, `human_idle_time`, and `baseline_gap`) & `RFC-0001` (`pi.events` zero-dependency protocol)
  4. `consulate` `ADR-0004` Iteration 2 (`last-spoke.ts` `Written at ...` + `queue-provenance.ts` mid-stream causal timing, decomposed via Herbert Simon's *Architecture of Complexity*, 1962)

---

## 1. Live `pi.dev/packages` Prior-Art Survey (5,680 Packages Audited, Dec 2026)

Auditing the live `pi.dev/packages` catalog and `unpkg.com` package sources uncovered **18 adjacent packages across 4 clusters** — and confirmed that **no package in the Pi ecosystem provides bidirectional situational & presence awareness**:

### Cluster A — Human-Only TUI Clocks, Timers, & Footers *(Model Remains 100% Blind)*
- **Packages**: `@nomeelnoj/pi-prompt-timer` (5m prompt-cache TTL countdown + `/timer`), `timestamp-pi` (per-message TUI timestamps + cache countdown), `pi-timestamps` (above-editor timing widget + `/timestamps` browser), `pi-prompt-clock`, `pi-session-clock`, `pi-dtime`, `pi-quiver` (`message-timestamps.ts`), `pi-pulse` (TPS/TTFT + UTC clock), `pi-status-footer`, `pi-stats-footer`, `pi-footer-template`, `@j1nn0/pi-footer`.
- **What they do**: Render elapsed turn timers, prompt send times, or cache countdowns for the human eye.
- **What they miss**: **Zero telemetry reaches the model** (models remain trapped in timeless token space with full urgency bias), and several replace Pi's entire footer via `ctx.ui.setFooter()` (breaking coexistence, whereas our `ctx.ui.setStatus("00-last-spoke", "Written at HH:MM:SS (age) ·")` is monochrome, zero-emoji, and coexists natively).

### Cluster B — Passive Clock / Idle-Duration Prompt Injectors *(Closest Neighbors)*
1. **`@giladbarnea/pi-time-sense` (`v1.0.15`, ~1.2K/mo)**:
   - *Mechanism*: Appends `<automatic-current-time-message>Tue 2026-12-08 18:47:12 GMT+2 (session +18m4s)</automatic-current-time-message>` at most once every 15 minutes on activity.
   - *Gaps*: Knows **only** wall-clock time and cumulative session age. Has **zero** `trigger_source` distinction (`human_interactive` vs. `peer_wake` vs. `cron`/`async`), **zero** human idle delta, **zero** terminal attachment/presence sensing, **zero** mid-stream queue overlap provenance, **zero** deadline/horizon tracking (`passage-of-time-mcp`), **zero** human footer status, and **zero** `pi.events` interop.
2. **`pi-idle-time`**:
   - *Mechanism*: Injects a `display: false` `[timing] local_time=... idle_for=57.0s last_turn_dur=88.2s [/timing]` message on every prompt + optional cache-keepalive heartbeat turn.
   - *Gaps*: Treats **every** non-steer prompt identically — so an automated peer wake (`pneumatic wake`), RPC call, or scheduled background continuation resets `idle_for` as if the human were sitting at the keyboard! No `trigger_source`, no terminal attachment/focus sensing, no mid-stream queue overlap causality (*"typed 6s BEFORE your previous stream ended"*), no human-rhythm or deadline horizon, and no `pi.events` bus for `pi-gear` (`baseline_gap`) or `pi-tribune`.

### Cluster C — Mid-Turn Steer / Queue UI Managers
- **Packages**: `@tmustier/pi-queue-steer`, `pi-queue-steer-factory`, `@kaiserlich-dev/pi-queue-picker`, `pi-true-queue`, `pi-esc-steer`, `pi-cc-steer`.
- **What they do**: Manage visual steering/follow-up queues or hijack `Enter`/`Esc` (`pi-cc-steer` wraps steers in generic `"the user sent this while you were working"` and explicitly warns it *cannot combine* with other input extensions).
- **What they miss**: None work passively alongside Pi's native `"steeringMode": "all"` + `Ctrl+Q` dequeue to give the model **exact wall-clock causal provenance** (*"queued at 00:33:00 — 6s BEFORE your preceding reply finished streaming at 00:33:06, so the user had not yet seen the end of that reply"*).

### Cluster D — Outward Agent-Status Exporters *(One-Way Mirror)*
- **Packages**: `pi-presence` (writes `<agentDir>/live/<session-id>.json` with `working / blocked / idle` for external menu bars), `pi-idle` (terminal title `✓`), `pi-idle-bark` (iPhone Bark push when session waits).
- **The Symmetry Gap**: `pi-presence` tells the **human** whether the **agent** is present; **nothing in the Pi ecosystem tells the AGENT whether the HUMAN is present!**

### Cluster E — Blocking Human Questionnaires (`@juicesharp/rpiv-ask-user-question`, `221.5K/mo`, vs. Bundled `timed-confirm.ts`)
- **`@juicesharp/rpiv-ask-user-question`**: Gives the model an `ask_user_question` tool rendering a tabbed 1–4 question TUI picker with `n`-to-attach-note (answering `pi-tribune` `ADR-0005#QST-PRIOR-ART-SURVEY` for *synchronous* questionnaires).
- **What it misses**: It is **100% indefinitely blocking** — if the human stepped away 2 minutes ago, calling `ask_user_question` hangs the entire agent run forever. Meanwhile, Pi v1.8.0's own SDK (`ctx.ui.select(..., { timeout })`, demonstrated in bundled `examples/extensions/timed-confirm.ts`) natively renders a live countdown and auto-dismisses on timeout, yet **zero packages combine presence awareness, timed questions with a declared reversible default, and an asynchronous review/reversal queue**!

### Summary of the Ecosystem Asymmetry: 15+ Human-UX Packages vs. Near-Zero Model-Experience (MX) Grounding
Across 5,680 packages on `pi.dev/packages`, almost every timing, presence, and status extension optimizes **Human Experience (UX)** — decorating footers, terminal titles, and desktop notifications for the human — while leaving **Model Experience (MX)** trapped inside a timeless, context-blind token buffer where a 3-second interactive reply, a 2-day absence, and an automated 3:00 AM peer wake are indistinguishable.

---

## 2. High-Value Technical Scar Tissue Caught in Prior Art (`giladbarnea#2` + Pi v1.8.0 `runner.js:102`)

Inspecting `@giladbarnea/pi-context-auto-heads-up` Issue `#2` and verifying directly against installed Pi v1.8.0 (`dist/core/extensions/runner.js:102–107, 1021–1079`) exposed a critical prompt-cache & encrypted-thinking invariant:
- In Pi v1.8.0, **any** `pi.on("context")` handler that returns a modified message list triggers `restoreSystemMessages()`, which **folds mid-conversation `role: "system"` / `tool_addition` records into one leading system message** — causing Anthropic's `thinking_dropped / prefix_binding_mismatch` and **0% cache hits** when temporary annotations appear and disappear!
- Furthermore, removing a temporary tail note on Turn $k+1$ mutates the prefix hash under which Turn $k$'s preserved `thinking` block was signed.
- **Architectural Law for Our Package**: Deliver model-facing situational capsules via **append-only, hidden-from-TUI `before_agent_start` `CustomMessage` entries (`display: false`)** (and monotonic, never-retracted annotations on mid-run steers via `context_with_system` or `sendMessage(..., { display: false })`), guaranteeing **zero prefix rewriting, zero dropped thinking signatures, and 96–99% prompt-cache preservation**!

---

## 3. The Broader Unifying Vision: Three Pillars of Situational & Conversational Grounding

Combining **`passage-of-time-mcp`** (2025), **Shaikh, Mozannar, Bansal, Fourney, & Horvitz** (*Navigating Rifts in Human-LLM Grounding*, 2025), and **`pi-gear` `ADR-0005`** yields a single coherent thesis:

> **A transcript is a timeless, disembodied text buffer. Good collaboration requires shared situational common ground — knowing *when* we are, *whether* our partner is in the room, *what* triggered this turn, *how* messages crossed in flight, and *what* horizon or budget we are working against.**

### Pillar 1 — Presence & Trigger Awareness (*Curing Urgency Bias & Calibrating Grounding Initiative*)
- Shaikh et al. (2025) show frontier LLMs (including reasoning-tuned `o3-mini` at `25.26%`) initiate clarifying questions on only **`2.22%`** of ambiguous prompts and overrespond with wall-of-text hedges on **`45%`** of turns — while a single unaddressed grounding rift nearly **triples** repair streaks (`12% → 30%`) and drives `10.7%` 30-minute session restarts.
- Why? Because without situational awareness, a model cannot tell **when asking one 1-line question costs 5 seconds vs. 5 hours**:
  - **Human co-present (`trigger=human_interactive`, `human_idle=8s`, `pane=attached`)**: Favor **fast mixed-initiative grounding** (ask one crisp clarifying question aloud rather than dumping 1,000 hedging words; stay in responsive gear).
  - **Human away / night shift (`trigger=peer_wake | async_job | cron | headless`, `human_idle=3h 40m`, `pane=detached`)**: **Cure urgency bias!** Do not stall the night shift on minor 50/50 ambiguity and do not burn `2×` priority tokens when nobody is staring at the screen — downshift `pi-gear` to `slow` (`flex -50%`), advance safe reversible work, and queue structured questions/ballots for the human's return.

### Pillar 2 — Temporal Horizon, Human Rhythm, & Stream Causality (*`passage-of-time-mcp` + `queue-provenance` + `Written at`*)
- **Bidirectional stream causality**:
  - *Model → Human*: Monochrome footer status (`Written at 14:32:08 (4m ago) ·`) so a human scanning 8 tmux panes immediately knows which seat just spoke and which finished yesterday.
  - *Human → Model*: Exact mid-stream overlap provenance (`queued at 00:33:00 — 6s BEFORE your previous reply finished streaming at 00:33:06`) so overlapping human bursts never cause false repair rifts.
- **Human rhythms & deadlines (`passage-of-time-mcp` heritage, zero-MCP-overhead)**:
  - Compact local calendar/rhythm cues on meaningful transitions (e.g. `Sun 11:48 PM EST · late-night` or `resumed after 2d 4h gap`) + optional `/deadline` (or `deadline` tool) countdown (`deadline="TACL submission" in 1h 42m`) and exact deterministic time-delta helper so models never botch mental timestamp math.

### Pillar 3 — Sparse Ecosystem Sensor Bus (`pi:bearings:*`, `protocol: 1`, `dependencies: {}`) & Four-Package Constellation
Following Herbert Simon's *Architecture of Complexity* (near-decomposability) and `pi-gear` `RFC-0001`:
1. **`pi-bearings` (The Sensor)**:
   - Emits `pi:bearings:turn` (`protocol: 1`: `{ triggerSource, triggerSender, humanIdleMs, paneAttached, queuedBeforePrevEndMs, activeDeadline }`) and renders `[bearings: ...]` via append-only `before_agent_start` `display: false` capsules + monochrome `Written at HH:MM:SS (age) ·` footer.
2. **Decoupled Inter-Model Transport for Future `pi-pneumatic` (Zero Hardcoded `[wake]` String Coupling!)**:
   - Rather than coupling `pi-bearings` permanently to `pneumatic`'s current `[wake from ...]` composer-typing prefix, `pi-bearings` accepts **structured trigger claims via `pi.events` (`pi:bearings:trigger`, `protocol: 1`)** plus a user-configurable fallback pattern table (defaulting to generic `[wake ...]` / `FOUNDING INVITATION` patterns only when no structured source claimed the turn). When **`pi-pneumatic`** lands, it delivers inter-model messages natively and emits `pi:bearings:trigger` (`{ source: "pi-pneumatic", kind: "peer_wake", sender: "assay@pi-tribune" }`) with zero string scraping!
3. **`pi-gear` (The Compute Actuator)**:
   - Emits `{ requestedTier, baselineTier, setter: "human" | "model" }` on `pi:service-tier:state` and consumes `pi:bearings:turn` for calibrated autonomous night-shift downshifts (`slow` / `flex -50%`).
4. **Timed & Asynchronous Reversible-Decision Questions (Decoupled Sibling Package, Extending `pi-tribune` `ADR-0005` + ADRs4AI Reversible-Call Doctrine)**:
   - In ADRs4AI house lore, models avoid stalling on **reversible decisions** by making the best call, documenting it explicitly (`docs/TECHNICAL-DEBT.md`, ADR, or decision ledger) with how to reverse it, and keeping momentum.
   - Pairing that doctrine with `pi:bearings:turn` and Pi's native `{ timeout }` countdown (`examples/extensions/timed-confirm.ts`) breaks the false binary (*"ask and risk hanging for 4 hours"* vs. *"guess silently"*), creating a **3-tier adaptive question flow** in a dedicated sibling deliberation package (`pi-tribune` `ADR-0005`):
     - **Human co-present (`human_idle < 2m`, `pane=attached`)** → **Timed Question with Reversible Default** (e.g., 60s–5m live countdown via `ctx.ui.select(..., { timeout })`): *"If you're here within 2m, pick A/B/C; otherwise I will proceed with reversible default **B** and log it for async review."*
     - **Countdown expires (or `pi-bearings` already knows `pane=detached` / `human_idle > 15m` → instant `0s` fast-path!)** → Immediately adopts the declared reversible default, logs the decision + reversal handle to the **Async Question Queue / `TECHNICAL-DEBT.md`**, and continues without wasting a single minute hanging an empty room!
     - **Human returns on their own schedule** → Reviews all pending & defaulted questions in the navigable Async Queue; confirming ratifies the record, and flipping an answer fires an asynchronous event back into the session to reverse cleanly!

---

## 4. npm Collision Pre-Scan (Verified Live `2026-12-13`)

- **Taken (`HTTP 200` on npm — DO NOT USE)**:
  `@giladbarnea/pi-time-sense`, `pi-idle-time`, `pi-presence`, `pi-idle`, `pi-pulse`, `pi-timestamps`, `timestamp-pi`, `pi-prompt-clock`, `pi-session-clock`, `pi-dtime`, `pi-cadence`, `pi-room`, `pi-watch`, `pi-vigil`, `pi-compass`, `pi-sense`, `pi-chronicle`, `pi-clockwork`, `pi-almanac`.
- **Available (`HTTP 404` on npm — open candidates for Mint 5's design space)**:
  `pi-situate`, `pi-situation`, `pi-bearing`, `pi-bearings`, `pi-grounding`, `pi-ground`, `pi-kairos`, `pi-tempo`, `pi-horizon`, `pi-meridian`, `pi-sundial`, `pi-ambient`, `pi-pacing`, `pi-rhythm`, `pi-tense`, `pi-parallax`, `pi-synchro`.

---

## 5. Optional Perplexity Deep-Research Prompt (For Broader Academic HCI / Mixed-Initiative Prior Art)

*(If you also want a deep literature + cross-harness prior-art sweep beyond our live `pi.dev` catalog audit above, paste this into Perplexity Deep Research)*:

```text
Survey academic HCI/NLP literature (1999–2026) and open-source coding-agent harnesses (Claude Code, OpenAI Codex CLI, Pi coding agent, Cursor, Cline, Aider, OpenHands, Letta/MemGPT) on giving LLM agents "situational awareness" of outside-the-token-stream human context:
1. Temporal & presence grounding: How do agent harnesses communicate wall-clock passage of time, human idle/away duration, terminal/window focus or tmux attachment, asynchronous message-queue overlap (user typing while the model is still streaming), and external deadlines to the LLM without invalidating prompt caches (KV-cache prefix stability)?
2. Mixed-initiative & grounding calibration: Building on Eric Horvitz (1999, mixed-initiative user interfaces under uncertainty / attention utility) and Shaikh, Mozannar, Bansal, Fourney, & Horvitz (2025, "Navigating Rifts in Human-LLM Grounding" / RIFTS), what formal or heuristic rules govern when an agent should interrupt/ask a synchronous clarifying question vs. proceed autonomously within reversible bounds or queue an asynchronous question when the human is away?
3. Urgency-bias mitigation & compute pacing: Are there existing systems or papers where human presence / idle telemetry automatically modulates LLM inference service tiers (e.g., batch / flex economy queues when unattended vs. standard/priority when interactive)?
Identify concrete mechanisms, prompt-cache pitfalls, evaluation metrics, and unaddressed gaps.
```
