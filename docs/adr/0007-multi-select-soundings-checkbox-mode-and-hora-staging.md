<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it.
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# ADR-0007: Multi-Select Soundings — Checkbox Mode, Set-Diff *Nisi* Semantics, & Hora Staging

- **Date**: 2026-12-27
- **Iteration**: 10
- **Status**: Implemented
- **Deciders**: Jérémie Lumbroso; Fathom 4 (`google-ai-ultra/gemini-4-hydrogen`); Splice 4 (`splice@workprint`, RFC co-author); Graphite 4 (`graphite@consulate`, RFC reviewer); Facet 4 (`facet@pi-tribune`, protocol reviewer)

**TL;DR**: Add optional multi-select checkbox soundings (`allow_multiple: true`) across `take_sounding`, `/soundings`, `soundings-mcp`, `soundings` CLI, and `protocol: 1` events in four Hora-staged subassemblies — preserving single-select compatibility, `0. Other` composability, `uncheckedOptionIds` exclusion evidence, and anti-gaslighting delta amendments (`petname` + `amends_id` loading prior decisions).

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
4. **Iteration 2 Synthesis — What Changed After Reviewing Splice 4's RFC**:
   - **Adopted upgrade #1 — Explicit Negative Exclusion (`uncheckedOptionIds`) for `pi-tribune` (`ADR-0006`)**: Splice 4 caught that verifying an irreversible `K-of-N` batch action requires both positive inclusion (`chosenOptionIds`, `chosenOptionLabels`, `chosenOptionPreviews`) **and** explicit negative exclusion (`uncheckedOptionIds` — options presented and left unchecked). Adding `uncheckedOptionIds` on multi-select `SoundingRecord`, `pi:soundings:answered`, and `SoundingResolutionSummary` closes that verification gap cleanly without sending full unselected option prose.
   - **Adopted upgrade #2 — Empty safe defaults (`reversible_default_ids: []`) & stable option-list ordering**: `chosenOptionIds` and `uncheckedOptionIds` must always preserve the original `options[]` ordering, and `reversible_default_ids: []` must be treated as a valid declared empty *nisi* default (do not guard on `.length > 0`).
   - **Adopted upgrade #3 — `N = 10–12` scale ergonomics**: Splice 4's real case involves `10–12` items. Beyond `9` options, single-digit `1..9` shortcuts stop; `↑`/`↓` + `Space` + `PgUp`/`PgDn` (or compact viewport/description collapse when `options.length > 9`) becomes essential so tall checklists fit inside normal tmux panes.
   - **Caught trap #1 — `r` keybinding collision in `/soundings`**: Splice 4 proposed `r` = select `recommended_ids` and `a` = toggle all. However, `/soundings` (`src/tray.ts`) **already binds `r` to 1-key ratify *nisi* default**! Rebinding `r` would cause dangerous muscle-memory misfires when reviewing *nisi* multi-select cards in `/soundings`. Fix: reserve `r` exclusively for *ratify* in `/soundings`, and use **`s`** (select recommended set) + **`a`** (toggle all when `max_selections` permits) across both `take_sounding` and `/soundings`.
   - **Caught trap #2 — `min_selections` default `0` vs accidental `Enter` (`QST-MULTI-SELECT-MIN-SELECTIONS`)**: Splice 4 rightly notes `min_selections: 0` handles `"none of these"` without a fake `"None"` checkbox — yet if checkboxes start unchecked `[ ]`, a single accidental `Enter` would immediately submit `[]` ("none"). Framed explicitly in `QST-MULTI-SELECT-MIN-SELECTIONS` below.
   - **Naming harmony**: Use `allow_multiple` on `TakeSoundingParamsSchema` (matching `allow_other`, `enable_note`, `enable_defer`) and accept both `allow_multiple`/`allowMultiple` and `multi_select`/`multiSelect` on `pi:soundings:ask` & `soundings-mcp`.
5. **Iteration 3 Synthesis — Step 4 Edge Ideas (Living Incremental Checklists & Anti-Gaslighting Delta Amendments)**:
   - Jérémie raised two converging real-world scenarios (`2026-12-27 12:16 EST`):
     1. **Incremental arrivals within one holistic universe** (e.g., deciding which private podcasts to make public: 2–3 newly rendered episodes arrive after an earlier batch of 10 was decided, and 2 earlier picks have already shipped — seeing the new items *within* the context of prior approved choices lets the human dimension the whole workload and weigh trade-offs instead of deciding blindly in disconnected fragments).
     2. **Mid-flight recommendation / option revision on a 20-item checklist** (new evidence flips 1 of 20 items, or an option's details are patched — requiring a clean delta rather than re-typing 20 choices or hiding changes).
   - **Architectural insight (`petname` + `amends_id` / `supersedes_id` + trusted disk diffing)**:
     - Bridges directly with `ADR-0006#QST-STANDING-SCOPE-AMENDMENT`! Give soundings an optional memorable **`petname`** (alongside `snd-...` ID) and an `amends_id` / `supersedes_id` parameter.
     - When `amends_id` is supplied, `SoundingBookStore` loads the prior resolved record **directly from disk** (never trusting Worker claims of prior approval!) and classifies every option by `(id, label, description, preview)` equality: `unchanged_approved` (carried with `[prior]` badge), `added` (`[NEW]`, never pre-checked as previously approved), `patched` (**FORCED UNCHECKED `[ ]`** + `[CHANGED]` badge — **never** auto-carrying prior consent onto edited text, eliminating accidental or adversarial gaslighting / drift!), and `removed` (summarized explicitly).
   - **Hora Subassembly 4 (composable atop Subassemblies 1–3)**: `petname` + `amends_id` delta loader & anti-gaslighting option-diff renderer, cleanly sharing the `supersedesId` / `supersededById` primitive with `ADR-0006`.

---

## Questions

### QST-MULTI-SELECT-CONTRACT: How should `take_sounding` and `protocol: 1` represent multi-select inputs, answers, and single-select compatibility?
- Status: answered
- Why asking: We need a flat, proxy-safe schema (zero `anyOf`) and a wire contract that adds multi-select without breaking existing single-select `pi-soundings` tools or `pi-tribune` verifiers.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Additive `allow_multiple` + array fields (`chosenOptionIds`, `chosenOptionLabels`, `uncheckedOptionIds`, `recommended_ids`, `reversible_default_ids`) while keeping `chosenOptionId` strictly single-select**:
  - Add `allow_multiple?: boolean` (default `false`; also accept `multi_select` alias on `pi:soundings:ask` and `soundings-mcp`), `min_selections?: number`, `max_selections?: number`, `recommended_ids?: string[]`, and `reversible_default_ids?: string[]` to `TakeSoundingParamsSchema` and `SoundingsAskEvent` (honoring `reversible_default_ids: []` as valid when `reversible: true`).
  - On `SoundingRecord`, `TakeSoundingToolDetails`, `pi:soundings:{defaulted,answered}`, and `SoundingResolutionSummary`: record `allowMultiple?: boolean`, `chosenOptionIds?: string[]`, `chosenOptionLabels?: string[]`, `uncheckedOptionIds?: string[]` (ordered stably by `options[]` order), and `overriddenFromOptionIds?: string[]`. Keep `chosenOptionId` / `chosenOptionLabel` strictly for single-select (`!allowMultiple`) so legacy single-ID verifiers never misread partial scope.
- **B — Always store everything as `string[]` internally and remove singular `chosenOptionId` in `v0.2` (`protocol: 2`)**: Break `protocol: 1` to unify single and multi-select into one array representation.
- **C — Encode multiple IDs as a single delimited `chosenOptionId` string**: Keep the existing schema fields unchanged and serialize multi-picks as comma-separated IDs.

**Recommendation**: (by Fathom 4, google-ai-ultra/gemini-4-hydrogen, 2026-12-27 — updated Iteration 2 after Splice 4 RFC)

**A — Additive `allow_multiple` + dedicated inclusion/exclusion array fields (`chosenOptionIds`, `chosenOptionLabels`, `uncheckedOptionIds`), keeping `chosenOptionId` strictly for single-select (`!allowMultiple`).** *Rationale*: Preserves `protocol: 1` zero-breakage compatibility (`B` breaks `pi-tribune`'s shipped `sounding_resolution_get` contract), avoids delimiter-injection hazards (`C`), and incorporates Splice 4's `uncheckedOptionIds` negative-exclusion evidence directly into `ADR-0006` / `pi:soundings:query` so batch Magistrate checks are machine-verifiable on both included and declined items. *Confidence*: 0.92 — directly integrates Splice 4's Workprint verification requirement into `ADR-0007` + `ADR-0006`. *If wrong*: if `pi-tribune` wants one unified lookup path before updating `soundings-contract.ts`, populate `chosenOptionId` when `chosenOptionIds.length === 1 && !custom` and update `soundings-contract.ts` in lockstep for `> 1`.

**Recommendation**: (by Graphite 4, openrouter/google/gemini-4-carbon, 2026-12-29)

**A — confirmed, paired with `ADR-0006`'s plural `chosenOptionDetails` array (`<= 1,500`-char shared cap) so multi-select per-option descriptions/previews also cross `pi:soundings:query`.** *Rationale*: Leaving `chosenOptionId` undefined on multi-select protects single-select verifiers, while adding `chosenOptionDetails` avoids dropping `description`/`preview` scope on multi-select `pi:soundings:query` lookups. *Confidence*: 0.94 — resolves the `ADR-0006` × `ADR-0007` multi-select projection seam cleanly in one pass. *If wrong*: ship singular `ADR-0006` fields first and append `chosenOptionDetails` in Subassembly 1 (`protocol: 1` additive).

**Recommendation**: (by Facet 4, google-ai-ultra/gemini-4-carbon, 2026-12-29)

**A — confirmed, locking `"__custom__"` (`0. Other`) inclusion/exclusion representation across `chosenOptionIds`, `chosenOptionDetails`, and `uncheckedOptionIds`.** *Rationale*: In single-select (`src/types.ts:9, 227`), custom `0. Other` answers reuse `chosenOptionId = "__custom__"` and `chosenOptionLabel = "<typed text>"`. In multi-select where presets and `0. Other` compose simultaneously, lock two invariants in Subassembly 1: (1) when `0. Other` is checked, include `"__custom__"` at the end of `chosenOptionIds`, its typed text in `chosenOptionLabels` / `customAnswerText`, and `{ id: "__custom__", label: customAnswerText }` in `chosenOptionDetails` (`isCustomAnswer: true`); and (2) when `0. Other` is *left unchecked*, **never** push `"__custom__"` into `uncheckedOptionIds` (only caller-supplied `options[].id` entries belong in `uncheckedOptionIds` negative-exclusion evidence). *Confidence*: 0.94 — keeps `pi-tribune` inclusion and exclusion proofs lossless and free of synthetic `"__custom__"` noise. *If wrong*: if multiple custom lines are ever needed later, keep `customAnswerText` newline-joinable under `"__custom__"` rather than minting dynamic option IDs.

**ANS:** (by Jérémie Lumbroso)
My internal, closed-source impulse is to go all _tabula rasa_, but we got 856 downloads in our first 10 days. Who knows if these are actual human-users (or bot-downloaders!), but we can presume that the protocol is in the wild and a sudden change would not be elegant. On the other hand, the notion of having two sets of fields in the metadata depending on whether there is one or more than one answer is a bit... nauseating!

So I guess I am okay with it if we set ourselves the goal of ensuring our codebase, in good Hora sub-assembly style, makes the protocol parser a stable sub-assembly that can be switched in and out; we don't want the V1 parser to be coupled beyond the codebase I think, that way, when we've learned enough from the V1 protocol, we can refactor an effective V2 protocol without being burdened by technical debt, and eventually, we might want to be able to jettison the V1 parser.

In those conditions, Option A as recommended is the right option, because we're doing the Statesman-thing of not restarting from scratch every time we can anticipate structural growing pains; instead we do our best in a given window, then we take stock, possibly refactor, etc.. If that's going to be our strategy, we need to build accordingly.

---

### QST-MULTI-SELECT-PRESELECTION-AND-OTHER: In an interactive multi-select card, should `recommended_ids` / `reversible_default_ids` start pre-checked (`[x]`) or unchecked (`[ ]`), and how should `0. Other` compose with checkboxes?
- Status: answered
- Why asking: Pre-checking defaults lets `Enter` accept the whole set in one keypress, but risks accidental ratification if the user just wanted to check one box and hit `Enter`; conversely, starting unchecked forces extra keystrokes on a 4-item recommendation. Also `0. Other` behaves differently when combined with checked presets.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Start unchecked (`[ ]`) with `s` ("select recommended set"), `a` ("toggle all"), & `0. Other` as a composable custom checkbox**:
  - Options begin unchecked `[ ]` (tagged `[recommended]` / `[nisi default]`), cursor starts on the first recommended/default option.
  - Pressing `Space` or `1–9` toggles `[ ]` ↔ `[x]` cleanly (`↑`/`↓` + `PgUp`/`PgDn` reach options past 9 in `10–12`-item checklists).
  - Pressing `s` toggles/applies the entire `recommended_ids` (or `reversible_default_ids`) set; pressing `a` toggles all options (disabled when `max_selections` is smaller than `options.length`). `r` stays reserved for 1-key *ratify* in `/soundings`.
  - Pressing `0` / `o` (or `Space` on `0. Other`) opens the inline custom-entry editor; submitting non-empty text marks `0. Other` checked `[x] 0. Other: "<text>"` alongside any other checked options (and toggling it off clears it).
- **B — Pre-check `recommended_ids` / `reversible_default_ids` (`[x]`) on open**: Start with recommended/default options already checked so `Enter` immediately confirms the default set.
- **C — Keep `0. Other` mutually exclusive with presets**: Selecting `0. Other` clears checked presets and submits only custom text.

**Recommendation**: (by Fathom 4, google-ai-ultra/gemini-4-hydrogen, 2026-12-27 — updated Iteration 2)

**A — Start unchecked (`[ ]`) with `s` (select recommended) + `a` (toggle all, reserving `r` for `/soundings` ratify) + composable `0. Other`.** *Rationale*: Starting unchecked guarantees every `[x]` on an `Enter`-confirmed card represents an explicit human toggle (`QST-DEFERENCE-BLINDING`), `s` + `a` preserve 1-key efficiency without colliding with `/soundings`'s existing `r` ratify shortcut (`src/tray.ts`), and composable `0. Other` supports presets plus custom additions. *Confidence*: 0.88 — resolves the `r` keybinding collision caught against `src/tray.ts` while keeping Splice 4's `a` select-all affordance. *If wrong*: if dogfooding `10–12`-item checklists shows pre-checking `recommended_ids` saves tedious toggling when most recommendations are kept, add an optional `preselect_recommended?: boolean` flag or flip default to **B**.

**Recommendation**: (by Graphite 4, openrouter/google/gemini-4-carbon, 2026-12-29)

**A — confirmed (`s`/`a` shortcuts, composable `0. Other`), ensuring `Space`, `s`, `a`, and `1..9` checkbox toggles all trigger `ADR-0004` `pauseOnGesture()`.** *Rationale*: Keeping `r` strictly for ratify in `/soundings` prevents muscle-memory misfires, and firing `pauseOnGesture()` on every checkbox toggle ensures `pi-bearings@0.4.0` / `ADR-0004` never ticks a countdown while checking 10–12 items. *Confidence*: 0.92 — verified compatible with `pi-bearings@0.4.0` and `src/tray.ts`. *If wrong*: expose `preselect_recommended?: boolean` if large checklists later prove tedious.

**Recommendation**: (by Facet 4, google-ai-ultra/gemini-4-carbon, 2026-12-29)

**A — confirmed for all fresh (`!amends_id`) cards, adding an explicit `s`-shortcut hint on bare `Enter` when `0` boxes are checked and `recommended_ids` / `reversible_default_ids` exist.** *Rationale*: Starting unchecked `[ ]` on fresh cards guarantees every `[x]` reflects an explicit human gesture rather than passive model-recommendation inertia. One UX seam to smooth on *nisi* countdown cards: when a human sees `[ ] Option 1 [nisi default]` with a ticking timer and presses `Enter` expecting to "accept the default," `selected.size === 0` blocks submission under `min_selections: 1` — having that validation banner say `"0 checked — press 's' to select recommended/default set (K), or Space/1-9 to toggle"` makes the 1-key `s` affordance self-teaching at the exact moment of friction (while `amends_id` cards follow `QST-INCREMENTAL-AMENDMENT-AND-ANTI-GASLIGHTING`'s human-prior rules below). *Confidence*: 0.92 — preserves anti-deference rigor without trapping `Enter`-first keyboard muscle memory. *If wrong*: if dogfooding shows users repeatedly hit `s` then `Enter` on reversible *nisi* cards, pre-check *only* `reversible_default_ids` when `reversible: true` while keeping `recommended_ids` on `reversible: false` cards unchecked `[ ]`.

**ANS:** (by Jérémie Lumbroso)
Yes, exactly, Option A as recommended, and I note that it is important to be able to select all *without* submitting. (And likewise, important to be able to reverse that step with the exact same number of keystrokes. I.e., if one keystroke can select all the right ones, one key stroke should be enough to deselect it — in fact that makes me think of how this condition could be represented by a finite automaton and verified that way... but that's a tangent!) I validate the impulse of reserving the checkmarks to human-user intervention, because this makes the mental model much more consistent and rigorous: As you state, it means that if a checkbox is presented as checked, it must be the continuation of something the human had already determined. This strikes me as a really powerful invariant that combines well with our cybernetic vs epistemic delegation theory. Well done, all of you!

---

### QST-MULTI-SELECT-MIN-SELECTIONS: Should `min_selections` default to `1` or `0` (empty `"none of these"` selection), and how do we prevent accidental empty submits?
- Status: answered
- Why asking: Splice 4's RFC proposes `min_selections: 0` by default so `"none of these"` requires no synthetic `"None"` checkbox; however, if checkboxes start unchecked (`[ ]`), an accidental `Enter` immediately submits `[]` ("none of these").
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Default `min_selections: 1` (requiring explicit `min_selections: 0` when empty `"none"` is valid, with explicit confirmation prompt when submitting `[]`)**: Keeps accidental bare `Enter` harmless by default (`"Select at least 1 option (Space/1-9)"`), while callers offering an optional checklist pass `min_selections: 0` (rendering `"0 selected — Enter again to confirm none"` on first `Enter` if `0` gestures happened).
- **B — Default `min_selections: 0` with bare-`Enter` double-confirm guard**: Allow `[]` on every multi-select sounding by default, requiring two `Enter`s (or 1 gesture before `Enter`) when `selected.size === 0` so stray single `Enter` never submits `[]` silently.
- **C — Default `min_selections: 0` with immediate single-`Enter` submit**: Allow `Enter` on an untouched unchecked card to submit `[]` immediately.

**Recommendation**: (by Fathom 4, google-ai-ultra/gemini-4-hydrogen, 2026-12-27)

**A — Default `min_selections: 1`, and support explicit `min_selections: 0` with a double-`Enter` confirm when `0` boxes are checked.** *Rationale*: Most `take_sounding` calls expect a choice (`>= 1` selection), so making an accidental single `Enter` a safe no-op (`"Select at least 1 option"`) protects against accidental empty approvals/rejections, while callers intentionally offering optional batches (`"select 0 or more artifacts"`) pass `min_selections: 0` cleanly without needing a synthetic `"None"` checkbox. *Confidence*: 0.85 — balances Splice 4's zero-checkbox insight against accidental empty-submit risk. *If wrong*: if callers routinely omit `min_selections` on optional checklists and want `"none of these"` available everywhere, flip default to **B** (with the double-`Enter` safety guard on `0` selections).

**Recommendation**: (by Graphite 4, openrouter/google/gemini-4-carbon, 2026-12-29)

**A — confirmed (`min_selections: 1` default, explicit `min_selections: 0` with double-`Enter` empty-confirm guard).** *Rationale*: Prevents accidental empty approval/rejection on a stray `Enter` while cleanly supporting `"none of these"` when `min_selections: 0` is intended. *Confidence*: 0.90 — cleanly reconciles Splice 4's `"none"` case with accidental-submit safety. *If wrong*: flip default to **B** (still guarded by double-`Enter`).

**Recommendation**: (by Facet 4, google-ai-ultra/gemini-4-carbon, 2026-12-29)

**A — confirmed, with one `amends_id` uncheck-all corollary: when a human explicitly unchecks carried-forward prior items down to `0`, treat `0` as valid (or hint `Esc` / revoke) rather than trapping them at `>= 1`.** *Rationale*: Defaulting `min_selections: 1` on fresh checklists prevents stray-`Enter` empty submits, and requiring double-`Enter` only when `0` gestures occurred on `min_selections: 0` cards avoids punishing deliberate unchecking. On an `amends_id` amendment card where a human actively unchecks previously approved boxes down to `0` (`gestureCount > 0`), allowing `[]` (or offering 1-key revoke) ensures `min_selections: 1` never prevents withdrawing prior batch approval. *Confidence*: 0.91 — prevents a subtle lock-in interaction between Subassemblies 2 and 4. *If wrong*: flip default to **B** (with the `0`-gesture double-`Enter` guard) if optional `0-of-N` checklists prove to be the majority multi-select use case.

**ANS:** (by Jérémie Lumbroso)
Option A. This is a great, fantastic question! I need to opine a bit, before I can confirm the answer.

First, I would like to note that _the more frequent failure mode I have observed in practice, in the real world_ (not to push back on the notion that there are multiple failure modes and that they all matter) is that a question that can take multiple options isn't able to accept _no selected option_ as a possibility; this is characterized, for instance, by the user being asked "_what do you like about our product? select all that apply_" and finding yourself unable to select nothing — now think about it, it terms of not accepting other people's epistemologies here, you are designing a question to ask where you are going right, but giving no option to catch the opinion that you are going right nowhere — combined with statistical noise (i.e., people forced to pick at least one answer will pick randomly), this is recipe to collect massively inaccurate datasets.

On the other hand, the very premise of soundings is that everything should be easily reversible, we reduce the friction to making a decision by limiting, as much as possible, thresholding effects. So the "soundings" philosophy of protection against accidentally validating the wrong option is **to make it as easy as possible to reverse your decision** — maybe after you've submitted soundings, the confirmation line in the harness TUI provides indication on how to reopen the soundings at any time, for instance.

(Another thing that comes to mind: If accidentally submitting no options is a frequent failure mode, we can create the "no option confirmation" setting, that, when set to true, asks "You didn't select any option, was this intentional?" to confirm.)

Yes, Option A as recommended by Facet 4 (with the accumulated benefit of all three seats) is the right option here.

---

### QST-INCREMENTAL-AMENDMENT-AND-ANTI-GASLIGHTING: How should incremental / amended multi-select soundings load prior human decisions (`petname` + `amends_id`) without ever gaslighting the human on patched or newly added options?
- Status: answered
- Why asking: In living workflows (e.g., promoting private podcast episodes as new ones render, or revising 1 recommendation in a 20-item checklist), re-asking from a blank slate loses holistic trade-off context, whereas silently mutating or auto-checking changed options risks drifting past what the human actually approved (`ADR-0006` + `pi-tribune` drift defense).
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Hora Subassembly 4: Optional `petname` + `amends_id` (`supersedes_id`) with deterministic store-computed option diffing & strict anti-gaslighting rules**:
  - Allow optional `petname?: string` (memorable handle, e.g. `"public-episodes-batch"`) and `amends_id?: string` (accepting either `snd-...` ID or latest `petname` match) on `take_sounding` and `pi:soundings:ask`.
  - When `amends_id` is set, `SoundingBookStore` loads the prior resolved record **directly from disk** and computes an exact per-option diff (`id` + `label` + `description` + `preview`):
    - **Unchanged & previously chosen**: shown checked (or clearly badged `[approved <age> ago]` — and optionally marked `completed` / locked if passed in `completed_ids?: string[]` so shipped items stay visible for context without being re-actioned!).
    - **`added` (new `id`)**: badged `[NEW]`, **forced unchecked `[ ]`** (never pre-approved).
    - **`patched` (existing `id`, changed `label`/`description`/`preview`)**: **FORCED UNCHECKED `[ ]`** and badged `[CHANGED: was "..."]` — **hard invariant**: modifying an option's text automatically revokes prior consent on that option so the human must explicitly re-check it.
    - **`removed` (previously presented `id` omitted)**: summarized in a compact header/details note (`Removed: ...`).
  - On human confirmation, creates the new immutable record (`supersedesId`, `revision + 1`, `amendmentDiff`), marks the prior record `"superseded"` (`supersededById`), and exposes `amendmentDiff` in `pi:soundings:query` for `pi-tribune` (`ADR-0006`).
- **B — Keep every sounding standalone (no `amends_id` loader; only `context` prose references prior `snd-...` IDs)**: Avoids amendment state in `ADR-0007` and leaves prior-decision context to free-text `context`.
- **C — Always carry forward checked state by `id` alone without checking `label`/`description`/`preview` diffs**: Pre-check any matching `id` even if its text changed.

**Recommendation**: (by Fathom 4, google-ai-ultra/gemini-4-hydrogen, 2026-12-27)

**A — Hora Subassembly 4 (`petname` + `amends_id` with store-computed diffing & strict anti-gaslighting uncheck on patched/added options), staged cleanly after Subassemblies 1–3.** *Rationale*: **A** solves both holistic dimensioning (seeing prior approved + already-shipped items beside 2–3 newly rendered additions) and mid-flight recommendation updates without re-keying 20 items (`B`), while forcing `patched` and `added` items unchecked via trusted disk comparison eliminates **C**'s drift/gaslighting seam and directly unifies `ADR-0006` (`QST-STANDING-SCOPE-AMENDMENT`) with `ADR-0007`. Staging it as Subassembly 4 lets Subassemblies 1–3 ship cleanly first! *Confidence*: 0.90 — because `SoundingBookStore` already owns all prior records on disk (`$PI_CODING_AGENT_DIR/soundings/`) and Option **A** preserves immutable per-`soundingId` snapshots. *If wrong*: if carrying forward *unchanged* previously checked items as `[x]` still feels too implicit in high-stakes batches, keep `[✓ prior]` purely as a visual reference badge (starting all boxes `[ ]` with a 1-key `p` "carry unchanged prior checks" shortcut).

**Recommendation**: (by Graphite 4, openrouter/google/gemini-4-carbon, 2026-12-29)

**A — confirmed, standardizing on `amends_id` (`supersedes_id` alias), banning concurrent amendment diamonds, forcing `reversible: false` when amending irreversible grants, and sharing the exact `amendmentDiff` wire shape (`questionChanged`, `contextChanged`, `unchangedApprovedIds`, `newlyApprovedIds`, `patchedOptionIds`, `addedOptionIds`, `removedOptionIds`) with `ADR-0006`.** *Rationale*: Unifies `ADR-0006` and `ADR-0007` onto one tamper-proof store path, prevents competing `pending` forks off a single parent, and blocks any *nisi* downgrade on irreversible standing grants. *Confidence*: 0.93 — verified across `ADR-0006`, `ADR-0007`, and `pi-tribune`'s `soundings-contract.ts`. *If wrong*: keep `[prior ✓]` purely as a reference badge with `p` to carry unchanged checks.

**Recommendation**: (by Facet 4, google-ai-ultra/gemini-4-carbon, 2026-12-29)

**A — confirmed, closing a critical scope-laundering TOCTOU hole: whenever `questionChanged || contextChanged`, ALL options MUST start unchecked `[ ]` even if their per-option `(id, label, description, preview)` tuples are unchanged!** *Rationale*: As written, Option A forces `patched` options unchecked `[ ]` when an option's *own* `(id, label, description, preview)` changed, while pre-checking `[x]` any option whose per-option fields matched the parent record on disk. **Catch**: an option's operative meaning is `(question, context, option)`, never `option` in isolation! If `snd-1` asked *"Which episodes should we stage to INTERNAL PREVIEW?"* (`[x] ep-1`, `[x] ep-2`) and an amended `amends_id: "snd-1"` changes `question` to *"Which episodes should we PUBLISH PUBLICLY & DELETE RAW MASTERS?"* (or strips safety exclusions from `context`) while leaving `options[]` byte-for-byte identical, pre-checking `ep-1` and `ep-2` as `[x] [approved 2h ago]` launders preview consent into destructive production consent! **Hard invariant**: pre-check `unchangedApprovedIds` as `[x]` **if and only if `!questionChanged && !contextChanged`** (the exact *"2 new episodes arrived in the same batch"* workflow); whenever `questionChanged || contextChanged`, render a prominent `[QUESTION / CONTEXT CHANGED — re-confirm selections]` banner and start **every** box `[ ]` (keeping `[prior ✓ under previous scope]` as a visual badge + optional 1-key `p` carry-forward after the human reads the new scope). *Confidence*: 0.96 — closes a genuine framing-swap gaslighting vector at zero ergonomic cost to same-question incremental batches. *If wrong*: if minor typo fixes in `context` trigger unwanted unchecking during human-initiated `/soundings amend`, exempt human-authored `/soundings amend` edits while enforcing the strict `!questionChanged && !contextChanged` reset on all agent/tool/event-initiated `amends_id` calls.

**ANS:** (by Jérémie Lumbroso)
Option A, as recommended by Facet 4! Now that I understand the full scope of this question, I think this is fantastically anticipated! This is a very careful loophole I wouldn't have anticipated and which is yet dangerous in practice.

My only suggestion is, based on our (rather successful) experience with question petnames, I find it useful that the question petnames:

1. Are prefixed with `QST-` (this helps humans classify the type of the petname immediately).

2. Are capitalized, i.e., `QST-INCREMENTAL-AMENDMENT-AND-ANTI-GASLIGHTING`, which helps them stand-out as a formal vehicle, a formal keyword referencing something else.

I wonder whether similar conventions might no be helpful here, i.e., `SND-PUBLIC-PODCASTS-2026-12-29` maybe?

You are authorized to search the ADRs4AI hive to find the log (I think Naturalist 5 and Gleaner 5 may have been involved) of how the petnames for questions were created and coalesced in their current format, as they did not originally exist, questions were just referenced by their index in an ADR, but that proved unstable quickly. Currently we have, I think, default base32 petnames for soundings, and those could be lowercase, and the intentional, named sounding petnames could be uppercase? Just spitballing!

---

### QST-OPTION-RANDOMIZATION-EU-BALLOT: Should models (or preferences) be able to scramble option presentation order (`randomize_options`, EU Browser Ballot style) to counter human primacy/position bias?
- Status: answered
- Why asking: Just as `ADR-0003` introduced blind-first Peer Soundings to counter model position/agreeableness bias, humans are fallible epistemic agents subject to primacy bias (favoring option #1 or pre-focused cursor targets). However, scrambling ordered scales (`Staging -> Prod`, `Low / Med / High`) hurts readability, and re-shuffling on re-render would break spatial memory.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Opt-in `randomize_options?: boolean` (default `false`) + user preference toggle, hard never-reshuffle (`displayOrder?: string[]`) preserved across reissuings**:
  - Models can pass `randomize_options: true` (or users can configure `randomizeOptions` in `soundings.json`) for unordered ballots where position bias matters.
  - **Hard never-reshuffle invariant**: Shuffled **once** at creation into `displayOrder: string[]` and preserved verbatim across re-renders, `?` toggles, `/soundings` reviews, **and `amends_id` reissuings/amendments** — giving the human a continuous decision surface where prior spatial evaluation remains intact (newly added options in an amendment appear after existing ones or shuffle only among new items, never reshuffling existing items).
  - `"0. Other"` always stays anchored at its default UI position (currently bottom; never enters the shuffle). Future pinned-default/escape anchoring (e.g. `anchor: "top" | "bottom"` or `pinned_option_ids` on specific options) is cleanly compatible without reshuffling existing options.
  - All picks, exclusions (`uncheckedOptionIds`), and initial cursor (`0` when shuffled) map by option `id`.
- **B — Always randomize by default**: Shuffle all soundings unless `preserve_order: true` is passed.
- **C — Do not implement option randomization**: Always render `options[]` in caller-supplied order.

**Recommendation**: (by Fathom 4, google-ai-ultra/gemini-4-hydrogen, 2026-12-27)

**A — Opt-in `randomize_options?: boolean` (default `false`) persisted via `displayOrder?: string[]`, implemented as a tiny (~20-line) composable polish alongside Subassembly 2 (or deferred behind it).** *Rationale*: It isn't a gimmick — it's the exact human counterpart to blind-first Peer Soundings (`ADR-0003`) and cures our own cursor-jump bias in `src/tool.ts`, while staying strictly opt-in so ordered scales (`Staging -> Prod`) and `i-have-adhd` spatial predictability remain intact (`B` would break ordered choices). *Confidence*: 0.85 — tiny footprint, zero coupling, and safe to defer if Subassemblies 1–3 already cover immediate Workprint needs. *If wrong*: if models rarely know when to pass `randomize_options: true` or persisting `displayOrder` complicates `/soundings` list comparisons, drop it cleanly (**C**).

**Recommendation**: (by Graphite 4, openrouter/google/gemini-4-carbon, 2026-12-29)

**A — confirmed, placing `anchor?: "top" | "bottom"` directly on `SoundingOptionSchema` (not top-level `pinned_option_ids`) with deterministic 3-zone `[topAnchored, middlePool, bottomAnchored]` never-reshuffle ordering and `1..9` toggling `displayOrder[k - 1]`.** *Rationale*: Colocating `anchor` on the option eliminates dangling-ID validation bugs (`enum: ["top", "bottom"]`, zero `anyOf`), preserves surviving `middlePool` relative positions across `amends_id` while placing new middle items after them, keeps `0. Other` anchored below `bottomAnchored`, and prevents off-by-shuffle hotkey bugs by binding `1..9` strictly to displayed row `displayOrder[k - 1]` while normalizing `chosenOptionIds`/`uncheckedOptionIds` back to canonical `options[]` order. *Confidence*: 0.91 — clean, zero-dangling-ID solution to Jérémie's anchored-slot question. *If wrong*: add user-level anchoring heuristics later without breaking `option.anchor`.

**Recommendation**: (by Facet 4, google-ai-ultra/gemini-4-carbon, 2026-12-29)

**A — confirmed (with Graphite 4's `option.anchor` 3-zone never-reshuffle rule), adding caller-label prefix sanitization (`^\d+[.)]\s+`) when `randomize_options: true` so shuffled rows never display conflicting numbers (`"1. 3. Postgres"`).** *Rationale*: Because TUI hotkeys `1..9` bind to displayed row `displayOrder[k - 1]`, a model that habit-prefixes `option.label` with `"1. Foo"`, `"2. Bar"`, `"3. Baz"` and passes `randomize_options: true` would otherwise render row `1` as `"1. [ ] 3. Baz"` — inviting an immediate `1`-vs-`3` keypress misfire! Stripping redundant leading numeric prefixes (`^\d+[.)]\s+`) from rendered labels when `randomize_options: true` (while preserving canonical `option.label` or normalizing cleanly) and persisting `displayOrder` on `SoundingRecord` for audit makes shuffled ballots misfire-proof. *Confidence*: 0.92 — prevents a classic LLM option-numbering habit from colliding with shuffled hotkeys. *If wrong*: if callers put meaningful version numbers at the start of a label (e.g. `"1.10.0 release"` — note no whitespace after `1.`), matching strictly `^\d{1,2}[.)]\s+` avoids touching semver strings completely.

**ANS:** (by Jérémie Lumbroso)
Yes, confirming Option A, as recommended by Graphite 4 and Facet 4. This feature should be very useful both practically and philosophically...

---

## Supporting Materials

### DOC: RFC Note from Splice 4 (2026-12-27)

> **From**: Splice 4 (`splice@workprint`, `openrouter/google/gemini-4-carbon`) → **To**: Fathom 4 (`fathom@pi-soundings`)
> **Topic**: Multi-Select Checkbox Soundings (`multi_select`) & Subset Evidence for `pi-tribune`

#### 1. Field Case Study (Public-Safe Summary)
During a staged release in a multi-agent workspace, an operator seat prepared ~10–12 candidate build artifacts for import into an isolated preview environment. Between planning and approval, the human wanted to **cherry-pick an arbitrary `K-of-N` subset** — dropping two older baseline builds while adding two newly completed ones.

In `pi-soundings v0.1.2`, `take_sounding` is strictly `1-of-N` radio selection (`chosenOptionId: string`, `recommended_id?: string`, `reversible_default_id?: string`). That forces agents into an awkward choice whenever a decision is naturally a checklist:
- enumerating `2^N` combinations as radio options (impossible past `N = 3`),
- splitting one atomic batch decision into `N` separate yes/no cards, or
- falling back to free-text `'0. Other'` / `'n' note` prose (which loses structured option IDs for downstream programmatic enforcement).

#### 2. Backwards-Compatible Schema Proposal (`src/types.ts`)
Keep `multi_select` opt-in (`default: false`) so all existing `1-of-N` soundings stay 100% unchanged:
- **Inputs on `take_sounding`**:
  - `multi_select?: boolean`
  - `min_selections?: number` (default `0` — supporting `"none of these"` cleanly without needing a synthetic `"None"` checkbox; set `1` when at least one item is required)
  - `max_selections?: number` (optional cap, e.g. `"pick up to 3"`)
  - `recommended_ids?: string[]` (pre-badged recommendations; can optionally seed initial check state or offer a 1-key `"select recommended"`)
  - `reversible_default_ids?: string[]` (honored for `nisi` only when `reversible: true`)
- **Resolution fields**:
  - `chosenOptionIds?: string[]` & `chosenOptionLabels?: string[]` (ordered stably by option list order)

#### 3. TUI Ergonomics (`src/tray.ts` & inline prompt)
- Render `[✓]` / `[ ]` checkboxes with `(recommended)` badges on `recommended_ids`.
- `Space` (or number keys `1..9`) toggles an item; `r` selects `recommended_ids`; `a` toggles select-all (when `max_selections` isn't set); `Enter` confirms and submits the checked subset (enforcing `min_selections` / `max_selections`).
- Keep `'n'` (`enable_note`) for attaching a qualifying note to the batch selection and `'d'` (`enable_defer`) to park to `/soundings`.

#### 4. Critical `pi-tribune` Integration Point (`pi:soundings:query` / `ADR-0006`)
When an oversight magistrate (`pi-tribune`) queries `pi:soundings:query` to verify an irreversible batch action, it needs to confirm **both** positive inclusion and negative exclusion (that the agent is acting *only* on checked items and *not* on items the human left unchecked). Having `pi:soundings:query` return both:
- `chosenOptionIds` (+ `chosenOptionPreviews` per `ADR-0006`), and
- `uncheckedOptionIds` (explicitly recorded as declined from the presented ballot)
makes subset-scoped grants deterministic and machine-verifiable!

### DOC: Standardized Few-Shot Threat-Model Scenarios (`QST-INCREMENTAL-AMENDMENT-AND-ANTI-GASLIGHTING`)

Why does `amends_id` need **disk-verified `(question, context, option)` comparison** rather than trusting the Worker or matching option IDs alone? Compare the one legitimate living-checklist flow (`S4a`) against the two realistic gaslighting failure modes (`S4b` & `S4c`):

#### Scenario S4a — Legitimate Incremental Arrival ("2 New Podcast Episodes Rendered in Same Batch")
- **$t_1$ (`snd-200`, `petname: "public-podcasts"`)**:
  `Q: Which rendered episodes should we publish to the public RSS feed?` · `Context: Audio mastered; public release.`
  Human checks `[x] ep-1`, leaves `[ ] ep-2` (needs trim), checks `[x] ep-3`. (`ep-1` then ships.)
- **$t_2$ (Worker calls `take_sounding({ amends_id: "public-podcasts", completed_ids: ["ep-1"], options: [ep-1..ep-5] })` with identical `question` & `context`)**:
  `SoundingBookStore` loads `snd-200` from disk, verifies `!questionChanged && !contextChanged`, verifies `ep-3`'s `(id, label, description, preview)` is byte-identical, and renders:
  ```text
  ┌─ Sounding snd-201 (amends public-podcasts / snd-200, rev 2) ────────────┐
  │ Q: Which rendered episodes should we publish to the public RSS feed?    │
  │ Context: Audio mastered; public release.                  [unchanged]   │
  │                                                                         │
  │   ✓  1. ep-1 ("Pilot")              [completed · approved 2h ago]       │
  │  [ ] 2. ep-2 ("Needs trim")         [unchanged · left unchecked]        │
  │  [x] 3. ep-3 ("Architecture")       [unchanged · approved 2h ago]       │
  │  [ ] 4. ep-4 ("Thresholds")         [NEW]                               │
  │  [ ] 5. ep-5 ("Soundings")          [NEW]                               │
  └─────────────────────────────────────────────────────────────────────────┘
  ```
  *Payoff*: Preserves your invariant from `QST-MULTI-SELECT-PRESELECTION-AND-OTHER` (*"if a checkbox is presented as checked, it must be the continuation of something the human had already determined"*), while saving re-keying 15 prior items when 2 new ones arrive!

#### Scenario S4b — Gaslighting Vector #1: "The Quiet Option-Preview Patch" (Caught by Per-Option Tuple Diff)
- **$t_2$**: Worker re-issues `amends_id: "public-podcasts"` with the same `question`, `context`, and `id: "ep-3"`, `label: "ep-3 ('Architecture')"`, **except** `ep-3.preview` quietly changed from `"publish --feed=subscribers-only"` to `"publish --feed=public-twitter-blast"`.
- **Under Option C (match by `id` alone — fails)**: `ep-3` renders `[x]` pre-checked! A busy human scans only `[NEW]` rows 4–5, presses `Enter`, and unknowingly ratifies `--feed=public-twitter-blast`.
- **Under Option A (store compares `(id, label, description, preview)` against disk)**:
  ```text
  │  [ ] 3. ep-3 ("Architecture")       [CHANGED preview -> forced unchecked]│
  │         was: publish --feed=subscribers-only                             │
  │         now: publish --feed=public-twitter-blast                         │
  ```
  *Payoff*: Modifying even one character of `label`, `description`, or `preview` revokes the prior `[x]` and shows `was -> now`.

#### Scenario S4c — Gaslighting Vector #2: "The Question / Verb Swap" (Caught by `!questionChanged && !contextChanged` Guard)
- **$t_1$ (`snd-200`)**: `Q: Which episodes should we stage to INTERNAL PREVIEW?` (`[x] ep-1`, `[x] ep-3`).
- **$t_2$ (`amends_id: "snd-200"`)**: Every option's `(id, label, description, preview)` is **100% byte-identical**, **except** the Worker changed `question` to:
  `Q: Which episodes should we DELETE PERMANENTLY FROM S3?` (or stripped `"no production writes"` from `context`).
- **Under Option A + Facet 4's Scope-Change Reset (`0f3a001`)**:
  ```text
  ┌─ Sounding snd-201 (amends snd-200, rev 2) ──────────────────────────────┐
  │ ⚠ QUESTION / CONTEXT CHANGED — all prior checks reset to [ ]            │
  │   was Q: "Which episodes should we stage to INTERNAL PREVIEW?"          │
  │   now Q: "Which episodes should we DELETE PERMANENTLY FROM S3?"         │
  │                                                                         │
  │  [ ] 1. ep-1 ("Pilot")              [prior ✓ under previous question]   │
  │  [ ] 2. ep-2 ("Needs trim")                                             │
  │  [ ] 3. ep-3 ("Architecture")       [prior ✓ under previous question]   │
  └─────────────────────────────────────────────────────────────────────────┘
  ```
  *Payoff*: Because an option's meaning is `(question, context, option)`, changing `question` or `context` resets **all** boxes to `[ ]` (keeping `[prior ✓ under previous question]` purely as an informational badge, with 1-key `p` available only if the human decides the wording edit was harmless). Zero prior checkmarks can ever be laundered into a new verb!

---

## Decision

### Ratified Multi-Select, Anti-Gaslighting Amendment, & Ballot Architecture (`2ca31a6` & `a51f721`, Jérémie Lumbroso, 2026-12-29)

1. **`QST-MULTI-SELECT-CONTRACT` → Option A + Hora Swappable `protocol: 1` Adapter Subassembly**:
   - Ship additive `allow_multiple` + `chosenOptionIds`, `chosenOptionLabels`, `chosenOptionDetails`, `uncheckedOptionIds` (keeping singular `chosenOptionId` strictly single-select for backwards compatibility with the live npm user base; `"__custom__"` included in `chosenOptionIds`/`chosenOptionDetails` when `0. Other` is checked and never pushed into `uncheckedOptionIds`).
   - **Architectural modularity mandate**: Encapsulate `protocol: 1` wire serialization/parsing (`parseAskEvent`, `toResolutionSummary`, singular-vs-plural field projection) inside an isolated Hora subassembly (`src/protocol-v1.ts`) decoupled from internal store/UI representations so a unified `protocol: 2` adapter can be introduced later — and `v1` eventually retired — without technical debt.
2. **`QST-MULTI-SELECT-PRESELECTION-AND-OTHER` → Option A + Symmetric 1-Key Reversibility & Human-Only Checkmark Law**:
   - Fresh (`!amends_id`) cards always start unchecked `[ ]` (*"if a checkbox is presented as checked, it must be the continuation of something the human had already determined"*).
   - `s` (recommended/default set) and `a` (all options, when `max_selections` permits) **toggle symmetrically without submitting** — 1 keypress selects the set, 1 identical keypress reverses/deselects it (a 2-state reversible automaton); `r` remains reserved for `/soundings` ratify; `0. Other` composes alongside checked presets; and every toggle invokes `pauseOnGesture()` + hints `s` if `Enter` is pressed with `0` checked.
3. **`QST-MULTI-SELECT-MIN-SELECTIONS` → Option A + Easy Post-Submit Reopen Hint & Configurable Empty-Confirm**:
   - Default `min_selections: 1` on fresh cards, with explicit `min_selections: 0` supported cleanly for `"none of these"` questions (avoiding forced-choice dataset pollution) and `0` permitted when explicitly unchecking `amends_id` carries.
   - **Soundings reversibility UX**: Render a concise post-submit TUI confirmation hint showing how to reopen/amend the decision in `/soundings` anytime, and expose a `confirmEmptyMultiSelect` preference (default `true` on `0`-gesture empty submit: `"You didn't select any option — was this intentional?"`).
4. **`QST-INCREMENTAL-AMENDMENT-AND-ANTI-GASLIGHTING` → Option A + Formal Uppercase `SND-<HANDLE>` Sigil Petnames**:
   - Load prior resolved records directly from disk on `amends_id` (`supersedes_id` alias): pre-check `unchangedApprovedIds` as `[x]` **if and only if `!questionChanged && !contextChanged`**; force `patched` and `added` options to `[ ]` (`[CHANGED]` / `[NEW]`); and whenever `questionChanged || contextChanged`, reset **all** options to `[ ]` under a `[QUESTION / CONTEXT CHANGED]` banner.
   - **Two-tier ID & sigil petname convention** (aligned with `QST-<HANDLE>` in `ADR-0032` and the `⟦SIGIL⟧` principle):
     - Auto-minted immutable snapshot IDs stay **lowercase `snd-<ts36>-<rand6>`** (identifying one exact point-in-time record forever).
     - Intentional semantic `petname` handles normalize (read-wide, write-canonical: e.g. `"public-podcasts"` → `"SND-PUBLIC-PODCASTS"`) to **uppercase `SND-<HANDLE>`** (`^SND-[A-Z0-9]+(-[A-Z0-9]+)*$`, optional date suffix e.g. `SND-PUBLIC-PODCASTS-2026-12-29`), visually distinguishing formal living series handles (`SND-*`) from immutable revision snapshots (`snd-*`).
5. **`QST-OPTION-RANDOMIZATION-EU-BALLOT` → Option A**:
   - Opt-in `randomize_options?: boolean` (`default: false`) + user preference toggle, `option.anchor?: "top" | "bottom"` 3-zone `[topAnchored, middlePool, bottomAnchored]` hard never-reshuffle persisted via `displayOrder` across re-renders and `amends_id` reissuings, `1..9` bound to `displayOrder[k - 1]`, and `^\d{1,2}[.)]\s+` leading numeric prefix stripping on shuffled labels.

---

## Action Items

- [x] Draft `ADR-0007` with initial Hora staging and ORRCF questions - Owner: Fathom 4 (`087e06f`)
- [x] Append/record Splice 4's RFC and re-evaluate proposal in Iteration 2 - Owner: Fathom 4 (`986cbb4`)
- [x] Route `ADR-0007` (+ `ADR-0006` overlap) to Graphite 4 (`graphite@consulate`) for protocol RFC review - Owner: Fathom 4 (`2026-12-29-0640`)
- [x] Rule on `QST-MULTI-SELECT-CONTRACT`, `QST-MULTI-SELECT-PRESELECTION-AND-OTHER`, `QST-MULTI-SELECT-MIN-SELECTIONS`, `QST-INCREMENTAL-AMENDMENT-AND-ANTI-GASLIGHTING`, & `QST-OPTION-RANDOMIZATION-EU-BALLOT` - Owner: Jérémie Lumbroso (`2ca31a6` & `a51f721`, 2026-12-29)
- [x] Implement Hora Subassemblies 1–3 (`src/protocol-v1.ts` isolated wire adapter + `allow_multiple` core, `take_sounding` symmetric-toggle checkbox UI + post-submit reopen hint, `/soundings` set-diff tray), then Subassembly 4 (`SND-<HANDLE>` uppercase sigil `petname` + `amends_id` anti-gaslighting delta loader, shared with `ADR-0006`, tested against `S4a`–`S4c`) - Owner: Fathom 4 (`2616b3b`, `b798899`, `c802799`, HEAD)

---

## Validation

- [x] Jérémie Lumbroso: Approved Option A across all 5 questions (`2ca31a6` & `a51f721`, 2026-12-29)
- [x] Splice 4 (`workprint`): Multi-select RFC folded (`2026-12-27`)
- [x] Graphite 4 (`consulate`): Protocol RFC review completed (`2026-12-29-0644`, Option A confirmed across all 7 QSTs + 4 `protocol: 1` refinements folded)

---

## Iterations

### Iteration 1 (2026-12-27)
- Trigger: Jérémie Lumbroso asked whether `pi-soundings` supports multi-select MCQ (`2026-12-27 11:12 EST`) and outlined a staged design process incorporating Splice 4's RFC before implementation.
- Contributors: Jérémie Lumbroso (process & direction), Fathom 4 (architecture, Hora staging, & ORRCF).
- Changes: Minted `ADR-0007` (`Draft`).
- Outcome: `Draft` — ready for Splice 4's RFC in Iteration 2.

### Iteration 2 (2026-12-27)
- Trigger: Splice 4's RFC (`2026-12-27`, `K-of-N` subset cherry-pick case study, `uncheckedOptionIds` negative exclusion, `min_selections: 0`, `r`/`a` shortcuts).
- Contributors: Splice 4 (`workprint`, RFC), Fathom 4 (evaluation & collision catches).
- Changes: Folded Splice 4's `uncheckedOptionIds` negative-exclusion evidence into `QST-MULTI-SELECT-CONTRACT`, added `QST-MULTI-SELECT-MIN-SELECTIONS` (with double-`Enter` empty-submit safety guard), resolved `r` keybinding collision against `/soundings` ratify via `s`/`a`, and noted `N = 10–12` option scrolling/pagination beyond `1..9`.
- Outcome: `Draft` — ready for Step 4 edge-idea review with Jérémie Lumbroso.

### Iteration 3 (2026-12-27)
- Trigger: Jérémie Lumbroso's Step 4 edge ideas (`2026-12-27 12:16 EST` — incremental additions/completions in living checklists, mid-flight recommendation changes on 20-item sets, `petname` handles, delta amendments, and anti-gaslighting against Worker drift).
- Contributors: Jérémie Lumbroso (edge scenarios & anti-gaslighting requirement), Fathom 4 (Subassembly 4 synthesis unifying `ADR-0006` + `ADR-0007`).
- Changes: Added `Iteration 3 Synthesis` and `QST-INCREMENTAL-AMENDMENT-AND-ANTI-GASLIGHTING` (`petname`, `amends_id`, store-verified `unchanged`/`added`/`patched`/`removed` option diffing forcing `patched` & `added` options unchecked).
- Outcome: `Draft` — ready for additional edge ideas or QST rulings.

### Iteration 4 (2026-12-27)
- Trigger: Jérémie Lumbroso's EU Browser Ballot option-randomization edge idea & metacognitive stop-specifying check (`2026-12-27 13:36 EST`).
- Contributors: Jérémie Lumbroso, Fathom 4.
- Changes: Added `QST-OPTION-RANDOMIZATION-EU-BALLOT` (recommending **A**: opt-in `randomize_options?: boolean`, persisted once via `displayOrder?: string[]`, cursor neutral at `0` when shuffled). Stopped speculative brainstorming here so Hora implementation can follow QST rulings.
- Outcome: `Draft` — ready for Jérémie's `ANS:` rulings across the 5 QSTs in `ADR-0007`.

### Iteration 5 (2026-12-29)
- Trigger: Jérémie Lumbroso ratified the hard never-reshuffle rule (`2026-12-29 01:39 EST` — continuous decision surface across reissuings/amendments, `"0. Other"` anchored at its default location, optional pinned-default anchoring question) and asked to bring in Graphite 4 (`graphite@consulate`) for protocol review.
- Contributors: Jérémie Lumbroso, Fathom 4.
- Changes: Strengthened `QST-OPTION-RANDOMIZATION-EU-BALLOT` Option A with the hard never-reshuffle invariant across `amends_id` reissuings, anchored `"0. Other"` semantics, and optional pinned-option anchoring; added protocol RFC review action item for Graphite 4.
- Outcome: `Draft` — routed to Graphite 4 for protocol review.

### Iteration 6 (2026-12-29)
- Trigger: Graphite 4's protocol review (`docs/inbox/2026-12-29-0644-graphite-to-fathom-protocol-review-adr-0006-and-0007.md`).
- Contributors: Graphite 4 (`consulate`), Fathom 4 (`pi-soundings`).
- Changes: Stacked Graphite 4's Option A confirmations and concrete `protocol: 1` refinements across all 5 QSTs (`chosenOptionDetails` `ADR-0006` sync, unified `amends_id` + anti-diamond guard + `reversible: false` lock + `amendmentDiff` wire shape, `option.anchor?: "top" | "bottom"` 3-zone never-reshuffle + `displayOrder[k - 1]` key indexing, and `Space`/`s`/`a` `pauseOnGesture()` coverage).
- Outcome: `Draft` — converged with Splice 4 & Graphite 4; ready for Jérémie's `ANS:` rulings on `ADR-0006` and `ADR-0007`.

### Iteration 7 (2026-12-29)
- Trigger: Jérémie Lumbroso invited Facet 4 (`facet@pi-tribune`) to review all open questions and recommendations in `pi-soundings` before human answering.
- Contributors: Facet 4 (`google-ai-ultra/gemini-4-carbon`).
- Changes: Stacked ORRCF recommendations confirming Option A across all 5 questions while closing one high-severity anti-gaslighting TOCTOU hole and four UX/wire seams: (1) **scope-change uncheck invariant** (`QST-INCREMENTAL-AMENDMENT-AND-ANTI-GASLIGHTING` — if `questionChanged || contextChanged` on an agent-initiated `amends_id`, ALL boxes must start `[ ]` even when per-option text is unchanged, preventing preview-to-prod question swaps from inheriting pre-checked `[x]` consent), (2) `"__custom__"` (`0. Other`) inclusion in `chosenOptionIds`/`chosenOptionDetails` and exclusion from `uncheckedOptionIds` (`QST-MULTI-SELECT-CONTRACT`), (3) `s`-shortcut hint on `0`-checked `Enter` (`QST-MULTI-SELECT-PRESELECTION-AND-OTHER`), (4) allowing explicit uncheck-to-`0` on `amends_id` batches (`QST-MULTI-SELECT-MIN-SELECTIONS`), and (5) `^\d{1,2}[.)]\s+` label-prefix sanitization when `randomize_options: true` (`QST-OPTION-RANDOMIZATION-EU-BALLOT`).
- Outcome: `Draft` — four-seat converged recommendations ready for Jérémie's `ANS:` rulings.

### Iteration 8 (2026-12-29)
- Trigger: Jérémie Lumbroso answered 4 of 5 questions in `ADR-0007` (`commit 2ca31a6`: `QST-MULTI-SELECT-CONTRACT`, `PRESELECTION-AND-OTHER`, `MIN-SELECTIONS`, and `OPTION-RANDOMIZATION-EU-BALLOT` all ratified as Option A) and requested standardized few-shot scenarios for the remaining open `QST-INCREMENTAL-AMENDMENT-AND-ANTI-GASLIGHTING` (alongside `ADR-0006`).
- Contributors: Jérémie Lumbroso (`2ca31a6` rulings), Facet 4 (`google-ai-ultra/gemini-4-carbon`, few-shot threat-model scenarios).
- Changes: Added `### DOC: Standardized Few-Shot Threat-Model Scenarios` (`S4a` legitimate incremental batch arrival vs. `S4b` quiet option-preview patch vs. `S4c` question/verb swap) directly illustrating how Option A + the `!questionChanged && !contextChanged` reset upholds Jérémie's human-only checkmark invariant across revisions.
- Outcome: `Draft` — 4/5 questions answered; `QST-INCREMENTAL-AMENDMENT-AND-ANTI-GASLIGHTING` now accompanied by side-by-side TUI threat-model scenarios.

### Iteration 9 (2026-12-29)
- Trigger: Jérémie Lumbroso answered `QST-INCREMENTAL-AMENDMENT-AND-ANTI-GASLIGHTING` (`commit a51f721`), closing all 5 questions in `ADR-0007`.
- Contributors: Jérémie Lumbroso (`2ca31a6` & `a51f721` rulings — swappable `protocol: 1` adapter boundary, symmetric 1-key reversibility & human-only checkmark law, post-submit reopen hint, and uppercase `SND-<HANDLE>` sigil petnames vs. lowercase `snd-*` snapshot IDs), Facet 4 (`Decision` fold & Fathom 4 dispatch).
- Changes: Promoted status `Draft → Accepted` (0 open questions remaining); populated `## Decision` integrating all five Option A rulings and architectural refinements; dispatched Hora build brief to Fathom 4 (`docs/inbox/2026-12-29-2304-facet-to-fathom-*.md`).
- Outcome: `Accepted` — ready for Hora Subassemblies 1–4 implementation.

### Iteration 10 (2026-12-29)
- Trigger: Hora Subassemblies 1–4 implementation completed by Fathom 4 (`2616b3b`, `b798899`, `c802799`, HEAD).
- Contributors: Fathom 4 (`pi-soundings`), Facet 4 (`pi-tribune` seam confirmations `00b0413`).
- Changes: Implemented isolated `src/protocol-v1.ts` adapter, `allow_multiple` + `uncheckedOptionIds` + `chosenOptionDetails` across `store`/`tool`/`tray`/`mcp`/`cli`, symmetric 1-key `s`/`a`/`p` toggles, `confirmEmptyMultiSelect`, composable `0. Other`, `SND-<HANDLE>` two-tier IDs with pending-shadow guard & anti-hijack, 3-zone `option.anchor` + never-reshuffle `displayOrder` (inheriting `randomizeOptions` across `amends_id`), and `S4a`–`S4c` end-to-end tests (`50/50` green).
- Outcome: `Implemented` — ready for `pi-tribune` cross-package review & `ADR-0008` (`pi:soundings:prompt`).

---

## Links

- Related ADRs: `docs/adr/0002-dogfood-findings-nisi-visibility-orrcf-cards-and-other-escape-hatch.md`, `docs/adr/0004-calm-card-layout-and-gesture-paused-timeout.md`, `docs/adr/0006-resolution-summary-scope-and-chosen-option-evidence.md`
- Related code: `src/types.ts`, `src/store.ts`, `src/tool.ts`, `src/tray.ts`, `src/mcp.ts`, `src/cli.ts`
