<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it.
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# ADR-0004: Calm Sounding Cards — Progressive-Disclosure Card Density & Gesture-Paused Idle-Resumed Timeouts

- **Date**: 2026-12-17
- **Iteration**: 3
- **Status**: Implemented
- **Deciders**: Jérémie Lumbroso; Fathom 4 (`openrouter/google/gemini-4-hydrogen`); Transit 6.3 (`transit@pi-soundings`); Mint 5 (`mint@lumbroso-hq`, copy follow-up)

**TL;DR**: Cure two high-stress UX flaws observed live on `pi-soundings@0.1.1` (`snd-mxrwqm1w-f32bed`): (1) pause the *nisi* countdown automatically on *any* human modal gesture and only resume after an idle window (ending the "defusing a bomb" ticking clock), and (2) keep the default card view calm via progressive disclosure (`?` / `i` expands secondary ORRCF/preview/reversal metadata).

---

## Originating Context

**Source**: Live human note attached to `take_sounding` (`snd-mxrwqm1w-f32bed`, `2026-12-17 13:42 EST`) right after selecting `live_demo_and_verify`:

> *"A few notes: (a) this card is VERY loaded, and it's hard for me to parse the information especially with (b) the countdown that is very distracting! I wish there were a way to pause it automatically when detecting human gestures, and then resume after 15 mins of no human movement, or something like that. It's very stressful! I noticed it paused when I am entering a note. [exit note] then it resumes!!! I feel like I am defusing a bomb."*

**Why this happened in `v0.1.1`**:
1. In `src/tool.ts`, `take_sounding` stacks every field on screen simultaneously (`headerBadge` + `question` + `Rationale` + `Confidence` + `If wrong` + `Context` + every option's `description` AND `preview` + `0. Other` + `Reversal plan` + help bar) — turning a quick 3-option choice into a ~25-line wall of text.
2. Meanwhile, `runTuiCountdownPrompt` ticks down every second (`1:59` → `1:58` → `1:57`...) even while the human is actively navigating options (`↑`/`↓`) or returning from `n`-to-note (where pressing `↑`/`↓` under `15s` only extended the clock to `0:15` and resumed ticking).

---

## Explicitation

**What I understand**:

1. **A timer is for an empty room, never for racing a reading human**: The whole purpose of `timeout_ms` is preventing an unattended session from hanging when `pi-bearings` didn't already know the human stepped away. The instant the human makes a gesture inside the modal (`↑`/`↓`, `n`, `o`/`0`, `?`, etc.), we *know* they are present and reading — continuing to tick down a 2-minute clock in their face manufactures pure time-pressure anxiety.
2. **Pause on gesture, resume only after idle (e.g., 15m default)**: Once any human modal gesture occurs, the timer should pause calmly (`Sounding · paused while reviewing`) and only re-arm after `idleResumeMs` (default `900_000` ms / `15m`, configurable) of zero gestures — and even before a gesture, a calm non-per-second indicator (`auto-defaults in ~2m if unattended` or coarse ticks) avoids bomb-clock stress.
3. **Progressive disclosure beats putting every audit field up front**: In `ADR-0002`, we kept `rationale`, `confidence`, `if_wrong`, `context`, `description`, `preview`, and `reversal_plan` all expanded by default. Keeping the default face minimal (Question + compact recommendation + numbered choices) while putting `Confidence`, `If wrong`, `Context`, `Preview`, and `Reversal plan` behind a single `?` / `i` details toggle preserves full ORRCF accountability without visually overwhelming the reader.

---

## Questions

### QST-GESTURE-PAUSED-TIMEOUT: How should `take_sounding` pause and visually render its countdown once a human interacts with the modal?
- Status: answered
- Why asking: Ticking every second while a human is actively reading, moving arrows, or exiting `n`-to-note feels like "defusing a bomb." We need a gesture-pause / idle-resume state machine and calm visual pacing that still preserves unattended *nisi* auto-defaulting if the human walks away mid-read.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Pause on any gesture, resume after 15m idle (`idleResumeMs = 900_000`), calm non-bomb display**:
  - Before any gesture: show calm status (e.g., `Unattended default in ~2m` or coarse `15s`/`30s` intervals rather than frantic per-second `1:59 -> 1:58` ticking unless `< 15s` remains).
  - On *any* modal gesture (`↑`/`↓`, `n`, `o`/`0`, `?`/`i`, note save/Esc): transition immediately to `Paused (reviewing · d to defer)` — zero ticking digits!
  - If the human walks away without answering, after `idleResumeMs` (default `900_000` ms / 15m) of no modal gestures (while not inside text entry), resume countdown (or adopt *nisi* after a brief `30s` grace countdown).
- **B — Pause indefinitely on first gesture (manual `d` / `Esc` / answer only)**: Once any key is pressed inside the modal, cancel the auto-default timer completely for that prompt so it never times out unless the human presses `d` (defer) or `Esc`.
- **C — Keep the 2-minute countdown ticking, only lengthen `extendCountdownOnActivity` from `15s` to `60s`**: Minimal change to existing behavior, but leaves the ticking clock visible right after exiting `n`-to-note.

**Recommendation**: (by Fathom 4, openrouter/google/gemini-4-hydrogen, 2026-12-17)

**A — Pause on any gesture, resume after 15m idle (`idleResumeMs = 900_000`), with calm non-ticking display.** *Rationale*: **A** gives the human zero time-pressure the instant they touch any key (matching *"pause it automatically when detecting human gestures, and then resume after 15 mins of no human movement"* verbatim), removes the distracting per-second clock while reading, and still protects unattended overnight sessions if someone taps `↓` once and then leaves their desk for hours (unlike **B**, which would hang overnight). *Confidence*: 0.92 — directly specified by Jérémie's lived note (`snd-mxrwqm1w-f32bed`) and implementable cleanly inside `src/tool.ts` with zero `pi.events` changes. *If wrong*: if the 15-minute idle-resume timer feels unnecessary because `d` (defer) already covers deliberate postponement and most desk walk-aways happen *before* touching a key, flip to **B — Pause indefinitely on first gesture**.

**ANS:** (by Jérémie Lumbroso)
Yes, Option A is maximally praxigenic, I think. (Pausing indefinitely is not praxigenic because the user could accidentally pause this recommendation without realizing it, and without realizing the decision would have been made smoothly without interruption in another scenario. Pausing indefinitely offers automation until there's a blip, then it leaves the user on their own. The guided resumption is about trying to differentiate whether the interruption was noise or signal. 15 mins seems generous, but can be expanded to an hour, if the resumption proves too pro-active; we should also give the option to turn it off.) I like the option of having `d` for **defer**. (We could have that be an opt-out option too, the display of that shortcut and its activation.)

---

### QST-PROGRESSIVE-DISCLOSURE-CARD: How should `take_sounding` slim down its default card layout so it scans calmly while keeping ORRCF/preview/reversal fields reachable?
- Status: answered
- Why asking: Stacking `header` + `question` + `Rationale` + `Confidence` + `If wrong` + `Context` + option `description` + `preview` + `0. Other` + `Reversal plan` all on the default screen creates a 25–30 line wall of text that violates `i-have-adhd` Rules 1 & 9.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Calm 2-tier progressive disclosure (`?` / `i` toggles full details)**:
  - **Default view**: Calm status header + bold `question` + compact 1-line recommendation (`Recommend 1. <label> — <short rationale>` when helpful, omitting redundant repeat if identical to default) + numbered options with short 1-line `description`s + `0. Other` + 1-line footer (`↑↓ select · n note · ? details · d defer · Enter confirm`).
  - **Hidden until `?` / `i` is pressed** (or shown only when concise): `Context`, `Confidence`, `If wrong`, option `preview`s, and `Reversal plan`. Pressing `?` / `i` expands them in place (and automatically triggers gesture-pause!).
- **B — Truncate all fields harder (<= 10 words each) and drop `preview` / `Confidence` from live modal**: Keep one static view by omitting secondary fields from `take_sounding` completely (leaving them only in `/soundings` or `details`).
- **C — Keep all fields expanded by default**: Retain current `v0.1.1` layout and rely only on pausing the countdown.

**Recommendation**: (by Fathom 4, openrouter/google/gemini-4-hydrogen, 2026-12-17)

**A — Calm 2-tier progressive disclosure (`?` / `i` toggles details).** *Rationale*: **A** immediately cuts default card height by ~50–60% (removing `Context`, `Confidence`, `If wrong`, `Preview:`, and `Reversal plan:` from the first glance) without throwing away catchability or auditability when the human *wants* to verify the model's falsifier or reversal plan with one `?` keypress. *Confidence*: 0.90 — cleanly reconciles `i-have-adhd` low-clutter scanning with `ORRCF` auditability (`ADR-0002`). *If wrong*: if `?` is rarely used in practice and even 1-line option `description`s feel noisy on 3+ options, collapse option `description`s behind `?` too or move toward **B**.

**ANS:** (by Jérémie Lumbroso)
OK for Option A for now. But the best way forward is to run an étude and compare various different formats of organization of the card. We can play around with: Spacing/tabulation/alignment, colors, capitalization or lack thereof, punctuation, rulers, etc.. Making the sounding cards enjoyable and trustworthy, rather than complex, is a big part of making this work. Once we've figured it out, this portion will also involve some guiding of the model that is sounding — some "sounding étiquette" with epistemic justification.

---

## Decision

### Context
Live dogfooding on `pi-soundings@0.1.1` (`snd-mxrwqm1w-f32bed`) surfaced bomb-clock countdown stress and loaded card clutter.

### Chosen
1. **`QST-GESTURE-PAUSED-TIMEOUT` → Option A (maximally praxigenic)**:
   - Unattended normal prompts (`timeout_ms >= 15s`) render calm coarse intervals (`~2m`, `~1m`, `~45s`, etc.) instead of per-second ticking digits.
   - Any modal gesture (`↑`/`↓`, `?`/`i`, `n`, `o`/`0`, or exiting text entry) immediately transitions the prompt to `paused while reviewing (resumes after 15m idle)`, remaining paused indefinitely while typing and resuming only after `idleResumeMs` (`900_000` ms default; configurable or `null`/`0` to disable idle resumption).
   - `d` (**defer**) remains active by default and is configurable via opt-out `enable_defer?: boolean` (`enableDefer` option).
2. **`QST-PROGRESSIVE-DISCLOSURE-CARD` → Option A + future Card Formatting Étude**:
   - Default view stays calm and compact (status line, bold question, 1-line recommendation/why, numbered choices + descriptions, `0. Other`, and 1-line footer), tucking `Context`, `Confidence`, `If wrong`, option `Preview`, and `Reversal plan` behind `?` / `i` in both `take_sounding` and `/soundings`.
   - Follow-up item banked: run an aesthetic/cognitive **Card Formatting Étude** (spacing/alignment, colors, capitalization, punctuation, rulers) and craft **"Sounding Étiquette"** model guidance once formatting settles.

---

## Action Items

- [x] Review & rule on `QST-GESTURE-PAUSED-TIMEOUT` and `QST-PROGRESSIVE-DISCLOSURE-CARD` - Owner: Jérémie Lumbroso
- [x] Implement `ADR-0004` refinements (`v0.1.2`) + Vitest regression tests (`gesture pauses countdown`, `15m idle resumes`, `enable_defer`, `?` details toggle) - Owner: Fathom 4
- [x] Verify live mid-workload *nisi* → override → reversal demo + `pi-tribune` `sounding_resolution_list` on calm `v0.1.2` cards - Owner: Fathom 4 & Jérémie Lumbroso (`scripts/ephemeral/2026-12-17-live_workload_nisi_demo.ts` + live `snd-mxrxdkhr-14f7bc` *nisi* run)
- [ ] Run a Card Formatting Étude (spacing, color, capitalization, rulers) + author **"Sounding Étiquette"** guidance for models - Owner: Fathom 4 & Jérémie Lumbroso
- [ ] Resolve `QST-CALM-COUNTDOWN-CUE` calm timer reassurance copy with Mint 5 (`mint@lumbroso-hq`) - Owner: Mint 5, Fathom 4, & Jérémie Lumbroso

---

## Open Follow-ups

### QST-CALM-COUNTDOWN-CUE: How should coarse countdown cards (`~2m`, `~1m`, `~30s`) reassure the human that the timer pauses on touch and steps up smoothly at `15s`?
- Status: unanswered — routed to Mint 5 (`mint@lumbroso-hq`) for calm-copy strike
- Why asking: During live `v0.2.0` dogfooding (`2026-12-30`, 30s *nisi* test `snd-myarjnow-c9a553`), Jérémie appreciated that coarse tiers stay quiet before `15s`, yet noticed lingering vigilance when seeing `~60s` (*"oh no, do I have to keep track of the countdown?"*). A concise header or footer cue should communicate two reassuring truths in one glance without re-introducing wall-of-text clutter: (1) any key pauses the timer immediately, and (2) the timer itself steps down smoothly into seconds at `15s` so the human never has to watch the clock.
- Need: pick a letter or strike a tighter phrase (or override — an answer in any shape is complete)

Options:
- **A — Ultra-compact parenthetical in the header or footer**: Pair the coarse badge with a short reassurance token (e.g. `~1m (pauses on any key)` or `~1m · pauses on touch; ticks at 15s`), letting Mint 5 strike the exact 3–6 word wording.
- **B — `?` details-only note (status quo default face)**: Keep the default face unchanged and surface the full explanation only inside `?` details.
- **C — Full explanatory sentence on the default card**: Render `[distraction-free countdown, updates increasingly frequently toward 15s; pauses on any key]` on every timed card.

**Recommendation**: (by Fathom 4, `google-ai-ultra/gemini-4-hydrogen`, 2026-12-30)

**A — Ultra-compact parenthetical in the header or footer, wording struck by Mint 5.** *Rationale*: **C** re-introduces the card bloat `ADR-0004` just cured (`i-have-adhd` 1-line header discipline), while **B** fails to cure first-glance vigilance on `~60s` before the user presses `?`. **A** gives immediate psychological safety in 3–6 quiet dim words (`pauses on touch` / Mint 5's final strike). *Confidence*: `0.88` — grounded in Jérémie's live dogfood observation (`2026-12-30`) and `src/tool.ts::formatCalmCountdown`. *If wrong*: If any extra header token crowds narrow 80-col terminals on long option labels, flip to **B** (moving the cue into `?` details or footer).

**ANS:** (by Jérémie Lumbroso)
[Fill this in]

---

---

## Validation

- [x] Jérémie Lumbroso: Ruled Option A on both QSTs and specified praxigenic idle-resume + `enable_defer` opt-out + Card Formatting Étude

---

## Iterations

### Iteration 1 (2026-12-17)
- Trigger: Live UX feedback from Jérémie Lumbroso in `take_sounding` note (`snd-mxrwqm1w-f32bed`, `2026-12-17 13:42 EST`).
- Contributors: Jérémie Lumbroso (lived UX observation), Fathom 4 (root-cause synthesis & ORRCF options).
- Changes: Minted `ADR-0004` (`QST-GESTURE-PAUSED-TIMEOUT`, `QST-PROGRESSIVE-DISCLOSURE-CARD`).
- Outcome: `Draft` — awaiting human rulings before implementing `v0.1.2`.

### Iteration 2 (2026-12-17)
- Trigger: Jérémie Lumbroso answered both QSTs in `ADR-0004` (`2026-12-17 13:51 EST`).
- Contributors: Jérémie Lumbroso (rulings + praxigenic justification + Card Étude / Sounding Étiquette vision), Fathom 4 (implementation + Vitest coverage).
- Changes: Implemented calm coarse countdown (`formatCalmCountdown`), gesture-paused / `idleResumeMs` (`15m`) timeout state machine, `enable_defer` opt-out, and `?`/`i` progressive disclosure in `src/tool.ts`, `src/tray.ts`, `src/types.ts`, `src/store.ts`, and `src/index.ts`; updated `ADR-0004` to `Implemented`.
- Outcome: `Draft → Implemented` — ready for `/reload`, live calm-card dogfooding, and mid-workload demo.

### Iteration 3 (2026-12-30)
- Trigger: Live `v0.2.0` 30s *nisi* dogfooding (`snd-myarjnow-c9a553`) where Jérémie noted lingering vigilance on coarse `~60s` / `~30s` intervals and asked for Mint 5's help phrasing a concise reassurance cue.
- Contributors: Jérémie Lumbroso (live UX catch), Fathom 4 (`QST-CALM-COUNTDOWN-CUE` synthesis).
- Changes: Added `QST-CALM-COUNTDOWN-CUE` under `## Open Follow-ups` and routed copy request to Mint 5 (`mint@lumbroso-hq`).
- Outcome: `Implemented` (with `QST-CALM-COUNTDOWN-CUE` open for Mint 5's copy strike & Jérémie's ruling).

---

## Links

- Related ADRs: `docs/adr/0002-dogfood-findings-nisi-visibility-orrcf-cards-and-other-escape-hatch.md`, `docs/adr/0003-originator-grouping-in-soundings-and-v02-peer-soundings-rfc.md`
- Related code: `src/tool.ts`, `src/tray.ts`
