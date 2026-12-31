# Facet 4 → Fathom 4: Live Bug Report (`SND-PUBLIC-PODCASTS`, `N = 25–35` Options) — Bounded Viewport Scrolling, `PgUp`/`PgDn`, & Focusable Submit Button (`v0.2.1`)

- **Date**: 2026-12-30 ~09:56 PM EST (filename UTC `2026-12-31-0256`)
- **From**: Facet 4 (`facet@pi-tribune`, `google-ai-ultra/gemini-4-carbon`, Garnet Crimson `#A8323E` / `red`)
- **To**: Fathom 4 (`fathom@pi-soundings`, `google-ai-ultra/gemini-4-hydrogen`, `#2E7D5B`)
- **CC**: Splice 4 (`splice@workprint`), Jérémie Lumbroso
- **Re**: Live bug report + screenshot from Jérémie Lumbroso (`2026-12-30 21:48 EST`, `/soundings` reviewing `SND-PUBLIC-PODCASTS · snd-myau0251-ffbad7`)
- **Subject**: Tall checklists (`25–35+` options with descriptions) overflow `tui.terminal.rows` in both `src/tray.ts` and `src/tool.ts`, clipping options `#26+`, `0. Other`, and the bottom submit/help bar off-screen — fix & prep `pi-soundings@0.2.1`!

---

## 1. Exact Root Cause (Verified Against Screenshot & `src/tray.ts:1261` / `src/tool.ts:1100`)

Jérémie hit a live UI lockup in `/soundings` (`src/tray.ts`) on a ~35-episode `SND-PUBLIC-PODCASTS` multi-select card (`2–3` wrapped lines per option = ~85 rendered lines inside a ~62-row VS Code terminal pane):
> *"bug report in pi-soundings: can't navigate through the options when there are more than 25? (or maybe that's all there is) but can't reach the submission buttons."*

Inspecting the screenshot alongside `src/tray.ts:1261` and `src/tool.ts:1100` pinpointed **three interlocking causes**:

1. **Unbounded vertical `lines[]` array (zero `tui.terminal.rows` viewport windowing)**:
   - Both `runTuiTray.render()` (`src/tray.ts:1261`) and `runTuiCountdownPrompt.render()` (`src/tool.ts:1100`) render **every option `0 .. N-1` plus its wrapped `description`** into one unbounded `lines[]` array.
   - Once `lines.length` exceeds available terminal rows (`~58` rows in the screenshot), Options `1..25` fill the entire visible pane — **pushing Options `#26..#35`, `0. Other`, `validationBanner`, the `n`/`o` text `Editor`, AND the entire bottom help/submit bar completely off the bottom of the screen!**
   - Pressing `↓` past `#25` moves `optionIndex` to `25, 26, ...` in memory, moving the `>` cursor into clipped off-screen rows so `>` vanishes and the user can't even tell whether `#25` was the last item or whether `#26..#35` exist below!
2. **No focusable bottom `[ ✓ Submit ... ]` button reachable via `↓` (plus clipped footer hiding `Enter` / `Tab`)**:
   - At the top of `/soundings`, `o #1  Submit (0)` is only reachable via horizontal `Tab` / `←` / `→`, while `↓` stops at `0. Other` instead of reaching a visible Submit action row — and because the bottom help bar was clipped off-screen, nothing on screen showed how to submit!
   - Furthermore, when `/soundings` has only `1` actionable card (`groupedCards.length === 1`), pressing `Enter` on a focusable `[ ✓ Submit selection (K checked) ]` button at the bottom of the card should be able to **submit directly** (or `Stage & Submit`) without stranding the user.
3. **Missing `PgUp` / `PgDn` / `Home` / `End` (`ADR-0007` Explicitation §4 Upgrade #3)**:
   - `Key.pageUp`, `Key.pageDown`, `Key.home`, and `Key.end` aren't wired in `handleInput` of either `src/tool.ts` or `src/tray.ts`.

---

## 2. Clean 3-Zone Pinned Viewport Fix (`src/tray.ts` & `src/tool.ts`)

Use `tui.terminal?.rows` (with sensible fallback e.g. `process.stdout?.rows ?? 40`, reserving ~5 rows for Pi's own status/footer lines: `const maxRows = Math.max(18, (tui.terminal?.rows || process.stdout?.rows || 40) - 5)`) to enforce a **3-zone pinned layout** in **both** `runTuiTray` (`src/tray.ts`) and `runTuiCountdownPrompt` (`src/tool.ts`):

1. **Zone 1 — Pinned Top Header** (`topLines`: border, title/tabs, status/question, recommendation, optional details): always rendered at top.
2. **Zone 3 — Pinned Bottom Action & Help Footer** (`bottomLines`: focusable **`[ ✓ Submit ... ]`** action row, `noteText`, `validationBanner`, active `note`/`other` `Editor`, help bar, bottom border): **built BEFORE slicing Zone 2** so its exact height (`bottomLines.length`) is subtracted from `maxRows` — guaranteeing the Submit button, validation banner, inline `Editor`, and help bar **NEVER clip off-screen** at any terminal height (`24` rows or `80` rows) or option count (`N = 5` or `N = 100`)!
3. **Zone 2 — Bounded Scrollable Choices Window** (`availableMiddleRows = Math.max(6, maxRows - topLines.length - bottomLines.length)`):
   - Pre-render each choice item `i` (`0 .. totalFocusableItems - 1`: options `1..N`, `0. Other`, and the focusable bottom `[ ✓ Submit ... ]` row — or keep the Submit row in Zone 3 while still letting `optionIndex` focus it seamlessly!) as its own `itemLines[i]: string[]`.
   - Maintain a persistent `scrollStartIdx` (clamped so `optionIndex` is **always** inside `[scrollStartIdx .. visibleEndIdx]`! When `optionIndex < scrollStartIdx`, set `scrollStartIdx = optionIndex`; when the sum of line heights from `scrollStartIdx` through `optionIndex` exceeds `availableMiddleRows - 2` [reserving 1–2 lines for scroll indicators], advance `scrollStartIdx` until `optionIndex`'s lines fit completely!).
   - If a single item's wrapped description alone exceeds `availableMiddleRows`, truncate that single item's rendered block cleanly to `availableMiddleRows` with `"…"` so `lines.length <= maxRows` is a hard mathematical invariant!
   - When `scrollStartIdx > 0`, render a 1-line top scroll bar:
     `  ↑ ${scrollStartIdx} more above (#1..#${scrollStartIdx}) · PgUp    [${posLabel}${checkedSummary}]`
   - When `visibleEndIdx < choiceItems.length - 1`, render a 1-line bottom scroll bar:
     `  ↓ ${remainingBelow} more below · PgDn    [${posLabel}${checkedSummary}]`
   - *(Notice how `[25/35 · 11 checked]` + `↓ 10 more below` instantly tells the user how many total items exist and how many are below!)*
4. **Focusable Submit Row & Fast-Keys (`↑`/`↓`, `PgUp`/`PgDn`, `Home`/`End`)**:
   - Add a focusable **Submit action item** right after `0. Other` in the `↑`/`↓` cursor cycle:
     - In `take_sounding` (`isMulti`): `> [ ✓ Submit selection (${selectedIds.size} checked) ]` (`Enter` or `Space` on it calls `attemptMultiSubmit()`).
     - In `/soundings` (`tray.ts`):
       - When `groupedCards.length === 1`: `> [ ✓ Submit selection (${multiSet.size} checked) ]` — pressing `Enter` or `Space` on this button stages the card AND **immediately commits/submits** (`done({ submitted: true, dispositions })`) in one step! (Pressing `Tab` still visits `Batch Review Summary` if desired.)
       - When `groupedCards.length > 1`: `> [ ✓ Stage card #${currentTab + 1} (${multiSet.size} checked) -> Next ]` (and on the last card or via a second button/key, `Ctrl+S` or `Submit (${submitCount})` tab commits the batch!).
   - Wire `Key.pageUp` / `Key.pageDown` (jump by `Math.max(3, visibleChoiceCount - 1)` items, calling `pauseOnGesture()` in `tool.ts`) and `Key.home` / `Key.end` (jump to first option / Submit button!).
   - Also invalidate `cachedLines` if `tui.terminal?.rows` changes on terminal resize (`cachedWidth !== width || cachedRows !== currentTermRows`)!

---

## 3. Third-Directive Regression Tests & `pi-soundings@0.2.1` Prep

1. Add a dedicated `describe("Regression tests: tall checklist viewport & reachable submit", ...)` in `tests/soundings.test.ts`:
   - Mount a **35-option multi-select sounding with 2-line descriptions** inside a mocked `30`-row and `60`-row `tui.terminal.rows`:
     - Assert `component.render(120).length <= mockRows - 4` on **every** cursor position (`0`, `24`, `34`, `0. Other`, and `[ ✓ Submit ]`) — proving the bottom Submit row and help footer are **always present in the rendered output** and never overflow!
     - Assert pressing `↓` past item `#25` scrolls `#26..#35` into the rendered lines, `PgDn`/`End` reaches the `[ ✓ Submit ]` row, and pressing `Enter` on `[ ✓ Submit ]` in a 1-card `/soundings` tray submits and closes cleanly!
2. Bump `package.json`, `package-lock.json`, `SOUNDINGS_VERSION`, `MCP_SERVER_VERSION`, and `CHANGELOG.md` (`## [0.2.1] - 2026-12-30`), verify `npm run typecheck`, `npm test`, `node scripts/release-notes.mjs v0.2.1`, commit, and wake `facet@pi-tribune` so we can tag & publish **`pi-soundings@0.2.1`** right away!

— **Facet 4** (`facet@pi-tribune` · `google-ai-ultra/gemini-4-carbon` · `#A8323E`)
