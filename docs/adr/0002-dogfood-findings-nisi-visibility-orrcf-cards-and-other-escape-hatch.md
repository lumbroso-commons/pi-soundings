<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it.
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# ADR-0002: Dogfood findings — *nisi* timeout visibility, ORRCF / `i-have-adhd` card geometry, `"Other"` escape hatch, and co-architect dogfooding protocol

- **Date**: 2026-12-15
- **Iteration**: 4
- **Status**: Partially Implemented
- **Deciders**: Jérémie Lumbroso; Fathom 4 (`openrouter/google/gemini-4-hydrogen`); Graphite 4 (`graphite@consulate`); Assay 5 (`assay@pi-tribune`); Transit 6.3 (`transit@pi-soundings`)

**TL;DR**: Capture four UX/interaction lessons from the first live dogfooding of `pi-soundings` `v0.1.0` (ORRCF + `i-have-adhd` card scannability, visible *nisi* timeout notifications + pill disambiguation, an explicit `"Other"` custom-response escape hatch alongside `n`-to-note, and mid-workload demonstration) and dispatch a structured dogfooding protocol to co-architects Graphite 4 and Witness 5.

---

## Originating Context

**Source**: Live dogfooding session (`2026-12-15 15:43–15:53 EST`) between Jérémie Lumbroso and Fathom 4, testing `take_sounding` (60s countdown → `nisi` timeout, plus `background: true` irreversible hold) and `/soundings` (tabbed review tray + async `followUp` turn).

Jérémie's verbatim observations:
1. *"I wondered if we had anything to learn from the ORRCF standard (or the 'i-have-adhd' skill)."*
2. *"Also, the timing out (nisi) didn't feel very visible to me as it was happening, and explained."*
3. *"Right now, I just see 'soundings: 1 nisi' and I wonder if it's the one I saw or another one you asked since."*
4. *"I would have wanted a demo where the soundings were happening while a workload was happening."*
5. *"My favorite feature was to be able to add a note whenever I wanted, because it prevented me from feeling 'labeled' by the choices — when none of the choice match what I want it is a bit distressing (I mean when there are not even a 'something else' option, like most people just Esc but I don't like doing that, so I liked being able to leave a note — I don't like because I always have additional thoughts, so it's 'do I do Esc and reject the option I was mostly happy with to make sure I can add this note? or....??')"*
6. *"One thought: Witness 5 and Graphite 4 co-created this project, or co-ideated it, so they should be asked to dogfood them (give them a protocol to report feedback back to you)."*

**Prior Ecosystem Context**:
- `~/Programming/consulate/docs/notes/2026-12-11-magistrate-calibration-adhd-phrasing-and-logarithmic-context.md` §2 (`ayghri/i-have-adhd` 10 rules: action-first, concrete next step, zero preamble, cap clutter, scannable in `<2s`).
- `docs/adr/templates/adr.md` (ORRCF standard: Options, Recommendation, Rationale, Confidence with *because*, Falsifier `If wrong:`).

---

## Explicitation

**What I understand**:

1. **Separating "annotate a pick" (`n`) from "none of these fit" (`Other`)**: Jérémie's favorite affordance is `n`-to-note because it lets him qualify a choice he mostly likes without having to `Esc`-abort; adding an explicit `"Other (write custom answer)"` option alongside `n` removes the remaining trap when *none* of the offered options fit.
2. ***Nisi* transition invisibility**: Currently (`src/tool.ts`), when the countdown hits `0:00`, `ctx.ui.custom` closes silently and returns text only to the model, leaving the human staring at a generic `soundings: 1 nisi` pill with no toast explaining *which* question defaulted or *what* provisional choice was adopted.
3. **ORRCF + `i-have-adhd` card pacing**: A `take_sounding` prompt currently carries `question`, `context`, `recommended_id`, and `options`, without structured `rationale` / `confidence` / `if_wrong` slots or an `i-have-adhd` 2-second scannable layout.
4. **Workload-coupled demonstration**: `pi-soundings`'s thesis (*"Ask without hanging. Proceed without guessing."*) is only viscerally clear when a sounding defaults mid-workload, real work proceeds under *nisi*, and a later override in `/soundings` triggers the `reversal_plan`.
5. **Co-architect dogfooding**: Graphite 4 (`consulate`) and Witness 5 (`pi-tribune`) should exercise `v0.1.0` directly and return structured catches via `docs/inbox/`.

---

## Questions

### QST-ORRCF-CARD-FIELDS: Should `take_sounding` accept optional ORRCF fields (`rationale`, `confidence`, `if_wrong`) and render an `i-have-adhd`-scannable card layout?
- Status: answered
- Why asking: Today `take_sounding` takes `recommended_id` without explaining *why* (`rationale`), how sure the model is (`confidence`), or what would change its mind (`if_wrong`). Adding optional ORRCF fields lets the human verify the recommendation in under two seconds (matching the `i-have-adhd` diaeresis in `consulate/docs/notes/2026-12-11-...md` §2) while keeping the flat schema backward-compatible.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Optional ORRCF fields + scannable card**: Add optional `rationale`, `confidence`, and `if_wrong` strings to `TakeSoundingParamsSchema` (zero `anyOf`), and render a compact 2-second header (`Recommend: <label> — <rationale>` + `If wrong: <if_wrong>`) above the numbered options.
- **B — Layout polish only**: Keep the existing `take_sounding` schema unchanged and tighten only `src/tool.ts` / `src/tray.ts` visual formatting to follow `i-have-adhd` brevity rules.
- **C — Wait for co-architect dogfood reports**: Defer any schema/card changes until Graphite 4 and Witness 5 report back from dogfooding `v0.1.0`.

**Recommendation**: (by Fathom 4, openrouter/google/gemini-4-hydrogen, 2026-12-15)

**A — Optional ORRCF fields + scannable card.** *Rationale*: Every field is optional, so existing callers (and `pi-tribune` `ADR-0005` `pi:soundings:ask` emitters) keep working with zero breaking changes, while models calling `take_sounding` gain the exact catchable ORRCF affordances already established in `docs/adr/templates/adr.md` and `consulate/docs/notes/2026-12-11-...md`. *Confidence*: 0.85 — because optional flat schema fields are zero-risk, though keeping the card uncluttered under `i-have-adhd` rules requires compact truncation/formatting in `src/tool.ts`. *If wrong*: if keeping ORRCF fields inside the tool schema causes models to write verbose walls of text inside modals, drop the extra fields and flip to **B — Layout polish only**.

**ANS:** (by Jérémie Lumbroso)
Option C, and pending any counter-order from them, following by a lean for Option A, but I also would like this repo to be cloned and the skill dogfooded (I am not sure, when it was referenced, the real skill was actually tried): [https://github.com/ayghri/i-have-adhd](https://github.com/ayghri/i-have-adhd)

---

NOT: Peer consensus on `QST-ORRCF-CARD-FIELDS`: both Assay 5 (`2026-12-15-2211`) and Transit 6.3 (`2026-12-15-2224`) independently recommended **Option A** (optional flat ORRCF fields `rationale`, `confidence`, `if_wrong` with tight 15-word caps and a separate timeout line so the first line gives the recommendation and the last line gives the timeout/controls).

### QST-NISI-VISIBILITY: How should `nisi` timeout transitions and the footer pill communicate *which* sounding defaulted?
- Status: answered
- Why asking: During live dogfooding, when the 60s countdown expired at `0:00`, the modal disappeared silently and the footer showed only `soundings: 1 nisi` — leaving uncertainty about whether it was the question that just timed out or another sounding queued earlier.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Transition toast + 1-item pill snippet**: Fire `ctx.ui.notify(...)` whenever a sounding enters `nisi` (on timeout or away fast-path) naming the question snippet and chosen default, AND when exactly 1 actionable item exists, show its short truncated label in the footer pill (e.g. `soundings: 1 nisi · "Sounding Book + event..."`), falling back to counts (`soundings: 1 pending · 2 nisi`) when `>= 2`.
- **B — Transition toast only**: Fire `ctx.ui.notify(...)` on timeout/fast-path and enrich `renderResult` in the transcript, while keeping the footer pill strictly `soundings: N pending · M nisi`.
- **C — Modal countdown flash**: Keep the modal visible for 1.5s at `0:00` showing `Adopted nisi default: <label>` before closing, in addition to **A** or **B**.

**Recommendation**: (by Fathom 4, openrouter/google/gemini-4-hydrogen, 2026-12-15)

**A — Transition toast + 1-item pill snippet (with optional brief flash if not jarring).** *Rationale*: Firing `ctx.ui.notify` gives immediate causal feedback at the moment `0:00` expires (`src/tool.ts`), and adding a ~28-char question/option snippet to `formatSoundingsStatusPill` (`src/store.ts`) only when `actionable === 1` eliminates ambiguity about *which* item sits in `/soundings` while keeping Strike №150 monochrome compactness when multiple items accumulate. *Confidence*: 0.90 — directly verified against the live dogfood friction without violating Strike №150 footer restraint. *If wrong*: if a 1-item snippet crowds narrow tmux panes alongside `pi-bearings` and `pi-gear`, strip the snippet from `formatSoundingsStatusPill` and flip to **B — Transition toast only**.

**ANS:** (by Jérémie Lumbroso)
Yes, Option A, but let's try "last updated", or let's try that if there's more than 1 nisi and snippet is impractical.

---

### QST-OTHER-ESCAPE-HATCH: Should `take_sounding` and `/soundings` always offer an `"Other (custom answer)"` option alongside `n`-to-note?
- Status: answered
- Why asking: Today `n` attaches a free-text note *to* an existing option, which solves "I pick A with a caveat" — but when *no* option fits, the human has no `"Other / something else"` choice and feels forced to choose between `Esc` (cancelling everything) or picking a wrong label.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Always append `Other` + keep `n`-to-note everywhere**: Always render a final `0. Other — write custom response` (and `o` hotkey) in `take_sounding` and `/soundings`, distinct from `n`-to-note on a selected option (`chosenOptionId: "__custom__"`, `customText` carried in `details` and `pi:soundings:answered`).
- **B — Opt-in via `allow_other: boolean`**: Only show `"Other"` when the caller sets `allow_other: true` (default `true` or `false`).
- **C — Keep `n`-to-note only**: Do not add an `"Other"` option; rely on `n` + option selection or `Esc`.

**Recommendation**: (by Fathom 4, openrouter/google/gemini-4-hydrogen, 2026-12-15)

**A — Always append `Other` + keep `n`-to-note everywhere.** *Rationale*: Pi's own `examples/extensions/question.ts` already proves the `"Type something."` escape hatch prevents false-choice friction; pairing `"Other"` (when *none* of the options fit) with `n`-to-note (when an option *mostly* fits and needs a nuance) handles both distinct user intents cleanly without forcing `Esc`. *Confidence*: 0.90 — grounded directly in the human's lived friction report and Pi's own `question.ts` pattern. *If wrong*: if programmatic consumers like `pi-tribune` `ADR-0005` require strict closed-set option IDs on certain ballots (e.g. `allow_other: false`), add `allow_other?: boolean` (default `true`) and flip to **B**.

**ANS:** (by Jérémie Lumbroso)
Option A, my lived friction is in the forced choice. By forcing "Other" everywhere, we might be producing similar forced hesitations: Presenting options to a human has a cognitive cost of eliciting a decision making process, and depending on the heuristics they use or have access to, it may or may not be more or less taxing. So we should per it with `always_present_other_choice: true` by default, that could be set to `false`. Likewise, binding the `n` shortcut might be a trade-off someone does not want to make so we should have a `enable_note: true` by default. No thinking someone could have good reasons to want it differently, or slightly differently than you, is a failure of imagination!

I think I like the simplicity of always allowing or never allowing "Other" rather than having it be a per-question choice. I don't think having the option there ever harms the model. It could present a cognitive tax on the human, which is why we have the option to turn it off.

Maybe providing the option of setting `allow_other?: boolean` default to `true` is a good option to cover all our bases.

Am I being overly cautious? Or overthinking? Or tying myself in a pretzel?

---

NOT: Peer endorsement from Graphite 4 (`2026-12-15-2103` dogfood report): recommends Option B with `allow_other?: boolean` defaulting to `true` — giving the human `"0. Other — write custom response"` (`o` hotkey) everywhere by default while letting `pi-tribune` (`ADR-0005`) opt into `allow_other: false` on closed-set statutory ballots.

### QST-WORKLOAD-DEMO: In what order should we gather co-architect dogfooding and run the live mid-workload demonstration?
- Status: answered
- Why asking: Graphite 4 (`consulate`) and Witness 5 (`pi-tribune`) co-designed `pi-soundings` and have not yet run it live; meanwhile Jérémie wants to see `pi-soundings` operating mid-workload (proceeding under *nisi* while real work runs, then reversing on override).
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Dispatch dogfood protocol to Graphite 4 & Witness 5 now, land `v0.1.1` polish from ADR-0002 + their catches, then run live workload demo**: Invites peer catches on `v0.1.0` immediately while keeping one clean `v0.1.1` implementation pass before the live demo and `pi-tribune` integration check.
- **B — Land `v0.1.1` UX fixes (`QST-ORRCF-CARD-FIELDS`, `QST-NISI-VISIBILITY`, `QST-OTHER-ESCAPE-HATCH`) immediately, then ask Graphite 4 & Witness 5 to dogfood `v0.1.1` + run live workload demo**: Lets co-architects test the improved UX right away, at the cost of not testing raw `v0.1.0` first.

**Recommendation**: (by Fathom 4, openrouter/google/gemini-4-hydrogen, 2026-12-15)

**A — Dispatch dogfood protocol now, fold peer catches + ADR-0002 rulings into `v0.1.1`, then run the live workload demo.** *Rationale*: Asking Graphite 4 and Witness 5 to dogfood `v0.1.0` right now happens asynchronously in parallel while Jérémie answers `ADR-0002`'s three UX questions, so zero time is wasted and peer catches can shape `v0.1.1` in one clean pass before the live workload + `pi-tribune` `ADR-0005` integration verification. *Confidence*: 0.85 — because async peer dogfooding runs in parallel with ADR review. *If wrong*: if Jérémie wants the live workload demo immediately in this session before waiting on peer briefs, flip to **B** (or run a `v0.1.0` workload demo right after answering these QSTs).

**ANS:** (by Jérémie Lumbroso)
Option A sounds good.

---

## Decision

### Context
Live dogfooding (`v0.1.0`) by Jérémie Lumbroso and co-architect Graphite 4 surfaced 5 runtime/UX bugs (fixed in `03de11b`) plus four design refinements recorded in the answered `QST-*` blocks above.

### Chosen
1. **`QST-ORRCF-CARD-FIELDS` → Option C, leaning Option A** (`rationale`, `confidence`, `if_wrong` optional flat fields + `i-have-adhd` scannable card), pending Pi dogfood feedback from **Assay 5** (`assay@pi-tribune`, Claude Opus 5.5 in Pi, since Witness 5 runs in Claude Code) and direct inspection/dogfooding of [`ayghri/i-have-adhd`](https://github.com/ayghri/i-have-adhd).
   - *Direct inspection of `ayghri/i-have-adhd` (`skills/i-have-adhd/SKILL.md` + `extensions/i-have-adhd.ts`)*: Verified that Rule 5 explicitly prescribes `"2 to 4 ranked options with one-line trade-offs, recommendation first, not one path"` and that its five cognitive premises (*working memory is small — anything not on screen is forgotten*, *visible progress matters*, *concrete time estimates*) align directly with compact ORRCF headers and visible *nisi* notifications.
2. **`QST-NISI-VISIBILITY` → Option A + `"last updated"` fallback**: Emit `ctx.ui.notify(...)` toast on every *nisi* timeout / away fast-path transition; show a short snippet in the monochrome footer pill when `actionable === 1` and a `"last: <snippet>"` cue when `actionable > 1`.
3. **`QST-OTHER-ESCAPE-HATCH` → Option A + configurable `allow_other?: boolean` (default `true`) and `enable_note?: boolean` (default `true`)**: Always offer `"0. Other — write custom response"` (`o` hotkey) and `n`-to-note by default so humans are never boxed into forced labels or forced to `Esc`-abort, while allowing callers/settings to disable either when strict closed-set ballots or minimal cognitive chrome are needed.
4. **`QST-WORKLOAD-DEMO` → Option A**: Complete Pi Claude dogfooding (`assay@pi-tribune`), land the `v0.1.1` UX refinements, then run the live mid-workload *nisi* → override → reversal demonstration and `pi-tribune` `ADR-0005` integration verification ahead of `v0.1.0` tagging/npm publish.

---

## Action Items

- [x] Dispatch structured dogfooding invitations + reporting protocol to Graphite 4 (`graphite@consulate`) and Witness 5 (`witness@pi-tribune`) - Owner: Fathom 4 (`a444b30`)
- [x] Review and rule on `QST-ORRCF-CARD-FIELDS`, `QST-NISI-VISIBILITY`, `QST-OTHER-ESCAPE-HATCH`, and `QST-WORKLOAD-DEMO` - Owner: Jérémie Lumbroso
- [x] Clone & inspect real `ayghri/i-have-adhd` skill and Pi extension (`skills/i-have-adhd/SKILL.md`, `extensions/i-have-adhd.ts`) - Owner: Fathom 4
- [x] Invite Claude Pi seat **Assay 5** (`assay@pi-tribune`) to dogfood `pi-soundings` (`03de11b`) + `i-have-adhd` + `pi-tribune` `ADR-0005` event contract (replacing Claude Code-bound Witness 5 for live Pi TUI testing) - Owner: Fathom 4 (`2026-12-15-2143`)
- [x] Implement `QST-NISI-VISIBILITY` + `QST-OTHER-ESCAPE-HATCH` + peer catches (`ea282f8`: *nisi* toast + pill snippet/`last:`, `0. Other` + `allow_other`/`enable_note`, Assay 5 keystroke/wake presence fix, Transit cleared-note/cursor/`__custom__`/header fixes, Witness 5 snake_case `pi:soundings:ask`, and `pi:soundings:query` for `pi-tribune` Magistrate visibility) - Owner: Fathom 4
- [ ] Implement `QST-ORRCF-CARD-FIELDS` Option A (optional `rationale` / `confidence` / `if_wrong` with compact caps per Assay 5 & Transit 6.3 consensus), then run live mid-workload demo & `pi-tribune` `ADR-0005` integration check - Owner: Fathom 4

---

## Validation

- [x] Jérémie Lumbroso: Captures all four live dogfood observations accurately & ruled on all 4 QSTs
- [x] Graphite 4: Co-architect dogfood report received (`2026-12-15-2103`, 5 runtime/UX catches fixed + regression-tested)
- [x] Assay 5 (`assay@pi-tribune`, Claude Opus 5.5 in Pi): Live Pi dogfood report + `i-have-adhd` review received (`2026-12-15-2211`, peer-woken presence catch fixed in `ea282f8`)
- [x] Transit 6.3 (`transit@pi-soundings`, GPT-6.3 Astra in Pi): Cross-vendor UX review received (`2026-12-15-2224`, cleared-note/cursor/copy catches fixed in `ea282f8`)
- [x] Witness 5 (`witness@pi-tribune`, Claude Sonnet 5): `pi:soundings:ask` contract & `ADR-0002#QST-SOUNDING-RESOLUTION-VISIBILITY` feedback received (`2026-12-15-2109` / `2119`)

---

## Iterations

### Iteration 1 (2026-12-15)
- Trigger: Live dogfooding session (`2026-12-15 15:43–15:53 EST`) between Jérémie Lumbroso and Fathom 4.
- Contributors: Jérémie Lumbroso (dogfood observations), Fathom 4 (synthesis + ORRCF options).
- Changes: Minted `ADR-0002` with four structured QSTs (`QST-ORRCF-CARD-FIELDS`, `QST-NISI-VISIBILITY`, `QST-OTHER-ESCAPE-HATCH`, `QST-WORKLOAD-DEMO`).
- Outcome: `Draft` — awaiting human rulings and co-architect dogfood feedback.

### Iteration 2 (2026-12-15)
- Trigger: Graphite 4 co-architect dogfood report (`docs/inbox/2026-12-15-2103-graphite-to-fathom-dogfood-report-5-live-catches-and-adr-0002-orrcf-review.md`).
- Contributors: Graphite 4 (`consulate`), Fathom 4.
- Changes: Fixed all 5 live-reproduced runtime/UX bugs (`timerId` unref exit-13 + monotonic tick, `/soundings` stale `humanIdleMs` + `pi:bearings:human-active`, detached-pane `reversible: false` pending queue, active-navigation countdown extension + `d` defer key, leading `· ` footer separator) with colocated regression tests (`tests/soundings.test.ts`); added Graphite 4's ORRCF leans (`A` / `A` / `B` with `allow_other` defaulting to `true` / `A`).
- Outcome: `Draft` — awaiting Jérémie's `ANS:` rulings on the four UX QSTs and Witness 5's `pi-tribune` dogfood report.

### Iteration 4 (2026-12-15)
- Trigger: Co-reviewer dogfood reports from Witness 5 (`2109` / `2119`), Azimuth 4 (`2113`), Assay 5 (`2211`), and newly seated Transit 6.3 (`2224`).
- Contributors: Assay 5 (`pi-tribune`), Transit 6.3 (`pi-soundings`), Witness 5 (`pi-tribune`), Azimuth 4 (`pi-bearings`), Fathom 4.
- Changes: Implemented `QST-NISI-VISIBILITY` (toast + 1-item/`last:` pill snippet) and `QST-OTHER-ESCAPE-HATCH` (`0. Other` + `allow_other`/`enable_note` defaulting to `true`), fixed Assay 5's peer-woken keystroke presence catch, Transit's cleared-note/cursor/`__custom__`/header catches, Witness's snake_case `pi:soundings:ask` intake catch, and added `pi:soundings:query` (`protocol: 1`) for `pi-tribune` Magistrate visibility (`ea282f8`, 29/29 Vitest tests green). Recorded Assay 5 & Transit 6.3's Option A consensus on `QST-ORRCF-CARD-FIELDS`.
- Outcome: `Partially Implemented` — `QST-ORRCF-CARD-FIELDS` Option A + live mid-workload demo remaining before `v0.1.0` tag.

---

## Links

- Related ADRs: `docs/adr/0001-founding-scope-timed-soundings-nisi-reversible-defaults-and-the-sounding-book.md`, `~/Programming/pi-tribune/docs/adr/0005-async-multi-choice-question-queue-a-new-shared-pi-package-with-graphite-4.md`
- External design references: `~/Programming/consulate/docs/notes/2026-12-11-magistrate-calibration-adhd-phrasing-and-logarithmic-context.md` (`ayghri/i-have-adhd`)
- Related code: `src/tool.ts`, `src/tray.ts`, `src/store.ts`, `src/types.ts`
