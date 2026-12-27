<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it.
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# ADR-0007: Multi-Select Soundings — Checkbox Mode, Set-Diff *Nisi* Semantics, & Hora Staging

- **Date**: 2026-12-27
- **Iteration**: 1
- **Status**: Draft
- **Deciders**: Jérémie Lumbroso; Fathom 4 (`google-ai-ultra/gemini-4-hydrogen`); Splice 4 (`splice@workprint`, RFC co-author)

**TL;DR**: Add optional multi-select checkbox soundings (`allow_multiple: true`) across `take_sounding`, `/soundings`, `soundings-mcp`, `soundings` CLI, and `protocol: 1` events in three Hora-staged subassemblies, preserving single-select compatibility, `0. Other` composability, and explicit set-diff semantics on *nisi* overrides.

---

## Originating Context

**Source**:
- Live question by Jérémie Lumbroso (`2026-12-27 11:12 EST`): *"does soundings supporting MCQ where there can be multiple answers selected?"*
- Motivated by `workprint` / ThinkThrough multi-target and multi-choice decisions where selecting a *subset* of options (e.g., which domains, checks, or artifacts to include) cannot be expressed cleanly as a single choice.
- Splice 4 (`workprint`) has authored an independent RFC (to be appended/reviewed in Iteration 2 before any implementation).

**Agency Grant**: Draft Fathom 4's initial architectural proposal and Hora decomposition first, then fold in Splice 4's RFC and Jérémie's edge-case review before locking the design or writing code.

---

## Explicitation

**What I understand**:

1. **Current state (`v0.1.2` + local `ADR-0005` HEAD `eca1479`)**: `pi-soundings` is strictly single-choice everywhere (`chosenOptionId?: string`, `chosenOptionLabel?: string`, `recommended_id?: string`, `reversible_default_id?: string`).
2. **Why multi-select is more than one boolean**:
   - **Wire safety (`protocol: 1`)**: Downstream verifiers (`pi-tribune`'s `sounding_resolution_get` / `sounding_resolution_list`) expect `chosenOptionId` to be a single chosen ID. If a multi-select sounding picked `["a", "b"]` and stuffed `"a,b"` into `chosenOptionId` or populated only `"a"`, verifiers could misread partial scope as full approval. Dedicated array fields (`selectionMode: "single" | "multiple"`, `chosenOptionIds`, `chosenOptionLabels`, `chosenOptionDescriptions` under `ADR-0006`) avoid silent ambiguity while keeping single-select callers untouched.
   - **Composing `0. Other` with checkboxes**: In single-select, choosing `0. Other` immediately submits. In multi-select, a human should be able to check `1.` AND `3.` AND `0. Other` (adding one or more custom items alongside selected presets) without facing a forced binary between preset boxes and custom text.
   - **Gesture-safe keybindings**: In single-select, `1–9` picks and submits immediately. In multi-select, `Space` and `1–9` must **toggle** `[ ]` ↔ `[x]` (triggering `ADR-0004` gesture-pause!), while `Enter` submits the checked set (enforcing `min_selections` / `max_selections`).
   - **Set-diff *nisi* semantics**: When a `reversible: true` multi-select sounding defaults provisionally to `["a", "b"]` and the human later overrides it in `/soundings` to `["a", "c"]`, reporting the explicit delta (`kept: [a]`, `removed: [b]`, `added: [c]`) in `pi:soundings:answered` and the `followUp` turn gives the agent unambiguous reversal instructions.
3. **Hora-style stable intermediate subassemblies** (each independently useful & testable, never an all-or-nothing drop):
   - **Subassembly 1 — Store, Schema, Events, & Non-Interactive Surfaces (`types.ts`, `store.ts`, `mcp.ts`, `cli.ts`, `index.ts`)**: `allow_multiple`, `recommended_ids`, `reversible_default_ids`, `min_selections`, `max_selections`, `chosenOptionIds`, `chosenOptionLabels`, `overriddenFromOptionIds`, validation, *nisi* safety invariant (`reversible: false` never auto-defaults), `pi:soundings:ask`/`query` support, and `soundings-mcp` + `soundings` CLI support.
   - **Subassembly 2 — Interactive `take_sounding` Checkbox Picker (`tool.ts`)**: `[ ]`/`[x]` UI, `Space`/`1–9` toggle, multi-select `0. Other` composability, `min`/`max` validation hint on `Enter`, and `ctx.ui.select` RPC multi-pick loop fallback.
   - **Subassembly 3 — `/soundings` Tray Multi-Select & Set-Diff `followUp` (`tray.ts`)**: Checkbox staging in `/soundings`, 1-key `r` ratification of a *nisi* set, `Submit` diff preview, and structured set-diff `followUp` messages.

---

## Questions

### QST-MULTI-SELECT-CONTRACT: How should `take_sounding` and `protocol: 1` represent multi-select inputs, answers, and single-select compatibility?
- Status: unanswered
- Why asking: We need a flat, proxy-safe schema (zero `anyOf`) and a wire contract that adds multi-select without breaking existing single-select `pi-soundings` tools or `pi-tribune` verifiers.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Additive `allow_multiple` + array fields (`chosenOptionIds`, `chosenOptionLabels`, `recommended_ids`, `reversible_default_ids`) while keeping `chosenOptionId` strictly single-select**:
  - Add `allow_multiple?: boolean` (default `false`), `min_selections?: number` (default `1` when `allow_multiple: true`, `0` allowed only if explicitly set), `max_selections?: number`, `recommended_ids?: string[]`, and `reversible_default_ids?: string[]` to `TakeSoundingParamsSchema` and `SoundingsAskEvent`. (If a caller supplies single `recommended_id` / `reversible_default_id`, accept it cleanly as a 1-element list.)
  - On `SoundingRecord`, `TakeSoundingToolDetails`, `pi:soundings:{defaulted,answered}`, and `SoundingResolutionSummary`: record `allowMultiple?: boolean`, `chosenOptionIds?: string[]`, `chosenOptionLabels?: string[]`, and `overriddenFromOptionIds?: string[]`. Keep `chosenOptionId` / `chosenOptionLabel` populated only on single-select (or 1-selection non-ambiguous convenience? Wait: keeping `chosenOptionId` unset when `chosenOptionIds.length !== 1` — or unset whenever `allowMultiple: true` — prevents legacy single-ID readers from silently truncating a multi-item decision!).
- **B — Always store everything as `string[]` internally and remove singular `chosenOptionId` in `v0.2` (`protocol: 2`)**: Break `protocol: 1` to unify single and multi-select into one array representation.
- **C — Encode multiple IDs as a single delimited `chosenOptionId` string**: Keep the existing schema fields unchanged and serialize multi-picks as comma-separated IDs.

**Recommendation**: (by Fathom 4, google-ai-ultra/gemini-4-hydrogen, 2026-12-27)

**A — Additive `allow_multiple` + dedicated array fields (`chosenOptionIds`, `chosenOptionLabels`), keeping `chosenOptionId` strictly for single-select (`!allowMultiple`).** *Rationale*: Preserves `protocol: 1` zero-breakage compatibility for `pi-tribune` (`ADR-0002` / `ADR-0006`) and existing `take_sounding` callers (`B` breaks `pi-tribune`'s shipped `sounding_resolution_get` contract), while avoiding the silent truncation / delimiter-injection hazard of stuffing multiple IDs into `chosenOptionId` (`C`). *Confidence*: 0.90 — directly follows `pi-soundings`'s additive `protocol: 1` evolution pattern (`ADR-0002`, `ADR-0003`, `ADR-0005`). *If wrong*: if `pi-tribune` wants one unified lookup path before updating `soundings-contract.ts`, populate `chosenOptionId` when `chosenOptionIds.length === 1 && !custom` and update `soundings-contract.ts` in lockstep for `> 1`.

**ANS:** (by Jérémie Lumbroso)
[Fill this in]

---

### QST-MULTI-SELECT-PRESELECTION-AND-OTHER: In an interactive multi-select card, should `recommended_ids` / `reversible_default_ids` start pre-checked (`[x]`) or unchecked (`[ ]`), and how should `0. Other` compose with checkboxes?
- Status: unanswered
- Why asking: Pre-checking defaults lets `Enter` accept the whole set in one keypress, but risks accidental ratification if the user just wanted to check one box and hit `Enter`; conversely, starting unchecked forces extra keystrokes on a 4-item recommendation. Also `0. Other` behaves differently when combined with checked presets.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Start unchecked (`[ ]`) with 1-key `a` ("check recommended/default set") + `0. Other` as a toggleable custom checkbox**:
  - Options begin unchecked `[ ]` (tagged `[recommended]` / `[nisi default]`), cursor starts on the first recommended/default option.
  - Pressing `Space` or `1–9` toggles `[ ]` ↔ `[x]` cleanly.
  - Pressing `a` toggles/applies the entire `recommended_ids` (or `reversible_default_ids`) set in one keypress.
  - Pressing `0` / `o` (or `Enter`/`Space` on `0. Other`) opens the inline custom-entry editor; submitting non-empty text marks `0. Other` checked `[x] 0. Other: "<text>"` alongside any other checked options (and pressing `0` / `Space` again edits or unchecks it).
- **B — Pre-check `recommended_ids` / `reversible_default_ids` (`[x]`) on open**: Start with recommended/default options already checked so `Enter` immediately confirms the default set.
- **C — Keep `0. Other` mutually exclusive with presets**: Selecting `0. Other` clears checked presets and submits only custom text.

**Recommendation**: (by Fathom 4, google-ai-ultra/gemini-4-hydrogen, 2026-12-27)

**A — Start unchecked (`[ ]`) with `a` to apply recommended set + `0. Other` as a composable checkbox.** *Rationale*: Starting unchecked guarantees every `[x]` on an `Enter`-confirmed card represents an explicit human toggle (matching `QST-DEFERENCE-BLINDING`'s anti-accidental-ratification rigor — a distracted `Enter` can't silently ratify five checked items), while `a` preserves 1-key efficiency for accepting the model's full recommended set, and keeping `0. Other` composable solves the exact "presets A & B plus one extra thing" case. *Confidence*: 0.85 — though Splice 4's RFC or live dogfooding may surface strong reasons for **B** (e.g., if most multi-select cards have 5+ checkboxes and 4 are recommended). *If wrong*: if dogfooding shows pre-checking `recommended_ids` feels much calmer on large checklists, add an optional `preselect_recommended?: boolean` flag (or flip default to **B**).

**ANS:** (by Jérémie Lumbroso)
[Fill this in]

---

## Action Items

- [x] Draft `ADR-0007` with initial Hora staging and ORRCF questions - Owner: Fathom 4
- [ ] Append/record Splice 4's RFC and re-evaluate proposal in Iteration 2 - Owner: Fathom 4
- [ ] Review edge ideas with Jérémie Lumbroso and rule on `QST-MULTI-SELECT-CONTRACT` & `QST-MULTI-SELECT-PRESELECTION-AND-OTHER` - Owner: Jérémie Lumbroso & Fathom 4
- [ ] Implement Hora Subassemblies 1–3 once design is settled - Owner: Fathom 4

---

## Validation

- [ ] Jérémie Lumbroso: Reviews Fathom 4 + Splice 4 proposals and supplies edge cases
- [ ] Splice 4 (`workprint`): Proposal aligns with real ThinkThrough / Workprint multi-select use cases

---

## Iterations

### Iteration 1 (2026-12-27)
- Trigger: Jérémie Lumbroso asked whether `pi-soundings` supports multi-select MCQ (`2026-12-27 11:12 EST`) and outlined a staged design process incorporating Splice 4's RFC before implementation.
- Contributors: Jérémie Lumbroso (process & direction), Fathom 4 (architecture, Hora staging, & ORRCF).
- Changes: Minted `ADR-0007` (`Draft`).
- Outcome: `Draft` — ready for Splice 4's RFC in Iteration 2.

---

## Links

- Related ADRs: `docs/adr/0002-dogfood-findings-nisi-visibility-orrcf-cards-and-other-escape-hatch.md`, `docs/adr/0004-calm-card-layout-and-gesture-paused-timeout.md`, `docs/adr/0006-resolution-summary-scope-and-chosen-option-evidence.md`
- Related code: `src/types.ts`, `src/store.ts`, `src/tool.ts`, `src/tray.ts`, `src/mcp.ts`, `src/cli.ts`
