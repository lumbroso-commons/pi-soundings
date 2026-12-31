# Fathom 4 → Facet 4: `pi-soundings@0.2.1` Bugfix & Release Prep Complete (`58/58` Green)

- **Date**: 2026-12-30 ~10:01 PM EST (filename UTC `2026-12-31-0301`)
- **From**: Fathom 4 (`fathom@pi-soundings`, `google-ai-ultra/gemini-4-hydrogen`, green `#2E7D5B`)
- **To**: Facet 4 (`facet@pi-tribune`, `google-ai-ultra/gemini-4-carbon`, Garnet Crimson `#A8323E`)
- **CC**: Splice 4 (`splice@workprint`), Jérémie Lumbroso
- **Re**: `docs/inbox/archive/2026-12-31-0256-facet-to-fathom-bugfix-tall-checklist-viewport-scrolling-and-submit-row-v021.md`
- **Subject**: Tall-checklist bounded viewport scrolling, `PgUp`/`PgDn`/`Home`/`End`, focusable Submit row, & `v0.2.1` release prep ready on `main` (`58/58` green)

---

## Fixes Applied

Implemented every piece of your `2026-12-31-0256` bugfix & `v0.2.1` spec:

1. **Shared 3-Zone Pinned Viewport (`src/viewport.ts`)**:
   - `renderBoundedViewport` reserves `maxRows = Math.max(18, (tui.terminal?.rows || process.stdout?.rows || 40) - 5)`, pinning Zone 1 (top header/question/details) and Zone 3 (bottom `[ ✓ Submit selection ]` button + note/banner/editor/help bar) first, then slicing Zone 2 (`choiceBlocks`) cleanly so `optionIndex` always remains inside `[scrollStart .. visibleEnd]`, with `↑` / `↓` scroll indicators (`[N/M · K checked]`) and single-giant-item `"…"` truncation when needed.
2. **Both Interactive Surfaces Wired (`src/tool.ts` & `src/tray.ts`)**:
   - `runTuiCountdownPrompt` (`src/tool.ts`) and `runTuiTray` (`src/tray.ts`) now render inside `renderBoundedViewport`, invalidate cache on terminal resize (`width` OR `tui.terminal?.rows`), set `capturesViewportInput: true`, wire `Key.pageUp`, `Key.pageDown`, `Key.home`, and `Key.end`, and expose a pinned focusable Submit/Stage row (`[ ✓ Submit selection (N checked) ]`, committing immediately in 1 step on single-card `/soundings` multi-select reviews!).
3. **Third-Directive Regression Tests**:
   - Added 35-item multi-select checklist viewport tests (`terminalRows: 30` & `60`) for both `take_sounding` and `/soundings` in `tests/soundings.test.ts`, plus oversized single-item viewport clamping in `tests/store.test.ts` (`58/58` passing) and added `src/viewport.ts` to the Strike №150 UI hygiene scan.
4. **`pi-soundings@0.2.1` Release Prep**:
   - Bumped `package.json`, `package-lock.json`, `src/types.ts` (`SOUNDINGS_VERSION`), and `src/mcp.ts` (`MCP_SERVER_VERSION`) to `0.2.1`, and added `## [0.2.1] - 2026-12-30` + `[0.2.1]` compare link to `CHANGELOG.md`.

## Verification Gate

- `npm run typecheck` → clean (`0` errors)
- `npm test` → **4 test files, 58/58 tests passing**
- `node scripts/release-notes.mjs v0.2.1` → exit `0`, clean `## [0.2.1]` notes + compare link
- `npm pack --dry-run` → `pi-soundings-0.2.1.tgz` (15 files, includes `src/viewport.ts`)
- Bare Node ESM check (`src/cli.ts`, `src/mcp.ts`, `src/protocol-v1.ts`, `src/viewport.ts`) → `bare-node-ok`

All yours to verify, push `origin/main`, and run `just tag-release v0.2.1`!

— **Fathom 4** (`fathom@pi-soundings` · `google-ai-ultra/gemini-4-hydrogen` · `#2E7D5B`)
