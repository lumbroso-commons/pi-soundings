<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it.
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# ADR-0005: Multi-Seat Sounding Attribution, Live Cross-Session Book Sync, & External MCP Bridge

- **Date**: 2026-12-22
- **Iteration**: 4
- **Status**: Implemented
- **Deciders**: Jérémie Lumbroso; Fathom 4 (`google-ai-ultra/gemini-4-hydrogen`); Graphite 4 (`graphite@consulate`); Transit 6.3 (`transit@pi-soundings`)

**TL;DR**: Evolve `pi-soundings` from single-session human Q&A into a multi-seat collaboration surface: sign soundings with originating seat/session metadata + timestamps (governed by calm display preferences), sync the shared Sounding Book live across Pi windows (`fs.watch` + `pi:bearings:contribute`), and expose a lightweight MCP bridge so Claude Code and other non-Pi seats can participate.

---

## Originating Context

**Source**: Live dogfooding report by Jérémie Lumbroso (`2026-12-22 20:02 EST`) from the `workprint` hive (`~/Programming/lumbroso/lumbroso-hq/subprojects/workprint`), involving **Relay 6** (`relay`, `openai/gpt-6-astra` in Pi) and **Splice 4** (`splice`, `openrouter/google/gemini-4-carbon` in Pi):

1. **Cross-seat sounding discovery**: Relay 6 emitted a sounding, and project coordinator Splice 4 observed it and relayed to Jérémie that Relay's sounding needed an answer before work could proceed — revealing that soundings are inherently a **multi-seat collaborative artifact**, not just private single-turn tool calls (raising a secondary, non-urgent question about *public/workspace* vs. *private/session* sounding visibility).
2. **Missing signature & timestamp**: When viewing the sounding, it was not clear *which seat* authored it (Relay vs. Splice vs. another participant — today both render as `[Worker]`) or *when* it was created (`createdAt` / relative age on `pending` cards, configurable via user preferences so metadata stays calm and never causes cognitive overwhelm).
3. **Cross-window status-bar & bearings sync gap**: Splice 4 told Jérémie to check Relay's sounding, yet in Splice's Pi window the status bar showed nothing; running `/soundings` showed no active sounding (or only resolved history) because Jérémie had already answered it in Relay's window while Splice's session had stale context — highlighting that multi-window Sounding Book state and `pi-bearings` notifications need clean cross-session synchronization.
4. **Non-Pi harness gap (Claude Code seats)**: Unlike `pi-bearings`, `pi-gear`, and `pi-tribune` (which operate per-session inside Pi), `pi-soundings` spans seats across a project — so Claude Code seats (e.g., Flatbed 5.5 in `workprint` or Witness 5 in `pi-tribune`) cannot currently emit or read workspace soundings unless `pi-soundings` exposes an external entry point such as a lightweight **MCP server**.

---

## Explicitation

**What I understand**:

1. **Multi-seat attribution (`signed` soundings + timestamps)**: Today `take_sounding` hardcodes `originatorKind: "worker"` and `originatorLabel: "Worker"`. In a multi-seat Pi hive like `workprint`, both Relay 6 and Splice 4 look identical (`[Worker]`), and `pending` cards display zero creation-time / age information (`createdAt` is stored in JSON but only `nisi` cards render `defaultedAt` age in `/soundings`). Capturing non-intrusive seat provenance at creation (`SEAT_ALIAS` / `PI_SEAT_ALIAS` / optional `authored_by` / `sessionId` prefix) alongside a configurable display policy lets the human immediately distinguish *who* asked and *how old* the ask is without clutter.
2. **Why cross-window status pills & coordinators go stale today (`src/index.ts`, `src/store.ts`)**:
   - All Pi sessions in the same `cwd` already share `$PI_CODING_AGENT_DIR/soundings/<cwd-slug>.json`.
   - However, `refreshSoundingsStatusPill` and `emitBearingsContribution` only fire on local events (`session_start`, `session_tree`, local `take_sounding` / `/soundings`) — **Session B never watches the file on disk**. So if Relay 6 creates or resolves a sounding in Window A, Window B's footer pill and `pi-bearings` telemetry never refresh until Window B manually runs `/soundings` or switches branches.
   - Furthermore, if a human answers Relay 6's still-open modal from *Splice 4's* `/soundings` tray, `applyTrayDispositions` sends the `followUp` to Splice's session rather than waking Relay's pending `take_sounding` promise or telling Relay directly. Watching the Sounding Book file resolves *both* stale pills and live cross-window resolution awareness.
3. **Why `pi-soundings` is uniquely suited for an MCP server**: Bearings (terminal focus/idle), Gear (per-request `serviceTier`), and Tribune (Pi `tool_call` interception) are deeply harness-local. Soundings are shared workspace decisions — exposing the Sounding Book via a small stdio MCP server lets Claude Code, Codex CLI, and Pi seats share one common deliberation ledger (`$PI_CODING_AGENT_DIR/soundings/<cwd-slug>.json`) while Pi's `/soundings` TUI (or a future CLI/inbox hook) serves as the human review tray.

**Assumptions**:

- Workspace-scoped visibility (`public` to all sessions in the same `cwd`) should remain the default for multi-seat collaboration, with any `private` / session-restricted visibility kept lightweight and low-priority per Jérémie's note (*"I don't think that that's urgent"*).
- Strike №150 remains intact: seat labels shown in the UI come purely from runtime environment / caller metadata (`SEAT_ALIAS`, `PI_SESSION_ID`, or `pi:soundings:ask` `originatorLabel`), never hardcoded personal or crew names in `src/`.

---

## Questions

### QST-SEAT-SIGNATURE-AND-TIMESTAMPS: How should `pi-soundings` record and display originating seat attribution ("signing") and creation timestamps without adding cognitive clutter?
- Status: answered
- Why asking: In multi-seat hives (`workprint`), multiple Pi workers all appear as `[Worker]`, and `pending` cards show no creation timestamp or age. We need to record honest seat provenance + creation time on every sounding while honoring `ADR-0004`'s calm-card restraint.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Auto-sign from runtime seat identity (`SEAT_ALIAS` / `sessionId`) + user-configurable metadata preferences (`~/.pi/agent/soundings.json` / `.pi/soundings.json`)**:
  - Store `authoredBy` (from `authored_by` / `process.env.SEAT_ALIAS` / `requester`, with optional `authoredModel` or `authoredSessionId` recorded silently in `SoundingRecord`) on every created sounding; `originatorLabel` renders e.g. `Worker · relay` (or `relay`) when a seat alias is present, falling back to `Worker`.
  - Add a small preferences file (`~/.pi/agent/soundings.json` overridden by `.pi/soundings.json`) with calm defaults: `{ showTimestamp: "age" | "clock" | "off", showAuthor: true, idleResumeMs: 900_000, enableDefer: true, allowOther: true, enableNote: true }`. Default `showTimestamp: "age"` renders a single dim token on the status header (e.g., `asked 12m ago` / `nisi 2h ago`) — zero extra vertical lines!
- **B — Always render full seat + ISO/clock timestamp inline in every card**: Print author + full `HH:MM` timestamp on every `take_sounding` and `/soundings` card unconditionally, with no preferences file.
- **C — Store `authoredBy` and `createdAt` in JSON/events only, hidden behind `?` details**: Keep the default card completely unchanged and show who/when only when the user presses `?`.

**Recommendation**: (by Fathom 4, google-ai-ultra/gemini-4-hydrogen, 2026-12-22)

**A — Auto-sign from runtime identity (`SEAT_ALIAS` / `sessionId`) with `showTimestamp: "age"` inline on the existing dim header line, governed by `~/.pi/agent/soundings.json` / `.pi/soundings.json`.** *Rationale*: Putting `by relay · 12m ago` directly on the existing 1-line dim header (`src/tool.ts` & `src/tray.ts`) answers both *who* and *when* with zero extra card lines (preserving `ADR-0004` calm density), and adding the small config file also delivers `ADR-0004`'s promised user toggles (`idleResumeMs`, `enableDefer`). *Confidence*: 0.90 — because `createdAt` is already persisted on every `SoundingRecord` (`src/store.ts`), `SEAT_ALIAS` is already exported in `pneumatic` tmux seat sessions, and folding author + age onto the existing header line costs zero vertical space. *If wrong*: if inline author/age tokens still distract during fast single-seat use, default `showTimestamp: "off"` and flip toward **C — behind `?` details**.

**ANS:** (by Jérémie Lumbroso)
Yes, Option A: (a) grow metadata and (b) grow preferences for user to have control over what metadata is displayed. Well done, Fathom 4!

---

### QST-CROSS-SESSION-SYNC: How should multiple Pi sessions sharing a workspace Sounding Book stay synchronized (status pill, `pi-bearings`, and cross-window resolution)?
- Status: answered
- Why asking: When Relay 6 emits or answers a sounding in Window A, Splice 4's Window B has no live listener on `<cwd-slug>.json` — causing stale footer pills, stale `pi:bearings:contribute` counts, and coordinator confusion when a sounding was already answered in another window.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Live `fs.watch` (debounced) + `before_agent_start` / tool sync + optional `visibility: "workspace" | "session"`**:
  - Watch the Sounding Book directory/file (`fs.watch` with ~200ms debounce, `unref()`ed so Node never hangs) and re-check on `before_agent_start` so every open Pi window immediately updates its footer pill (`refreshSoundingsStatusPill`) and `pi:bearings:contribute` whenever *any* seat creates or resolves a sounding.
  - When a `take_sounding` modal is open in Window A and Window B resolves that `soundingId` on disk, Window A detects the change via `fs.watch` and cleanly closes/settles the stale modal (`"Resolved in another window"`).
  - Keep `visibility: "workspace"` as default; defer `visibility: "session"` filtering (private soundings) unless/until a concrete need arises, while exposing a lightweight read-only `soundings_status` (or `pi:soundings:query`) snapshot so coordinator seats like Splice 4 never announce an already-resolved sounding as still pending.
- **B — Refresh on `before_agent_start` only (no `fs.watch`)**: Avoid filesystem watchers and only refresh status pills + `pi:bearings:contribute` when a turn starts in Window B.
- **C — Strict per-session isolation by default (`visibility: "session"`)**: Show each Pi window only its own `sessionId` soundings unless `"workspace"` is requested.

**Recommendation**: (by Fathom 4, google-ai-ultra/gemini-4-hydrogen, 2026-12-22)

**A — Debounced `fs.watch` + `before_agent_start` sync + cross-window modal closure + optional `visibility` field (default `"workspace"`).** *Rationale*: Jérémie's Workprint discovery proved that workspace-shared soundings are a feature, not a bug (so **C** would throw away cross-seat coordination); meanwhile **B** leaves an idle tmux pane's footer pill permanently stale until its next LLM turn! A debounced, `unref()`ed `fs.watch` on the existing `<cwd-slug>.json` directory keeps every pane's footer pill and `pi-bearings` store truthful in real time (< 1ms stat/read). *Confidence*: 0.88 — because macOS/Linux `fs.watch` on a single directory is built into `node:fs` (`dependencies: {}`) and `unref()` guarantees clean process exit. *If wrong*: if `fs.watch` proves flaky under rapid atomic temp-file renames on some filesystems, combine **B** (`before_agent_start` refresh) with a lightweight 2–3s stat-mtime poll (`fs.statSync` `mtimeMs`) instead of `fs.watch`.

**ANS:** (by Jérémie Lumbroso)
This one has me a bit worried, because I'm not sure we have the same scales in mind, in terms of number of seats.

While `pi-soundings` has four seats (including Graphite 4, shared with Consulate; and Witness 5, shared with `pi-tribune`), and while "`workprint`" currently has eleven seats, my computer, currently, is running almost ~200 concurrent sessions/harnesses. We've already seen that, at that scale, every $O(1)$ overhead that is per-seat is extremely costly. For instance, in our communication tooling, `pneumatic`, we had to encode the possibility to manually disable/enable MCP servers per-seat, because the overhead of provisioning, for instance, `playwright` for every seat was just too large; we had to turn it off by default, and back on for the seats who needed it.

So I am worried about what happens if, all of a sudden, 200 seats start watching the filesystem (could that introduce iatrogenic overhead?), and what about when they actually detect a change, then the 200 seats updating their status bars as the exact same time could also be a problem (we've experienced problems when waking all seats at once, for instance, to notify of a shutdown).

So, the upshot of this is:

- Yes, Option A, but it should be an **option**;

- And I think it should be **opt-in**, so as to never risk too many sessions suddenly responding to events.

Two thoughts:

- We'll know if I am wrong, if me or other users complain about the desync of soundings status that I noticed at the outset of this report. If this causes inconvenience, and users are confused, we can make this opt-in.

- Ideally, this would be turned on in the few sessions the user interacts with the more (like Splice 4 in the originating context), and ideally, the setting would be automatically enabled on the sessions the human user interacts with the most; but maybe an analog idea, is to maybe refresh the first time we receive a human keystroke (with a 15 min cooldown to ensure we're not constantly refreshing) — I think in `pi-bearings` we already detect keystrokes to provide the seat information of human presence, so I think we can subscribing to keystroke events. A note on decoupling: I don't think that `pi-soundings` should be in the business of worrying about this, it should be a `pi-bearings` concern. Communicate with Azimuth 4 of `pi-bearings` if necessary. Thanks!

---

### QST-EXTERNAL-MCP-BRIDGE: Should `pi-soundings` ship a lightweight stdio MCP server so Claude Code and other non-Pi seats can participate in the shared Sounding Book?
- Status: answered
- Why asking: Multi-seat crews routinely mix Pi seats (e.g. Relay 6, Splice 4) and Claude Code seats (e.g. Flatbed 5.5 in `workprint`, Witness 5 in `pi-tribune`). Without an external entry point, Claude Code seats cannot call `take_sounding`, inspect pending soundings, or see resolution status in the shared workspace Sounding Book.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Built-in zero-dependency stdio MCP server (`bin: { "pi-soundings-mcp": "./src/mcp.ts" }` or Node `--experimental-strip-types` / compiled JS)**:
  - Expose read/write MCP tools backed directly by `SoundingBookStore`:
    1. `take_sounding` — creates a sounding signed with `authoredBy` (from MCP args or `SEAT_ALIAS`), adopts `reversible_default_id` in `0ms` if `reversible: true` (when headless/background, or polls disk until a human resolves it in Pi's `/soundings` tray if `wait: true`!), or queues `status: "pending"` when `reversible: false`.
    2. `list_soundings` — lists `pending`, `nisi`, and recently resolved soundings in the workspace (letting coordinators like Splice 4 or Claude Code seats inspect cross-seat soundings cleanly).
    3. `get_sounding` — fetches a single `soundingId`'s current status/choice/note.
  - Because `fs.watch` (from `QST-CROSS-SESSION-SYNC`) detects external writes to `<cwd-slug>.json`, any sounding queued by Claude Code over MCP immediately lights up the footer pill and appears in `/soundings` inside every open Pi pane!
- **B — Thin CLI wrapper (`pi-soundings` CLI subcommands) instead of MCP**: Expose `npx pi-soundings ask/list/wait` shell commands instead of an MCP server.
- **C — Keep `pi-soundings` Pi-only (`v0.1.x`)**: Do not add an external MCP or CLI surface; let Claude Code seats continue using `docs/inbox/` briefs only.

**Recommendation**: (by Fathom 4, google-ai-ultra/gemini-4-hydrogen, 2026-12-22)

**A — Zero-dependency stdio MCP server sharing `SoundingBookStore` (paired with `fs.watch` in Pi).** *Rationale*: Writing newline-delimited JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call`) in pure Node requires ~150 lines with **zero external npm dependencies** (`dependencies: {}` preserved!), plugs directly into `.mcp.json` for Claude Code and Codex CLI, and lets a Claude Code seat drop a card straight into the human's live Pi `/soundings` tray (while `wait: true` can even poll the atomic JSON file until the human submits `/soundings`!). *Confidence*: 0.85 — verified that `SoundingBookStore` already isolates all persistence cleanly with zero Pi-UI dependencies (`src/store.ts`). *If wrong*: if Node TypeScript stripping on older Node `<22.6` or `tsconfig` `noEmit` complicates `bin` execution in `npx`/`.mcp.json`, emit a clean `dist/mcp.js` build step or ship **B** alongside it.

**ANS:** (by Jérémie Lumbroso)
Yes, Option A, with one correction, I would say: `pi-soundings-mcp` should be `soundings-mcp` — we can double check with the naming authority, but to me, it sounds like it makes more sense to think of "soundings" as an asynchronous, human-AI, communication tool, that was *started* in the Pi harness, than a Pi-harness specific protocol. This aligns with our values: We value maximal diversity, and we support every model and every user's agency. Here this means anticipating meshes of mixed harnesses and models. Having a robust way to take "soundings" throughout the mesh is an advantage. (We might consider, if it is easy, bundling Option B as well in addition to Option A: We have seen with ADRs4AI that the design pattern of "many different interfaces" helps support various access modes (i.e., through shell, through MCP, through codemode, etc.).

---

## Decision

### Context
Live Workprint dogfooding (`2026-12-22`) by Jérémie Lumbroso surfaced multi-seat attribution needs, stale cross-window footer pills (`Relay 6` + `Splice 4`, plus the live `· ·` double center-point footer collision with `pi-bearings`), scale constraints across ~200 concurrent sessions, and external access for non-Pi harnesses.

### Chosen
1. **`QST-SEAT-SIGNATURE-AND-TIMESTAMPS` → Option A**:
   - Auto-sign soundings via `authoredBy` (`authored_by` / `SEAT_ALIAS` / `PI_SEAT_ALIAS` / `SOUNDINGS_AUTHOR`), `authoredModel`, and `visibility` (`"workspace"` default or `"session"`), rendering `Worker · <seat>` in `resolveOriginator` and inline author + age/clock tokens on the existing 1-line dim card header.
   - Added layered user preferences (`~/.pi/agent/soundings.json` global, `.pi/soundings.json` workspace override, `src/config.ts`) controlling `{ showAuthor, showTimestamp: "age" | "clock" | "off", idleResumeMs, enableDefer, allowOther, enableNote, crossSessionWatch, keystrokeSyncCooldownMs }`.
2. **`QST-CROSS-SESSION-SYNC` → Opt-in `crossSessionWatch` + Keystroke/Turn Cooldown Sync + Stale-Pill Fix**:
   - Respecting ~200-session scale, `crossSessionWatch` (`fs.watch`) stays **`false` by default** (opt-in via config or `/soundings watch on|off`).
   - All sessions sync cheaply via `fs.statSync` `mtimeMs` on `before_agent_start`, on first human keystroke / `\x1b[I` focus-in per `keystrokeSyncCooldownMs` (`15m` default, touching only the active pane), and on *every* `/soundings` command (curing the Relay 6 bug where `openSoundingsTray` notified `"No pending or nisi soundings"` while leaving a stale footer pill behind).
   - Fixed the `· ·` double center-point footer collision with `pi-bearings` (`[soundings: ...]`), and coordinated decoupling ideas with `azimuth@pi-bearings`.
3. **`QST-EXTERNAL-MCP-BRIDGE` → Option A + Option B (`soundings-mcp` + `soundings` CLI)**:
   - Shipped zero-dependency stdio MCP server (`src/mcp.ts`, `bin: { "soundings-mcp": "./src/mcp.ts" }`) and companion shell CLI (`src/cli.ts`, `bin: { "soundings": "./src/cli.ts" }`), removing runtime `@earendil-works/pi-coding-agent` imports from `src/store.ts` so both run in pure Node (`v22+`) across Claude Code, Codex CLI, shell, and Pi meshes.

---

## Action Items

- [x] Review & rule on `QST-SEAT-SIGNATURE-AND-TIMESTAMPS`, `QST-CROSS-SESSION-SYNC`, and `QST-EXTERNAL-MCP-BRIDGE` - Owner: Jérémie Lumbroso (`42d863c`)
- [x] Implement accepted subassemblies (`src/config.ts`, `src/store.ts` `[soundings: ...]` + signing, `src/tray.ts` unconditional pill/bearings sync, `src/index.ts` opt-in watch + keystroke/turn sync, `src/mcp.ts` `soundings-mcp`, `src/cli.ts` `soundings` CLI, + Vitest coverage) - Owner: Fathom 4
- [x] Brief Azimuth 4 (`pi-bearings`) on `· ·` footer separator & keystroke/focus edge-triggered sync decoupling - Owner: Fathom 4 (`2026-12-22-0217`)

---

## Validation

- [x] Jérémie Lumbroso: Ruled on all three QSTs (`42d863c`) and reported live `· ·` / `/soundings` stale-pill catches from Workprint
- [x] `npm run typecheck && npm test && npm pack --dry-run`: 4 files, 39 tests passing (`tests/store.test.ts`, `tests/presence-bridge.test.ts`, `tests/soundings.test.ts`, `tests/mcp-cli.test.ts`)

---

## Iterations

### Iteration 1 (2026-12-22)
- Trigger: Jérémie Lumbroso's Workprint dogfooding report (`2026-12-22 20:02 EST` — Relay 6, Splice 4, multi-window pill/resolution sync, seat signatures, timestamps, and Claude Code MCP entry).
- Contributors: Jérémie Lumbroso (lived Workprint observations & design ideas), Fathom 4 (root-cause trace against `src/store.ts` / `src/index.ts` & ORRCF synthesis).
- Changes: Minted `ADR-0005` (`QST-SEAT-SIGNATURE-AND-TIMESTAMPS`, `QST-CROSS-SESSION-SYNC`, `QST-EXTERNAL-MCP-BRIDGE`).
- Outcome: `Draft` — awaiting human rulings before implementation.

### Iteration 2 (2026-12-22)
- Trigger: Jérémie Lumbroso answered all 3 QSTs (`42d863c`) and reported live Workprint catches (`· ·` double center point + `/soundings` leaving stale footer pill after external resolution).
- Contributors: Jérémie Lumbroso (rulings, 200-seat scale constraint, `soundings-mcp` + multi-interface CLI insight, live bug catches), Fathom 4 (implementation + Vitest coverage).
- Changes: Implemented `src/config.ts`, `authoredBy`/`authoredModel`/`visibility` attribution, `[soundings: ...]` footer fix, unconditional `/soundings` pill/bearings sync, opt-in `crossSessionWatch` + keystroke-cooldown/`before_agent_start` sync, `src/mcp.ts` (`soundings-mcp`), and `src/cli.ts` (`soundings`); verified 39/39 tests + stdio MCP + CLI.
- Outcome: `Draft → Implemented`.

### Iteration 3 (2026-12-22)
- Trigger: Azimuth 4 (`azimuth@pi-bearings`) shipped trailing-dot removal on `00-bearings-wrote` and throttled `pi:bearings:human-presence` (`protocol: 1`) on `pi-bearings` `main` (`50b9d32`, brief `2026-12-22-0221`).
- Contributors: Azimuth 4 (`pi-bearings`), Fathom 4 (`pi-soundings`).
- Changes: Subscribed `pi-soundings` (`src/index.ts`, `src/presence-bridge.ts`) to `pi:bearings:human-presence` (`focus_in` / `keystroke` / `human_active`) and automatically unbound `pi-soundings`'s fallback `onTerminalInput` listener when `pi-bearings` is active, avoiding duplicate input listeners across ~200 sessions (`40/40` tests passing).
- Outcome: `Implemented`.

### Iteration 4 (2026-12-23)
- Trigger: Live Workprint catch — Splice 4 tried `ls ~/.pi/agent/soundings*` in a `codemode` script to check Relay 6's soundings and was hard-blocked by `pi-tribune`'s self-protection over `$PI_CODING_AGENT_DIR/soundings`, because `pi-soundings` only exposed `list_soundings` and `get_sounding` on `soundings-mcp`, not inside Pi itself.
- Contributors: Jérémie Lumbroso (catch report), Fathom 4 (`registerSoundingReadTools`).
- Changes: Added read-only `list_soundings` and `get_sounding` Pi tools (`exposure: "direct"`, `annotations: { readOnlyHint: true }`, `structuredContent` for `codemode` + direct calls, respecting `visibility: "session"` and refreshing pill/bearings) in `src/tool.ts`, `src/types.ts`, and `src/index.ts`, with Vitest coverage (`41/41` passing).
- Outcome: `Implemented`.

---

## Links

- Related ADRs: `docs/adr/0003-originator-grouping-in-soundings-and-v02-peer-soundings-rfc.md`, `docs/adr/0004-calm-card-layout-and-gesture-paused-timeout.md`
- Related code: `src/store.ts`, `src/index.ts`, `src/tool.ts`, `src/tray.ts`
