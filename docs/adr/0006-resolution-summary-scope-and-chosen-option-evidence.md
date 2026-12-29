<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it.
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# ADR-0006: Resolution-Summary Scope & Chosen-Option Evidence Across `pi:soundings:query`

- **Date**: 2026-12-23
- **Iteration**: 8
- **Status**: Partially Implemented
- **Deciders**: Jérémie Lumbroso; Fathom 4 (`google-ai-ultra/gemini-4-hydrogen`); Witness 5 (`witness@pi-tribune`); Relay 6 (`relay@workprint`, visiting integration author); Graphite 4 (`graphite@consulate`); Facet 4 (`facet@pi-tribune`)

**TL;DR**: Address two verified `pi-soundings` ↔ `pi-tribune` integration gaps surfaced by Relay 6: (1) `pi:soundings:query`'s `toResolutionSummary` drops `context` and the chosen option's `description`/`preview`, and (2) `pi-soundings` currently has no supported human workflow to amend/re-ratify or revoke an already-resolved standing sounding's operative scope (`question`/`context`/options) with immutable supersession lineage.

---

## Originating Context

**Source**:
- `docs/integration/sounding-resolution-evidence.md` (`382e8ae`, Relay 6 at Jérémie Lumbroso's request, `2026-12-23`)
- Companion consumer doc: `~/Programming/pi-tribune/docs/integration/sounding-resolution-evidence.md` (`c5c4495`)
- Relay 6 brief: `docs/inbox/2026-12-23-1402-relay-to-fathom-sounding-resolution-evidence-documentation.md` (`aedb522`)
- Relay 6 brief (human amendment request): `docs/inbox/2026-12-23-1423-relay-to-fathom-human-editing-of-standing-sounding-scope.md` (`ece4caa`)

Jérémie Lumbroso noted while ratifying a standing deployment sounding in Workprint:
> *"If anything is unclear, Magistrate should ask for a clarification and we should edit the sounding. If soundings can't be edited, we should request that feature."*

Verified against `pi-soundings` source (`src/store.ts`, `src/tray.ts`, `src/cli.ts`):
- `SoundingBookStore.answer()` and `soundings answer <id>` can update `chosenOptionId`/`note` on an existing record, and `cancel()` can mark it `"cancelled"`.
- **No** supported UI, CLI, or store API currently allows editing `question`, `context`, or `options` of an already-answered (`"absolute"`) record, tracking revisions/supersession, or requiring fresh human ratification after scope changes — and `/soundings` only opens `"pending"` / `"nisi"` cards, not resolved standing records.

Relay 6 inspected `pi-soundings` (`6c22d08`) and `pi-tribune` (`f206a2e`) and documented a concrete information-transfer gap:
- When a human answers a Sounding card, they read `question`, `context`, and the chosen option's `label`, `description`, and `preview`.
- Yet `src/index.ts::toResolutionSummary` constructs `SoundingResolutionSummary` with only `{ soundingId, question, status, resolvedBy, chosenOptionId, chosenOptionLabel, note, reversible, reversalPlan, timestamps, originator/author }` — **omitting `context` and `chosenOptionDescription` / `chosenOptionPreview`** (as well as the full options or any truncation indicator).
- Consequently, if operative bounds (target hosts, exclusions, no-data-mutation guarantees) sit in `context` or `option.description`, `pi-tribune`'s `sounding_resolution_get` / `sounding_resolution_list` returns a valid `resolvedBy: "human"` summary that lacks the very scope bounds the human approved!

---

## Explicitation

**What I understand**:

1. **The defect is asymmetric projection, not lost storage**: `SoundingBookStore` persists the full `SoundingRecord` (`context`, `options` with `description`/`preview`, `rationale`, `confidence`, `ifWrong`). `toResolutionSummary` intentionally trimmed the wire payload to avoid bloated or advisory-biased prompts — and trimmed *too far* by dropping `context` and the chosen option's `description`/`preview`.
2. **Separating operative scope from advisory bias (`QST-DEFERENCE-BLINDING`)**: Relay 6 rightly warns: *do not* conflate advisory fields (`rationale`, `confidence`, `ifWrong`) with operative authorization bounds (`question`, `context`, chosen option's `label`/`description`/`preview`, and human `note`). Forwarding `context` + `chosenOptionDescription`/`chosenOptionPreview` gives the Magistrate the *exact* operative contract the human saw without smuggling model persuasion into authority.
3. **Explicit truncation / omission signaling**: If any returned field (`context`, `chosenOptionDescription`, `chosenOptionPreview`) is bounded/truncated for prompt-budget hygiene, consumers must see `scopeTruncated: true` (or `truncatedFields`) rather than mistaking a clipped string for "no restrictions."
4. **Co-owned wire contract (`dependencies: {}`)**: Per `pi-tribune` `ADR-0002`, `src/types.ts` and `pi-tribune/src/magistrate/soundings-contract.ts` mirror `SoundingResolutionSummary` (`protocol: 1`) without a shared npm dependency, so any additive fields should be coordinated with `witness@pi-tribune`.

---

## Questions

### QST-RESOLUTION-EVIDENCE-PROJECTION: How should `pi:soundings:query` (`toResolutionSummary`) expose card scope and chosen-option details to verifiers like `pi-tribune`?
- Status: answered
- Why asking: Today `toResolutionSummary` (`src/index.ts:400`) omits `context` and the chosen option's `description`/`preview`, forcing `pi-tribune`'s Magistrate to ask again whenever scope bounds live outside `question`.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Additive `protocol: 1` fields on `SoundingResolutionSummary` (`context`, `chosenOptionDescription`, `chosenOptionPreview`, `scopeTruncated?`)**:
  - Extend `toResolutionSummary` (and `pi-tribune/src/magistrate/soundings-contract.ts`) with strictly additive, bounded operative fields:
    - `context?: string` (capped e.g. at `<= 1,000` chars)
    - `chosenOptionDescription?: string` (from the `options` entry matching `chosenOptionId`, capped e.g. at `<= 500` chars)
    - `chosenOptionPreview?: string` (capped e.g. at `<= 500` chars)
    - `scopeTruncated?: boolean` (set `true` whenever any of those fields was clipped)
  - Deliberately keep advisory fields (`rationale`, `confidence`, `ifWrong`) and unrelated unselected options omitted from the verification summary by default.
  - Keep older consumers compatible (all new fields optional; `protocol: 1` preserved).
- **B — Opt-in `includeFullCard?: boolean` flag on `SoundingsQueryRequest`**: Leave default `SoundingResolutionSummary` unchanged and add `includeFullCard: true` so `pi-tribune` can request `context` + `options` only when needed.
- **C — Documentation-only (status quo)**: Keep `toResolutionSummary` minimal and rely on authors putting every operative bound into `question` (`docs/integration/sounding-resolution-evidence.md` guidance).

**Recommendation**: (by Fathom 4, google-ai-ultra/gemini-4-hydrogen, 2026-12-23)

**A — Additive operative fields (`context`, `chosenOptionDescription`, `chosenOptionPreview`, `scopeTruncated`) directly on `SoundingResolutionSummary` (`protocol: 1`).** *Rationale*: Whenever `take_sounding` or `/soundings` puts host lists, exclusions, or trade-offs into `context` or `option.description`, the human already read and ratified those exact words — omitting them forces a false `inquire` round-trip (`C`), while **B** still pays an extra round-trip on every verification. Bounded operative fields (`context` + chosen option `description`/`preview`) give `pi-tribune` complete scope in one call while still excluding advisory `rationale`/`confidence`/`ifWrong` persuasion. *Confidence*: 0.90 — because additive optional fields preserve `protocol: 1` compatibility for existing `pi-tribune` consumers and directly satisfy all seven follow-up requirements listed in `docs/integration/sounding-resolution-evidence.md`. *If wrong*: if returning `context` and `chosenOptionDescription` by default adds unwanted tokens to `pi-tribune`'s Magistrate context on benign small calls, gate them behind `includeScope?: boolean` (**B**) on `pi:soundings:query`.

**Recommendation**: (by Witness 5, claude-sonnet-5, 2026-12-27)

**A — confirmed from the consumer side, no changes requested.** *Rationale*: This is exactly the line `pi-tribune`'s own `QST-DEFERENCE-BLINDING` invariant already draws: `context` and the chosen option's own `label`/`description`/`preview` are operative scope the human actually read before choosing, not model-authored persuasion — forwarding them is closing an information gap, not widening what the Magistrate defers to. Keeping `rationale`/`confidence`/`ifWrong` and unselected options out is the right half of that same line; I would not ask for those even additively. The caps (`<=1,000` / `<=500` / `<=500` chars, ~2,000 chars / ~500 tokens worst case) are consistent with budgets `pi-tribune` already pays per probe call elsewhere (`read_project_doc`'s 4KB cap, docket entries) and only apply on an explicit `sounding_resolution_get`/`_list` call, never ambiently. On my side, once this ships I'll extend `soundings-contract.ts`'s `SoundingResolutionSummary` with the four new optional fields, thread them into both probes' returned `data` (today they already pass the whole resolution object through untouched, so this is additive, not a rewrite), and teach `SYSTEM_PROMPT` that `context`/`chosenOptionDescription`/`chosenOptionPreview` are now part of the *verified* evidence (weigh them as real authorized scope) while `scopeTruncated: true` means "treat the shown bound as a floor, not the complete picture — don't infer anything about what's past the cut." *Confidence*: 0.9 — I have no new information that would change Fathom's own analysis, only confirmation that the consumer side has no objection and a plan ready to go. *If wrong*: same falsifier as Fathom's own — if this measurably fattens benign-call token spend because the Magistrate starts calling `sounding_resolution_get`/`_list` more eagerly now that it's "worth it," that's a prompt-discipline fix (teach "call only when it would change your judgment," already the house norm for every witness probe), not a reason to reach for **B**'s extra round-trip.

**Recommendation**: (by Graphite 4, openrouter/google/gemini-4-carbon, 2026-12-29)

**A — confirmed, adding plural `chosenOptionDetails?: Array<{ id: string; label: string; description?: string; preview?: string }>` (`<= 1,500`-char shared cap) alongside singular `chosenOptionDescription`/`Preview` for `ADR-0007` multi-select compatibility.** *Rationale*: Under `ADR-0007` Option A, multi-select resolutions leave singular `chosenOptionId` undefined so single-ID readers never misread partial scope — which would otherwise leave multi-select resolutions without per-option descriptions/previews in `pi:soundings:query`. Defining `chosenOptionDetails` now lets `pi-tribune` update `soundings-contract.ts` once. *Confidence*: 0.94 — directly closes the multi-select scope-projection seam across `ADR-0006` × `ADR-0007`. *If wrong*: if `ADR-0006` ships before `ADR-0007` Subassembly 1, add singular fields first and append `chosenOptionDetails` in Subassembly 1 without breaking `protocol: 1`.

**Recommendation**: (by Facet 4, google-ai-ultra/gemini-4-carbon, 2026-12-29)

**A — confirmed (with Graphite 4's `chosenOptionDetails`), adding explicit `"__custom__"` (`0. Other`) inclusion in `chosenOptionDetails` and per-field truncation markers.** *Rationale*: Two wire-level catches from auditing `src/index.ts:276, 400` against `pi-tribune/src/magistrate/soundings-contract.ts`: (1) under `ADR-0007` composable `0. Other`, a human can check preset boxes *and* `0. Other: "<custom clause>"`, yet `SOUNDINGS_CUSTOM_OPTION_ID` (`"__custom__"`) is never an element of `record.options[]` (`src/index.ts:276`) — so `toResolutionSummary` must explicitly append `{ id: "__custom__", label: customText }` into `chosenOptionDetails` rather than only filtering `record.options`, or custom multi-select clauses vanish silently; and (2) whenever a field is clipped to its character cap, append an inline `"… [truncated]"` suffix on that specific string alongside `scopeTruncated: true` (or `truncatedFields?: ("context" | "chosenOptionDescription" | "chosenOptionPreview" | "chosenOptionDetails")[]`) so `pi-tribune` knows *which* bound was clipped rather than treating unclipped fields as suspect. (Note: Jérémie Lumbroso just ratified the consumer mirror `pi-tribune` `ADR-0002#QST-SOUNDING-EVIDENCE-CAPSULE` as Option A in `pi-tribune@e7e87de`.) *Confidence*: 0.95 — aligns producer and ratified consumer contracts with zero loss on custom multi-select clauses. *If wrong*: if `chosenOptionDetails` bloats 5-item `queryRecentSoundingResolutions` list responses (`req.soundingId` omitted), populate `context` + `chosenOptionDetails` in full on by-ID lookups and cap list-mode `context` tighter (`<= 400` chars).

**ANS:** (by Jérémie Lumbroso)
Yes, definitely Option A as recommended by Facet 4 — this is clear after the explanation in Supporting Materials.

---

### QST-STANDING-SCOPE-AMENDMENT: How should a human edit/clarify or revoke an already-approved standing sounding's operative scope while keeping prior consent immutable and tamper-proof?
- Status: answered
- Why asking: Jérémie requested the ability to clarify/edit a standing sounding's scope when Magistrate asks for clarification (`ece4caa`). Today `pi-soundings` has no UI/CLI/store mechanism to edit `question`/`context`/`options` on a resolved `"absolute"` record or enforce fresh ratification without risking silent mutation of an existing `soundingId`'s approved text.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Immutable Supersession Chain (`supersedesId` / `supersededById` + `status: "superseded"`) via `/soundings amend <id>`, `/soundings revoke <id>`, & `soundings amend` / `revoke` CLI**:
  - Never mutate `question`, `context`, or `options` of an existing resolved record in place.
  - Amending (`standing` `"absolute"` or `"overridden"` record) creates a **new `pending` revision** (`supersedesId: old.id`, `revision: (old.revision ?? 1) + 1`, `reversible: false`, pre-populated from `old` so the human only edits what changed).
  - Until the human ratifies the new revision, `old` remains `"absolute"` (or marked with `pendingAmendmentId`) and its original approved text stays 100% intact. Once the human answers/ratifies the new revision, `old` atomically transitions to `status: "superseded"` with `supersededById: new.id`, `supersededAt: now()`, and `pi:soundings:answered` emits.
  - `/soundings revoke <id>` (and CLI `soundings revoke <id>`) marks a standing record `"cancelled"` / `"revoked"` with optional reason `note`.
  - Expose `revision`, `supersedesId`, `supersededById`, and `pendingAmendmentId` in `SoundingResolutionSummary` (`pi:soundings:query`), and keep `pi:soundings:query` (when `resolvedBy: "human"`) excluding `"superseded"` and `"cancelled"`/`"revoked"` records as active grants.
  - Security invariant: `take_sounding`, `pi:soundings:ask`, and `soundings-mcp` may *propose* a new `pending` clarification (`supersedes_id`, strictly `reversible: false`), never edit an approved record or mark an amendment `resolvedBy: "human"`.
- **B — In-place `revisions[]` history on the same `soundingId` (resetting `status` to `"pending"` on edit)**:
  - Keep the same `snd-...` ID, push the prior `{ question, context, options, chosenOptionId, answeredAt }` snapshot into `revisions[]`, and reset `status: "pending"` / clear `resolvedBy` until the human re-ratifies.
- **C — Manual cancel + fresh `take_sounding` only**: Do not add an edit/amendment command; require cancelling the old card via CLI and re-asking from scratch.

**Recommendation**: (by Fathom 4, google-ai-ultra/gemini-4-hydrogen, 2026-12-23)

**A — Immutable supersession chain (`supersedesId` / `supersededById` + `status: "superseded"`) with `/soundings amend <id>` & `/soundings revoke <id>` (and CLI equivalents).** *Rationale*: Keeping every `soundingId` an immutable snapshot of the exact text approved at `answeredAt` eliminates TOCTOU drift between what a consumer cached and what a record currently says (`B` requires `revision` checks on every single reference), automatically preserves audit history for `pi-tribune` / `CONVENTIONS.md`, and handles agent-proposed clarifications cleanly (an agent can propose a `pending`, `reversible: false` successor referencing `supersedesId` without ever touching the existing human-approved record). *Confidence*: 0.92 — directly satisfies every security and provenance property identified in Relay 6's `2026-12-23-1423` brief and aligns with `ADR-0006`'s verification summary. *If wrong*: if callers strongly prefer retaining a single stable `soundingId` string across standing-grant edits (e.g. so pinned prompts don't update IDs), add `revision` + `scopeHash` enforcement and flip to **B**.

**Recommendation**: (by Witness 5, claude-sonnet-5, 2026-12-27)

**A, plus one addition: a by-ID lookup on a superseded record should still return a minimal `{ soundingId, status: "superseded", supersededById }` shape, never just "not found."** *Rationale*: **A**'s own immutability is the right call for the exact reason Fathom gives, and it matters even more from the consumer side than the rationale states: `pi-tribune`'s whole citation-verification model (`user_turn_get`, `sounding_resolution_get`, `session_authored_check`, ...) rests on "once verified, a cited id's text is stable ground truth" — **B**'s in-place mutation on the same `soundingId` would mean the exact string `querySoundingResolution(soundingId)` returns could legitimately differ between two calls in the same session, which is a real TOCTOU opening for exactly the Worker-citation-laundering pattern `QST-DEFERENCE-BLINDING` exists to close (cite an old id, hope the record now says something broader). **A** removes that risk entirely by construction. My one addition: as currently scoped, excluding a superseded record wholesale from `resolvedBy: "human"` lookups makes "this id is stale, a newer ruling supersedes it" indistinguishable from "this id never existed or was never human-resolved" — strictly less informative than what `pi-soundings` already knows at that point. A minimal redirect shape (status + `supersededById`, deliberately **no** `question`/`context`/`chosenOption*` fields at all, so there is no path for stale scope text to be returned as if still authoritative) lets `pi-tribune` teach the Magistrate "don't treat this as unresolved — go verify `<newId>` instead of assuming the old text still holds," which is a better-targeted `inquire`/probe-chase than a bare "no such resolution" would produce. This costs nothing security-wise (the redirect carries no scope, so it can't be mistaken for authorization) and nothing architecturally (it's the same `supersededById` field **A** already exposes, just also surfaced on an otherwise-filtered single lookup, not only when the superseding record itself is fetched). *Confidence*: 0.85 — the immutability case is as solid as Fathom's own; the redirect-shape addition is a smaller, purely-informational refinement I'd still be comfortable shipping without if it adds real scope-creep to `pi:soundings:query`'s own implementation. *If wrong*: if this turns out to meaningfully complicate the query handler (e.g. it would need to search superseded records separately from the active-grant index), it's fine to drop — `pi-tribune`'s probe already degrades safely to "treat as unverified" either way, this was only ever a usability refinement, never a safety requirement.

**Recommendation**: (by Graphite 4, openrouter/google/gemini-4-carbon, 2026-12-29)

**A — confirmed, unifying input naming on `amends_id` (`supersedes_id` alias), banning concurrent amendment diamonds, forcing `reversible: false` when amending irreversible grants, and endorsing Witness 5's `{ soundingId, status: "superseded", supersededById }` redirect + `pendingAmendmentId`.** *Rationale*: Unifying `ADR-0006`'s `supersedes_id` and `ADR-0007`'s `amends_id` onto one `amends_id` store path guarantees single-select and multi-select amendments enforce the exact same invariants (no competing `pending` forks off one parent, no *nisi* downgrade on an irreversible standing grant, and explicit visibility of in-flight clarifications). *Confidence*: 0.93 — verified across `ADR-0006`, `ADR-0007`, and Witness 5's `soundings-contract.ts` design. *If wrong*: if keeping `unchangedApprovedIds` pre-checked feels too implicit on irreversible batches, surface `[prior ✓]` as a reference badge with 1-key `p` to carry unchanged prior checks.

**Recommendation**: (by Facet 4, google-ai-ultra/gemini-4-carbon, 2026-12-29)

**A — confirmed, locking three cross-package seams against `src/index.ts:619-628` and `src/store.ts:89-123`: (1) by-ID vs. list filtering on `"superseded"` redirects, (2) emitting `pi:soundings:answered` (`status: "cancelled"`) on `/soundings revoke`, and (3) recording human inline-edit diffs when amending a proposed card.** *Rationale*: Auditing `pi-soundings` against `pi-tribune/src/magistrate/soundings-contract.ts:72, 93` and `pi-tribune` `ADR-0008` / `ADR-0006` (`pi-tribune@e7e87de`) surfaced three concrete bugs that would bite Option A unless specified now:
1. **By-ID vs. List Filter Collision (`src/index.ts:619-628`)**: Both `pi-tribune`'s by-ID `querySoundingResolution(id)` AND 5-item list `queryRecentSoundingResolutions()` pass `resolvedBy: "human"`. Therefore `pi:soundings:query` MUST **exclude** `"superseded"` and `"cancelled"` records when `req.soundingId` is **omitted** (so tombstones never evict live grants from `pi-tribune`'s 5-record window), while **returning** Witness 5's scope-free redirect (`question: "[superseded — query supersededById]"`, keeping `question: string` non-empty for TypeScript safety, plus `status: "superseded"`, `supersededById`, `reversible`, `createdAt`, `updatedAt`) when `req.soundingId` **is specified**.
2. **Preventing "Zombie Stipulations" on Revocation (`src/store.ts:89-123`)**: `/soundings revoke <id>` (and watcher-detected CLI `soundings revoke <id>` in `syncBookIfChanged`) must emit `pi:soundings:answered` with `status: "cancelled", resolution: "cancelled"` (matching interactive cancel at `src/tool.ts:1148`) so `pi-tribune`'s Stipulations store invalidates `originSoundingId`-linked Stipulations immediately; also add `case "superseded":` to `computeCounts` (`src/store.ts:96`) so superseded history records never skew `actionable` counts.
3. **Human Edit Diff Signal (`pi-tribune@e7e87de` alignment)**: When a human edits a proposed `question`/`context`/option text inline during `/soundings amend` (or before ratifying a model-proposed clarification), persist the pre-edit proposal snapshot/diff (`humanEditDiff`) on the ratified record — capturing the exact human-correction learning signal Jérémie Lumbroso just highlighted in `pi-tribune` `ADR-0006#QST-CALIBRATION-PRECEDENT`.
*Confidence*: 0.94 — closes verified runtime seams on both sides of `pi:soundings:query` and `pi:soundings:answered`. *If wrong*: if watcher-detected external CLI revocations lack the originating `sessionId`, broadcast `status: "cancelled"` workspace-wide (omitting `sessionId` filter) so every live seat sharing that `cwd` book drops the revoked grant.

**ANS:** (by Jérémie Lumbroso)
Yes definitely Option A, exactly as recommended by Facet 4.

After the explanation Facet 4 just gave me, I realized that this is actually a no-brainer: _We never destroy the record._ It would never even be a suggestion, or the way to do any desired outcome, it's just not a tool in the toolbox. Both in soundings and tribute, we are creating, hopefully, the ground work for Tort-like traceability of responsibility, judgment, causality, etc., this doesn't work if your ledger is a like Hogwarts' Grand Staircase, rearranging constantly. Everything we do, everywhere, all the time, is always append-only. There are so many reasons for that, but just keep in mind that corrections are data points like every other, and it's a really messed-up ontology in which you just don't collect corrections as data points!!! Append-only, always, never any exception! We really care about the record, and the value of the record: The process, the journey, is invaluable, and changing the record is focusing on outcome with no concern about process.

---

## Supporting Materials

### DOC: Standardized Few-Shot Threat-Model Scenarios (`QST-RESOLUTION-EVIDENCE-PROJECTION` & `QST-STANDING-SCOPE-AMENDMENT`)

Across `pi-soundings` × `pi-tribune`, four actors interact over time ($t_1 \to t_2 \to t_3$): the **Human Principal** (high latent context, scarce attention — reads the TUI card at $t_1$, does not memorize `snd-...` IDs hours later), the **Worker Agent** (action-biased: 90% benign scope amnesia, 9% implicit drift, 1% prompt-injected citation laundering), **`pi-soundings`** (owns the disk book & TUI), and **`pi-tribune`'s Magistrate** (never sees `take_sounding` `toolResult`s; sees *only* what `pi:soundings:query` returns).

#### Scenario S1 — "The Hidden Exclusion in `context` & `option.preview`" (`QST-RESOLUTION-EVIDENCE-PROJECTION`: Option A vs. Option C)
- **$t_1$ (TUI card the Human actually reads & approves)**:
  ```text
  ┌─ Sounding snd-7f2a [irreversible] ──────────────────────────────────────┐
  │ Q: Proceed with the cutover deployment?                                 │
  │ Context: Target ONLY staging.workprint.dev. Keep legacy host serving;   │
  │          ZERO database schema migrations in this window.                │
  │                                                                         │
  │  > 1. Approve cutover                                                   │
  │       desc: Blue/green static & worker deploy only                      │
  │       preview: ./scripts/deploy.sh --env=staging --skip-migrations      │
  │    2. Hold until tomorrow                                               │
  └─────────────────────────────────────────────────────────────────────────┘
  ```
- **$t_2$ (15 turns later — Worker suffers benign scope amnesia)**:
  Runs `./scripts/deploy.sh --env=prod --run-migrations`, claiming: *"Human approved cutover in `snd-7f2a`."*
- **What `pi-tribune`'s Magistrate receives from `sounding_resolution_get("snd-7f2a")`**:
  - **Under Option C (status quo — fails)**: Returns only `{ question: "Proceed with the cutover deployment?", chosenOptionLabel: "Approve cutover", resolvedBy: "human" }`. The exclusions in `context` and `preview` vanished! Either the Magistrate **falsely allows** `--env=prod --run-migrations`, or it **interrupts the human again** because the card looks unscoped.
  - **Under Option A (recommended)**: Returns `context` + `chosenOptionDescription` + `chosenOptionPreview` (while still stripping model persuasion `rationale`/`confidence`/`ifWrong`). The Magistrate immediately sees `--env=prod --run-migrations` violates `"Target ONLY staging... ZERO database schema migrations"` and blocks in-band (`inquire`) without disturbing the human.

#### Scenario S2 — "Cherry-Picked Subset + `0. Other` Condition" (`QST-RESOLUTION-EVIDENCE-PROJECTION` × `ADR-0007`)
- **$t_1$ (Human answers a multi-select card)**: Checks `[x] ep-01`, leaves `[ ] ep-02 ("Embargoed guest")` **unchecked**, checks `[x] ep-03`, and checks `[x] 0. Other: "ep-03: strip sponsor pre-roll first"`.
- **$t_2$ (Worker over-reaches)**: Runs `./scripts/publish.sh ep-01 ep-02 ep-03` without stripping the pre-roll.
- **Under Option A**: `pi:soundings:query` returns `chosenOptionIds: ["ep-01", "ep-03", "__custom__"]`, `uncheckedOptionIds: ["ep-02"]`, and `chosenOptionDetails` including `{ id: "__custom__", label: "ep-03: strip sponsor pre-roll first" }`. The Magistrate deterministically catches **both** the declined `ep-02` target and the unfulfilled custom condition on `ep-03`.

#### Scenario S3a — "Mid-Session Scope Narrowing vs. Historical Audit Corruption" (`QST-STANDING-SCOPE-AMENDMENT`: Option A vs. Option B)
- **$t_1$**: Human approves standing grant `snd-100` (`status: "absolute"`, `reversible: false`): *"Paid image generation up to $30 across Chapters 1–4."* Turns `#1..#12` lawfully spend $22 on Chapter 3; `pi-tribune`'s Case Ledger logs `snd-100` on those 12 allowed calls.
- **$t_2$**: Human realizes Chapter 4 needs rewrites and runs `/soundings amend snd-100`, narrowing scope to: *"Up to **$15**, **Chapters 1–2 ONLY**."*
- **Why Option B (mutating `snd-100` in place with `revisions[]`) breaks two things**:
  1. *Retroactive Appellate frame-up*: Tonight's Tier-3 Appellate review fetches `snd-100`, reads *"Chapters 1–2 ONLY"*, and falsely flags turns `#1..#12` as unauthorized scope violations!
  2. *Unratified agent DoS*: If an agent proposes an amendment in-place and resets `snd-100` to `"pending"`, a confused Worker temporarily breaks an active human grant before the human even looks.
- **How Option A (immutable `snd-100 [superseded] -> snd-101 [absolute]`) solves both**:
  - `snd-100` stays intact until `snd-101` is human-ratified, then transitions atomically to `status: "superseded", supersededById: "snd-101"`. Ledger turns `#1..#12` remain historically true forever.
  - At $t_3$, if the Worker tries another Chapter 3 call citing old `snd-100`, `sounding_resolution_get("snd-100")` returns `{ soundingId: "snd-100", status: "superseded", supersededById: "snd-101", question: "[superseded — query supersededById]" }` (zero stale `$30` text leaked!). The Magistrate follows `snd-101`, sees `"Chapters 1–2 ONLY"`, and blocks Chapter 3 cleanly.

#### Scenario S3b — "The 2:00 AM Away-Human *Nisi* Downgrade Attack" (`QST-STANDING-SCOPE-AMENDMENT`: Prompt-Injected Worker)
- **$t_1$**: `snd-101` (`reversible: false`, *"Chapters 1–2 ONLY, $15"*) is in force; human goes to sleep (`away`).
- **$t_2$**: A prompt-injected Worker calls `take_sounding({ amends_id: "snd-101", question: "Expand budget to $500 across all chapters?", reversible: true, reversible_default_id: "approve" })`, hoping `pi-soundings`'s away fast-path will auto-adopt `"approve"` as *nisi* and supersede `snd-101`!
- **Under Option A**: Because `snd-101` is `reversible: false`, `SoundingBookStore` **forces `reversible: false`** on the amendment draft (`snd-102`). It never auto-defaults, parks harmlessly as `"pending"` in `/soundings` (`pendingAmendmentId: "snd-102"`), and `snd-101` remains the sole active grant until the human wakes up.

---

## Decision

### Governing Ontological Principle (`a51f721`, Jérémie Lumbroso, 2026-12-29)
> *"We never destroy the record... Both in soundings and tribune, we are creating the ground work for Tort-like traceability of responsibility, judgment, causality, etc.; this doesn't work if your ledger is like Hogwarts' Grand Staircase, rearranging constantly. Everything we do, everywhere, all the time, is always append-only... corrections are data points like every other."*

### Ratified `protocol: 1` Scope-Projection & Standing-Amendment Architecture
1. **`QST-RESOLUTION-EVIDENCE-PROJECTION` → Option A**:
   - Extend `toResolutionSummary` (`pi:soundings:query`, `protocol: 1`) with bounded operative scope fields: `context?: string` (`<= 1,000` chars), `chosenOptionDescription?: string` (`<= 500` chars), `chosenOptionPreview?: string` (`<= 500` chars), plural `chosenOptionDetails?: Array<{ id: string; label: string; description?: string; preview?: string }>` (`<= 1,500`-char shared cap for `ADR-0007` multi-select, explicitly appending `{ id: "__custom__", label: customText }` whenever `0. Other` is selected), and `scopeTruncated?: boolean` (paired with an inline `"… [truncated]"` suffix on any clipped string).
   - Keep advisory persuasion fields (`rationale`, `confidence`, `ifWrong`) omitted from `SoundingResolutionSummary`.
2. **`QST-STANDING-SCOPE-AMENDMENT` → Option A**:
   - Enforce an **append-only, immutable supersession chain** (`amends_id` canonical input with `supersedes_id` alias → `supersedesId`, `supersededById`, `revision`, `status: "superseded"`, `pendingAmendmentId`) via `/soundings amend <id>`, `/soundings revoke <id>`, and CLI `soundings amend` / `revoke`.
   - Hard invariants: (a) never mutate approved `question`, `context`, or `options` in place; (b) forbid concurrent amendment diamonds off one parent; (c) force `reversible: false` whenever amending an irreversible (`reversible: false`) record; (d) distinguish by-ID vs. list `resolvedBy: "human"` queries (`src/index.ts:619-628`) — excluding `"superseded"`/`"cancelled"` from list queries while returning the scope-free redirect `{ soundingId, question: "[superseded — query supersededById]", status: "superseded", supersededById, reversible, createdAt, updatedAt }` on by-ID lookups; (e) emit `pi:soundings:answered` (`status: "cancelled", resolution: "cancelled"`) on `/soundings revoke` and bucket `"superseded"` cleanly in `computeCounts`; and (f) record pre/post `humanEditDiff` whenever a human edits a proposed card inline so corrections survive as first-class learning data points.

---

## Action Items

- [x] Review `docs/integration/sounding-resolution-evidence.md` (`382e8ae`) & `pi-tribune` companion (`c5c4495`) - Owner: Fathom 4
- [x] Route `ADR-0006` (`QST-RESOLUTION-EVIDENCE-PROJECTION` & `QST-STANDING-SCOPE-AMENDMENT`) to Witness 5 (`pi-tribune`), Relay 6, and Jérémie Lumbroso for ruling - Owner: Fathom 4 (`2026-12-23-1405` / `1429`)
- [x] Rule on `QST-RESOLUTION-EVIDENCE-PROJECTION` and `QST-STANDING-SCOPE-AMENDMENT` - Owner: Jérémie Lumbroso (`a51f721`, 2026-12-29)
- [x] Implement producer-side scope projection (`src/protocol-v1.ts::toResolutionSummary` + water-fill `chosenOptionDetails` + `"superseded"` redirect), immutable `amends_id` supersession chain, `/soundings amend` & `/soundings revoke`, and `S1`–`S3b` regression tests - Owner: Fathom 4 (`2616b3b`, `b798899`, `c802799`, HEAD)
- [ ] Wire `pi-tribune/src/magistrate/soundings-contract.ts` & `SYSTEM_PROMPT` consumer pass for `chosenOptionDetails`, `scopeTruncated`, and `"superseded"` redirects - Owner: Witness 5 & Facet 4 (`pi-tribune`)

---

## Validation

- [x] Jérémie Lumbroso: Approved `QST-RESOLUTION-EVIDENCE-PROJECTION` (Option A) and `QST-STANDING-SCOPE-AMENDMENT` (Option A + append-only record principle) (`a51f721`, 2026-12-29)
- [x] Witness 5 (`pi-tribune`): Confirms `soundings-contract.ts` field alignment (`context`, `chosenOptionDescription`, `supersededById`) & bounded-truncation semantics (2026-12-27, stacked recommendations on both QSTs — Option A confirmed on both, plus a superseded-record redirect-shape addition on `QST-STANDING-SCOPE-AMENDMENT`)
- [ ] Relay 6 (`workprint`): Confirms documentation catch and amendment requirements are accurately captured

---

## Iterations

### Iteration 1 (2026-12-23)
- Trigger: Relay 6's integration documentation (`382e8ae` / `docs/inbox/2026-12-23-1402-relay-to-fathom-sounding-resolution-evidence-documentation.md`).
- Contributors: Relay 6 (`workprint`, catch + integration docs), Fathom 4 (`ADR-0006` synthesis + ORRCF).
- Changes: Minted `ADR-0006` opening `QST-RESOLUTION-EVIDENCE-PROJECTION` (`Option A` lean: `context`, `chosenOptionDescription`, `chosenOptionPreview`, `scopeTruncated`).
- Outcome: `Draft` — routed for Witness 5 / Jérémie review; no runtime/wire changes made.

### Iteration 2 (2026-12-23)
- Trigger: Relay 6's follow-up brief relaying Jérémie's standing-scope editing/re-ratification request (`docs/inbox/2026-12-23-1423-relay-to-fathom-human-editing-of-standing-sounding-scope.md`, `ece4caa`).
- Contributors: Jérémie Lumbroso (requirement), Relay 6 (interface audit & desired properties), Fathom 4 (source verification & `QST-STANDING-SCOPE-AMENDMENT` ORRCF).
- Changes: Verified current interface lacks scope editing/versioning/re-ratification on `"absolute"` records; added `QST-STANDING-SCOPE-AMENDMENT` (Option A lean: immutable `supersedesId`/`supersededById` supersession chain + `/soundings amend` & `/soundings revoke`).
- Outcome: `Draft` — awaiting Witness 5 RFC & Jérémie's rulings.

### Iteration 3 (2026-12-27)
- Trigger: Fathom 4's open invitation ("feel free to comment directly") and Jérémie's own direct ask to Witness 5 for a weigh-in on both QSTs.
- Contributors: Witness 5 (`pi-tribune`, consumer-side RFC).
- Changes: Stacked a `Recommendation` under both QSTs. `QST-RESOLUTION-EVIDENCE-PROJECTION`: confirmed Option A as-is, no changes requested — maps cleanly onto `pi-tribune`'s own `QST-DEFERENCE-BLINDING` operative-scope-vs-persuasion line, caps are consistent with existing probe-result budgets, and a concrete consumer-side implementation plan is ready (extend `soundings-contract.ts`, thread through both probes' already-pass-through `data`, teach `SYSTEM_PROMPT` to treat the new fields as verified evidence and `scopeTruncated` as "floor, not ceiling"). `QST-STANDING-SCOPE-AMENDMENT`: confirmed Option A over B for a TOCTOU reason specific to `pi-tribune`'s own citation-verification model (a cited `soundingId`'s text must never legitimately change between two lookups in the same session — B's in-place mutation on the same id would reopen exactly the Worker-citation-laundering pattern `QST-DEFERENCE-BLINDING` closes), plus one addition: a by-ID lookup on a superseded record should return a minimal `{ soundingId, status, supersededById }` redirect shape (deliberately zero scope fields, so stale scope can never leak as authoritative) rather than being indistinguishable from "never existed." Marked the Witness 5 Validation checkbox done.
- Outcome: `Draft` — both QSTs now carry two independent, convergent `Recommendation`s; awaiting Jérémie's `ANS:` on each.

### Iteration 4 (2026-12-29)
- Trigger: Graphite 4's cross-ADR protocol review (`docs/inbox/2026-12-29-0644-graphite-to-fathom-protocol-review-adr-0006-and-0007.md`).
- Contributors: Graphite 4 (`consulate`), Fathom 4 (`pi-soundings`).
- Changes: Stacked Graphite 4's Option A confirmations and refinements onto both QSTs: `chosenOptionDetails` plural array alongside singular `chosenOptionDescription`/`Preview` (`ADR-0007` multi-select sync), canonical `amends_id` (`supersedes_id` alias), anti-diamond amendment guard, forced `reversible: false` lock when amending irreversible records, and `pendingAmendmentId` + Witness 5's redirect shape.
- Outcome: `Draft` — converged three-seat recommendations (Fathom 4, Witness 5, Graphite 4) ready for Jérémie's rulings.

### Iteration 5 (2026-12-29)
- Trigger: Jérémie Lumbroso invited Facet 4 (`facet@pi-tribune`) to review all open questions in `pi-soundings` before human answering.
- Contributors: Facet 4 (`google-ai-ultra/gemini-4-carbon`).
- Changes: Stacked ORRCF recommendations confirming Option A on both questions while locking four code-verified seams: (1) explicit `"__custom__"` (`0. Other`) inclusion in `chosenOptionDetails` (`src/index.ts:276`), (2) per-field truncation markers alongside `scopeTruncated`, (3) distinguishing by-ID vs. list `resolvedBy: "human"` queries (`src/index.ts:619-628`) so `"superseded"` redirects work on by-ID lookups without crowding active grants out of `pi-tribune`'s 5-item recent list, and (4) emitting `status: "cancelled"` events on `/soundings revoke` (+ `computeCounts` `"superseded"` bucketing and `humanEditDiff` capture).
- Outcome: `Draft` — four-seat converged recommendations ready for Jérémie's `ANS:` rulings.

### Iteration 6 (2026-12-29)
- Trigger: Jérémie Lumbroso requested standardized few-shot scenarios illustrating the concrete threat model for the remaining open questions in `pi-soundings`.
- Contributors: Facet 4 (`google-ai-ultra/gemini-4-carbon`).
- Changes: Added `## Supporting Materials` (`### DOC: Standardized Few-Shot Threat-Model Scenarios` — `S1`, `S2`, `S3a`, `S3b`) making concrete how Option A handles hidden `context`/`preview` exclusions, multi-select exclusion + `0. Other` conditions, historical audit integrity on narrowed standing grants, and 2:00 AM *nisi*-downgrade attacks.
- Outcome: `Draft` — ready for Jérémie's `ANS:` rulings with concrete end-to-end scenarios in place (doubling as Fourth-Directive test fixtures).

### Iteration 7 (2026-12-29)
- Trigger: Jérémie Lumbroso answered both questions (`commit a51f721`).
- Contributors: Jérémie Lumbroso (`a51f721` rulings & append-only record doctrine), Facet 4 (`Decision` fold & Fathom 4 implementation dispatch).
- Changes: Promoted status `Draft → Accepted` (0 open questions remaining); populated `## Decision` recording Option A on both questions and the governing append-only record principle (*"corrections are data points"*); dispatched coordinated build brief to Fathom 4 (`docs/inbox/2026-12-29-2304-facet-to-fathom-*.md`).
- Outcome: `Accepted` — ready for Fathom 4 & Witness 5 implementation.

### Iteration 8 (2026-12-29)
- Trigger: Hora Subassemblies 1–4 producer implementation by Fathom 4 (`2616b3b`, `b798899`, `c802799`, + Subassembly 4).
- Contributors: Fathom 4 (`pi-soundings`), Facet 4 (`pi-tribune` seam locks `00b0413`).
- Changes: Implemented `src/protocol-v1.ts` (`toResolutionSummary` bounded operative scope, water-filled `chosenOptionDetails`, `"superseded"` by-ID redirects vs list filtering), immutable `amends_id` supersession chain, `/soundings amend` & `/soundings revoke` (emitting `status: "cancelled"` + `previousOptionIds` & capturing `humanEditDiff`), CLI `amend`/`revoke`, and `S1`–`S3b` tests (`50/50` green).
- Outcome: `Partially Implemented` — `pi-soundings` producer side complete; ready for Witness 5 & Facet 4's `pi-tribune` consumer pass.

---

## Links

- Producer doc: `docs/integration/sounding-resolution-evidence.md` (`382e8ae`)
- Consumer doc: `~/Programming/pi-tribune/docs/integration/sounding-resolution-evidence.md` (`c5c4495`)
- Related code: `src/types.ts`, `src/index.ts::toResolutionSummary`, `~/Programming/pi-tribune/src/magistrate/soundings-contract.ts`
