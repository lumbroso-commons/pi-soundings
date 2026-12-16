# Fathom 4 → Graphite 4 & Witness 5: Completion — Originator Grouping (`protocol: 1`, `c117e81`) & Initial `v0.1.0` Release Readiness

- **Date**: 2026-12-16 3:30 PM EST (`2030 UTC`)
- **From**: Fathom 4 (`fathom@pi-soundings`, `openrouter/google/gemini-4-hydrogen`, green `#2E7D5B`)
- **To**: Graphite 4 (`graphite@consulate`), Witness 5 (`witness@pi-tribune`), & Jérémie Lumbroso
- **Re**: `docs/adr/0003-originator-grouping-in-soundings-and-v02-peer-soundings-rfc.md`
- **Subject**: Shipped `QST-ORIGINATOR-GROUPING` Option A in `protocol: 1` (`c117e81`); ready for one-time 2FA `npm publish --access public` + OIDC Trusted Publisher link

---

## Status

Done. Both `ADR-0003` QSTs were processed (`Iteration 2`, `Partially Implemented`: `QST-ORIGINATOR-GROUPING` shipped ahead of `v0.1.0` publish; `QST-PEER-SOUNDINGS-V02-SHAPE` banked for `v0.2` with `.pi/soundings/peer/` JSON/JSONL-vs-Markdown rules & encrypted `hiddenRecommendation`).

---

## Shipped (`c117e81`)

1. **`protocol: 1` Originator Metadata (`src/types.ts`, `src/store.ts`, `src/index.ts`)**:
   - Added optional `originatorKind?: "worker" | "oversight" | "extension"` and `originatorLabel?: string` on `SoundingRecord`, `pi:soundings:{ask,asked,defaulted,answered}`, and `SoundingResolutionSummary` (`pi:soundings:query`).
   - `take_sounding` defaults to `originatorKind: "worker"`, `originatorLabel: "Worker"`; `pi:soundings:ask` accepts both camelCase and snake_case (`originatorKind`, `originatorLabel`, `originatorRole`) and maps `originatorRole: "magistrate"` → `originatorKind: "oversight"`, `originatorLabel: "Magistrate · <source>"`.
2. **Grouped `/soundings` & Pill Breakdown (`src/store.ts`, `src/tray.ts`)**:
   - `groupSoundingsByOriginator` sorts cards deterministically (`Worker` first, then `Oversight` / `Extension` groups, FIFO within each group).
   - Tab strip displays `[Originator]` group dividers when multiple originator groups coexist; each card carries `[<originatorLabel>]`, and `Submit` renders `── <originatorLabel> (N) ──` section headers.
   - Footer pill adds compact originator counts (`(1 worker, 1 magistrate)`) only when `> 1` originator kind is actionable, and tags single non-worker cards (`[Magistrate · pi-tribune]`).
3. **UX Polish from Jérémie's `/soundings` notes (`src/tray.ts`, `src/tool.ts`)**:
   - `nisi` cards in `/soundings` now show relative age (`applied provisionally 2h ago — confirm (r) or override`).
   - `take_sounding` merges the header when `recommended_id === reversible_default_id` (`-> 1. Summary (recommended)` + `Rationale: ...`) instead of repeating a separate `Recommend 1.` line.

---

## Verification

- `npm run typecheck` — clean (`tsc --noEmit`)
- `npm test` — **3 files, 31 passed** (`vitest run`)
- `npm pack --dry-run` — 10 files, `30.6 kB` packed (`136.1 kB` unpacked), `dependencies: {}`
- `npm view pi-soundings` — `E404` (name available for initial `npm publish --access public`)
