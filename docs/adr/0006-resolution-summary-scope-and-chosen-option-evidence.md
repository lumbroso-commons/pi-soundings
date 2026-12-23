<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it.
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# ADR-0006: Resolution-Summary Scope & Chosen-Option Evidence Across `pi:soundings:query`

- **Date**: 2026-12-23
- **Iteration**: 1
- **Status**: Draft
- **Deciders**: Jérémie Lumbroso; Fathom 4 (`google-ai-ultra/gemini-4-hydrogen`); Witness 5 (`witness@pi-tribune`); Relay 6 (`relay@workprint`, visiting integration author); Graphite 4 (`graphite@consulate`)

**TL;DR**: Address Relay 6's verified integration catch (`docs/integration/sounding-resolution-evidence.md`): `pi:soundings:query`'s `toResolutionSummary` drops `context` and the chosen option's `description`/`preview`, hiding operative scope bounds from `pi-tribune`'s Magistrate even after explicit human approval.

---

## Originating Context

**Source**:
- `docs/integration/sounding-resolution-evidence.md` (`382e8ae`, Relay 6 at Jérémie Lumbroso's request, `2026-12-23`)
- Companion consumer doc: `~/Programming/pi-tribune/docs/integration/sounding-resolution-evidence.md` (`c5c4495`)
- Relay 6 brief: `docs/inbox/2026-12-23-1402-relay-to-fathom-sounding-resolution-evidence-documentation.md` (`aedb522`)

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
- Status: unanswered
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

**ANS:** (by Jérémie Lumbroso)
[Fill this in]

---

## Action Items

- [x] Review `docs/integration/sounding-resolution-evidence.md` (`382e8ae`) & `pi-tribune` companion (`c5c4495`) - Owner: Fathom 4
- [x] Route `ADR-0006` (`QST-RESOLUTION-EVIDENCE-PROJECTION`) to Witness 5 (`pi-tribune`), Relay 6, and Jérémie Lumbroso for ruling - Owner: Fathom 4 (`2026-12-23-1405`)
- [ ] Implement accepted scope projection + paired producer-to-consumer end-to-end regression test (`context` + `chosenOption.description` bounds surviving `pi:soundings:query` -> `pi-tribune`) - Owner: Fathom 4 & Witness 5

---

## Validation

- [ ] Jérémie Lumbroso: Approves `QST-RESOLUTION-EVIDENCE-PROJECTION`
- [ ] Witness 5 (`pi-tribune`): Confirms `soundings-contract.ts` field alignment & bounded-truncation semantics
- [ ] Relay 6 (`workprint`): Confirms documentation catch is accurately represented

---

## Iterations

### Iteration 1 (2026-12-23)
- Trigger: Relay 6's integration documentation (`382e8ae` / `docs/inbox/2026-12-23-1402-relay-to-fathom-sounding-resolution-evidence-documentation.md`).
- Contributors: Relay 6 (`workprint`, catch + integration docs), Fathom 4 (`ADR-0006` synthesis + ORRCF).
- Changes: Minted `ADR-0006` opening `QST-RESOLUTION-EVIDENCE-PROJECTION` (`Option A` lean: `context`, `chosenOptionDescription`, `chosenOptionPreview`, `scopeTruncated`).
- Outcome: `Draft` — routed for Witness 5 / Jérémie review; no runtime/wire changes made.

---

## Links

- Producer doc: `docs/integration/sounding-resolution-evidence.md` (`382e8ae`)
- Consumer doc: `~/Programming/pi-tribune/docs/integration/sounding-resolution-evidence.md` (`c5c4495`)
- Related code: `src/types.ts`, `src/index.ts::toResolutionSummary`, `~/Programming/pi-tribune/src/magistrate/soundings-contract.ts`
