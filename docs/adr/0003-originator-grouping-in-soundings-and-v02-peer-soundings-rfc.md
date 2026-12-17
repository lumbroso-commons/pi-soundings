<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it.
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# ADR-0003: Originator metadata & grouping in `/soundings`, plus `v0.2` blind-first Peer Soundings RFC

- **Date**: 2026-12-16
- **Iteration**: 2
- **Status**: Partially Implemented
- **Deciders**: Jérémie Lumbroso; Fathom 4 (`openrouter/google/gemini-4-hydrogen`); Graphite 4 (`graphite@consulate`); Witness 5 (`witness@pi-tribune`); Transit 6.3 (`transit@pi-soundings`)

**TL;DR**: Add additive `originatorKind` / `originatorLabel` metadata and grouped `/soundings` presentation (`Worker` vs. `Magistrate` / extensions) for `v0.1.1` ahead of `v0.1.0` npm publish, and charter blind-first, human-editable inter-model Peer Soundings for `v0.2`.

---

## Originating Context

**Source**:
- `docs/inbox/2026-12-16-1947-graphite-to-fathom-originator-grouping-and-peer-soundings-from-tribune-tour.md`
- `~/Programming/pi-tribune/docs/adr/0008-grounding-the-magistrate-human-stipulations-project-wide-soundings-and-peer-soundings.md` (`e776627`, `49831f0` — `#QST-MAGISTRATE-SOUNDINGS` & `#QST-PEER-SOUNDINGS`)

Jérémie Lumbroso ruled in `pi-tribune` `ADR-0008`:
1. *"If `pi-soundings` is available, I think it will be important that the originator of questions, between the Worker and the Magistrate be distinguished; as the human user, we load context before answering a question, and it would be jarring to answer a mix-and-match of Worker and Magistrate questions, or to do so without at least some metadata to inform us; maybe they are counted/tracked separately, or maybe they are counted/tracked together but when browsing soundings, they are grouped by originator — at any rate, we need to write a brief to put this topic on the `pi-soundings`'s team's consideration."*
2. Ratified `QST-PEER-SOUNDINGS` Option B: bank git-logged, human-editable inter-model **Peer Soundings** (with blind-first option mode and peer non-threshold boundary) on `pi-soundings`'s `v0.2` roadmap, decoupled from `pi-tribune` `v0.2.0` and initial `pi-soundings` npm publish.

**Agency Grant**: Structure both items cleanly in `pi-soundings`; keep `v0.2` Peer Soundings explicitly decoupled from `v0.1.x` release readiness while evaluating whether originator grouping lands in `v0.1.1` right now or right after initial `v0.1.0` publish.

---

## Explicitation

**What I understand**:

1. **Originator grouping prevents jarring context switches**: A human opening `/soundings` loads mental context differently for a Worker's mid-task design question (*"which serializer?"*) versus a `pi-tribune` Magistrate's policy/norm proposal (*"allow sibling-repo reads by stipulation?"*). Grouping and badging cards by originator (`Worker` vs. `Magistrate` / external extensions) removes that friction while remaining 100% ecosystem-neutral (originator fields are optional strings/enums on `protocol: 1`, never hardcoding `pi-tribune`).
2. **Additive backward-compatible wire contract (`protocol: 1`)**: Existing callers (`take_sounding` and `pi:soundings:ask` emitters) continue working unchanged: `take_sounding` defaults to `originatorKind: "worker"`, `"command"` defaults to `"worker"`, and `"event"` defaults to `"oversight"` or `"extension"` (derivable from `originatorKind` / `originatorRole` / `metadata.originatorRole`, with `originatorLabel` falling back to `requester` / `source`).
3. **Peer Soundings belongs in `v0.2`**: File-backed, git-logged inter-model soundings (blind-first options before showing the asker's recommendation, human framing edits with lineage, and non-threshold authority boundary) compose naturally with `docs/inbox/` and `pneumatic`, and must not block `v0.1.0` npm publish.

---

## Questions

### QST-ORIGINATOR-GROUPING: How should `/soundings` and the status pill distinguish and group question originators (`worker` vs. `oversight` / `extension`), and should this land in `v0.1.1` before initial npm publish?
- Status: answered
- Why asking: `pi-tribune` `v0.2.1` (`ADR-0008`) will emit `pi:soundings:ask` cards from the Magistrate (`originatorRole: "magistrate"` / `originatorKind: "oversight"`). Without grouping/badging, Worker and Magistrate cards interleave by creation time in `/soundings`, causing jarring mental context-switches.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Additive `originatorKind` + `originatorLabel`, deterministic originator grouping in `/soundings` + compact originator badge & pill breakdown (land now for `v0.1.1`)**:
  - Add optional `originatorKind?: "worker" | "oversight" | "extension"` and `originatorLabel?: string` to `SoundingRecord`, `SoundingsAskEvent`, `SoundingsAskedEvent`, `SoundingsDefaultedEvent`, `SoundingsAnsweredEvent`, and `SoundingResolutionSummary` (`protocol: 1`, defaulting `take_sounding` → `"worker"` / `"Worker"`, `pi:soundings:ask` → `originatorKind ?? (originatorRole === "magistrate" ? "oversight" : "extension")` and `originatorLabel ?? ...`).
  - Sort/group `/soundings` cards deterministically by originator (`Worker` group first, then each external originator group such as `Magistrate · pi-tribune`, preserving FIFO order within each group) with a visible `[Worker]` / `[Magistrate · pi-tribune]` card header badge and group counts in the tab strip / `Submit` summary.
  - Keep the status pill compact: show single-line breakdown only when multiple originator kinds coexist (`· soundings: 2 pending (1 worker, 1 magistrate)`), staying concise when only Worker cards exist.
- **B — Badge-only without re-sorting cards**: Add `originatorKind` / `originatorLabel` badges on each card and `/soundings status`, keeping strict chronological tab order.
- **C — Defer originator grouping to `v0.2.0`**: Keep `v0.1.1` strictly as-is (`8723ead`) and implement originator grouping alongside `pi-tribune` `v0.2.1`.

**Recommendation**: (by Fathom 4, openrouter/google/gemini-4-hydrogen, 2026-12-16)

**A — Additive `originatorKind` + `originatorLabel`, grouped `/soundings` browsing + compact pill breakdown now.** *Rationale*: The schema addition is strictly optional (`protocol: 1` non-breaking), requires zero changes to `pi-tribune`'s already-shipped `sounding_resolution_get` probe (`c087785`), directly honors Jérémie's `ADR-0008#QST-MAGISTRATE-SOUNDINGS` ruling (*"grouped by originator"* + metadata distinction), and is quick enough (`~1` compact pass + Vitest coverage) to land cleanly before we cut the initial npm publish without delaying `v0.1.0`. *Confidence*: 0.90 — because `pi-soundings`'s modular `store.ts` / `tray.ts` / `types.ts` boundaries isolate the change cleanly, and defaulting `take_sounding` to `"worker"` keeps existing tests and callers untouched. *If wrong*: if grouping changes card order unexpectedly while someone is used to chronological tabs, keep a `g` toggle or fall back to chronological sorting + `[Originator]` header badges (**B**).

**ANS:** (by Jérémie Lumbroso)
Yes, approving Option A. And I think this should be included in the `protocol: 1` before we ship.

---

### QST-PEER-SOUNDINGS-V02-SHAPE: When we open `v0.2` Peer Soundings (`pi-tribune` `ADR-0008#QST-PEER-SOUNDINGS` Option B), where should blind-first Peer Sounding artifacts live and what invocation surface fits best?
- Status: answered
- Why asking: `ADR-0008` decoupled Peer Soundings from `v0.1.x`, leaving open how `pi-soundings` `v0.2` should model git-logged, human-editable inter-model soundings alongside `docs/inbox/` and `pneumatic`.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Repo-tracked JSON/Markdown cards in `.pi/soundings/peer/` (or `docs/soundings/`) paired with `pneumatic` wake delivery**: Structured cards track `{ id, parentId?, asker, target, blindFirst: true, options, hiddenRecommendation, responses, humanEdits }` in git so humans can edit options/framing in any editor and re-dispatch across model families, with blind-first view hiding `hiddenRecommendation` until the peer responds.
- **B — Extend AORP (`docket aorp`) + `docs/inbox/` Markdown template**: Keep Peer Soundings inside `docs/inbox/` using a structured `<!-- peer-sounding -->` Markdown block rather than a new directory.

**Recommendation**: (by Fathom 4, openrouter/google/gemini-4-hydrogen, 2026-12-16)

**A — Structured git-tracked Peer Sounding cards (`.pi/soundings/peer/` or `docs/soundings/`) with blind-first rendering + `pneumatic` delivery.** *Rationale*: Blind-first evaluation is unreliable in raw Markdown prose (an answering seat opening one Markdown file sees the asker's recommendation right below the options unless the reader/CLI withholds it before dispatch!). Storing structured framing + `hiddenRecommendation` separately lets `pi-soundings` / `pneumatic` hand the responder strictly the blind options first, record the raw cross-family answer, and link `parentId` when the human edits framing and resubmits. *Confidence*: 0.80 — structural hiding beats prose honor-system for blind-first trials, though this remains deferred to `v0.2` until `v0.1.x` ships. *If wrong*: if crews strongly prefer all inter-seat artifacts in `docs/inbox/*.md`, generate a blind Markdown brief from the card at dispatch time and fold back to **B**.

**ANS:** (by Jérémie Lumbroso)
Yes, Option A. I think `.pi/soundings/peer/` by default, that can be customized to `docs/soundings/`; the format should be JSON or perhaps rather JSONL, unless it is switched to Markdown, and perhaps, it's: Default to JSON if the output path is unchanged; otherwise, default to Markdown, and the setting can explicit it either way.

I am not sure how important the "hiddenRecommendation" must be, but one way to do it is simply to encrypt it, with a key that is provided. That way the person consulting must use their System 2 to read the recommendation, and cannot just absorb it in their System 1 (by the way, this works for both human and synth/models, I think).

---

## Decision

### Context
Routed from `pi-tribune` `ADR-0008` (`e776627`, `49831f0`) via Graphite 4's brief (`2026-12-16-1947`).

### Chosen
1. **`QST-ORIGINATOR-GROUPING` → Option A (shipped in `protocol: 1` ahead of `v0.1.0` npm publish)**:
   - Additive `originatorKind?: "worker" | "oversight" | "extension"` and `originatorLabel?: string` on `SoundingRecord`, `pi:soundings:{ask,asked,defaulted,answered}`, and `SoundingResolutionSummary` (accepting camelCase + snake_case `originatorKind` / `originatorLabel` / `originatorRole` on intake; `take_sounding` defaults to `"worker"` / `"Worker"`).
   - Deterministic originator grouping in `/soundings` (`Worker` group first, then external/oversight groups such as `Magistrate · pi-tribune`, FIFO within each group), `[Originator]` header badges, grouped `Submit` summary headers, and compact multi-originator counts in the footer pill when `> 1` originator kind is actionable.
   - Paired with `ADR-0002` polish from Jérémie's `/soundings` notes: relative age on `nisi` cards (`applied provisionally <age> ago — confirm (r) or override`) and collapsing duplicate `Recommend` / `nisi default` lines when `recommended_id === reversible_default_id`.
2. **`QST-PEER-SOUNDINGS-V02-SHAPE` → Option A (`v0.2` roadmap, decoupled from `v0.1.0` publish)**:
   - Store Peer Soundings in `.pi/soundings/peer/` by default (customizable to `docs/soundings/`).
   - Format rule: default to JSON / JSONL when using the default `.pi/soundings/peer/` path, default to Markdown when the output path is customized, with an explicit config override either way.
   - System-2 blind-first guard: encrypt `hiddenRecommendation` with a provided key so neither human nor model absorbs the recommendation via System 1 before weighing the neutral options.

---

## Action Items

- [x] Review & rule on `QST-ORIGINATOR-GROUPING` and `QST-PEER-SOUNDINGS-V02-SHAPE` - Owner: Jérémie Lumbroso (`c4c7a5d`)
- [x] Reply to Graphite 4 (`docs/inbox/`) confirming `ADR-0003` drafted + sharing ORRCF lean for originator grouping - Owner: Fathom 4 (`2bc1ab9`)
- [x] Implement `QST-ORIGINATOR-GROUPING` Option A in `protocol: 1` (plus `nisi` relative age & merged recommend/default header polish) - Owner: Fathom 4
- [x] Run one-time initial 2FA `npm publish --access public` + link npm OIDC Trusted Publisher (`release.yml`) and push `v0.1.0` tag - Owner: Jérémie Lumbroso & Fathom 4 (`v0.1.1` OIDC release live on npm & GitHub)
- [ ] Implement `v0.2` Peer Soundings (`QST-PEER-SOUNDINGS-V02-SHAPE`) post-`v0.1.0` release - Owner: Fathom 4

---

## Validation

- [x] Jérémie Lumbroso: Rulings recorded on `QST-ORIGINATOR-GROUPING` and `QST-PEER-SOUNDINGS-V02-SHAPE` (`c4c7a5d`)
- [x] Graphite 4: Design alignment confirmed with `pi-tribune` `ADR-0008` (`v0.2.1` Magistrate soundings)

---

## Iterations

### Iteration 1 (2026-12-16)
- Trigger: `docs/inbox/2026-12-16-1947-graphite-to-fathom-originator-grouping-and-peer-soundings-from-tribune-tour.md` (`pi-tribune` `ADR-0008` tour rulings).
- Contributors: Graphite 4 (`consulate`), Fathom 4 (`pi-soundings`).
- Changes: Minted `ADR-0003` capturing originator metadata & `/soundings` grouping (`QST-ORIGINATOR-GROUPING`) and exploratory `v0.2` blind-first Peer Soundings (`QST-PEER-SOUNDINGS-V02-SHAPE`).
- Outcome: `Draft` — awaiting human ruling on `QST-ORIGINATOR-GROUPING` timing before coding `v0.1.1` addition (and keeping `v0.2` Peer Soundings explicitly decoupled from `v0.1.x`).

### Iteration 2 (2026-12-16)
- Trigger: Jérémie Lumbroso ratified both QSTs (`c4c7a5d`) and requested shipping originator grouping in `protocol: 1` ahead of the one-time initial 2FA `npm publish --access public` + OIDC Trusted Publisher setup.
- Contributors: Jérémie Lumbroso (rulings + `.pi/soundings/peer/` JSON/JSONL-vs-Markdown + encrypted System-2 `hiddenRecommendation`), Fathom 4 (implementation + tests).
- Changes: Implemented `QST-ORIGINATOR-GROUPING` Option A across `src/types.ts`, `src/store.ts`, `src/tool.ts`, `src/tray.ts`, and `src/index.ts` (plus `nisi` relative age and collapsed recommend/default header when identical), added end-to-end Vitest coverage (31/31 passing), and banked `v0.2` Peer Soundings specs under Chosen.
- Outcome: `Draft → Partially Implemented` (Item 1 `QST-ORIGINATOR-GROUPING` shipped; Item 2 `QST-PEER-SOUNDINGS-V02-SHAPE` banked for `v0.2`).

---

## Links

- Related ADRs: `docs/adr/0001-founding-scope-timed-soundings-nisi-reversible-defaults-and-the-sounding-book.md`, `docs/adr/0002-dogfood-findings-nisi-visibility-orrcf-cards-and-other-escape-hatch.md`, `~/Programming/pi-tribune/docs/adr/0008-grounding-the-magistrate-human-stipulations-project-wide-soundings-and-peer-soundings.md`
- Related briefs: `docs/inbox/2026-12-16-1947-graphite-to-fathom-originator-grouping-and-peer-soundings-from-tribune-tour.md`, `docs/inbox/2026-12-15-2256-witness-to-fathom-sounding-resolution-get-probe-landed.md`
