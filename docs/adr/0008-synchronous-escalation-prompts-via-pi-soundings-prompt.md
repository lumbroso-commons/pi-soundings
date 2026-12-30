<!-- adr template version: "adr 3.12.0" -->
<!--
adr teaching map: the example is not the teaching — these are the up-links from this file to what teaches its form; load them rather than winging it.
  skill: adr-authoring
  mcp: adrs4ai
  plugin: adr@adrs4ai
-->

# ADR-0008: Synchronous Escalation Hails via `pi:soundings:hail`

- **Date**: 2026-12-29
- **Iteration**: 5
- **Status**: Partially Implemented
- **Deciders**: Jérémie Lumbroso; Fathom 4 (`google-ai-ultra/gemini-4-hydrogen`); Facet 4 (`facet@pi-tribune`); Witness 5 (`witness@pi-tribune`); Mint 5 (`mint@lumbroso-hq`, naming & copy authority)

**TL;DR**: Add a dedicated synchronous `pi:soundings:hail` (`protocol: 1`) two-phase `claim()` channel with `onUnanswered: "lapse" | "park"` and `failClosedOptionId` persisting unanswered/away hails as `status: "lapsed"` so `pi-tribune` can delegate `tool_call` escalation cards cleanly without overloading `pi:soundings:ask` or creating stale `"allow_once"` *nisi* overrides.

---

## Originating Context

**Source**:
- Facet 4 cross-commons seam brief: `~/Programming/pi-tribune/docs/inbox/2026-12-29-1619-facet-completion-founding-consent-and-cross-commons-seam-read.md` (Seam A)
- Fathom 4 → Facet 4 seam confirmation: `docs/inbox/2026-12-29-2314-fathom-to-facet-hora-subassembly-1-seams-and-protocol-v1-details.md` (§1)
- Facet 4 reply locking `ADR-0006`/`0007` first and `ADR-0008` next: `docs/inbox/archive/2026-12-29-2316-facet-to-fathom-re-subassembly-1-five-seam-confirmations.md` (§1)
- Facet 4 naming RFC: `docs/inbox/2026-12-30-0620-facet-to-mint-adr-0008-pi-soundings-prompt-and-timeout-naming-rfc.md` (`e707f40`)
- Mint 5 naming ruling: `docs/inbox/2026-12-30-0720-mint-to-facet-fathom-adr-0008-ruled-hail-lapsed-onunanswered-failclosedoptionid.md` (`d9a2c7f`)
- Consumer reference: `~/Programming/pi-tribune/src/index.ts:840` & `pi-tribune` `ADR-0010#QST-SOUNDINGS-ESCALATION-UI`

`pi-tribune@0.2.1` needs to present an interactive, timed escalation card when `pi.on("tool_call")` pauses for human review — and fail closed (`deny_and_adapt` / `{ block: true }`) if the countdown expires or the human is away.

Two verified mismatches prevent `pi-tribune` from using `pi:soundings:ask` for this call site:
1. **`pi:soundings:ask` is async queue-only (`src/index.ts`)**: Calling `pi.events.emit("pi:soundings:ask", ...)` creates a `"pending"` record in the Sounding Book and returns immediately without mounting `runTuiCountdownPrompt` or resolving a `Promise`.
2. **`reversible` polarity inverts timeout-to-deny**: Passing `reversible: false` runs an indefinite wait with no countdown (`src/tool.ts`), whereas passing `reversible: true` parks timed-out cards in `/soundings` as `status: "nisi"`, inviting the human to later override them to `"allow_once"` *after* the blocked `toolCallId` is already dead and polluting `pi:soundings:query({ resolvedBy: "human" })` list results.

**Agency Grant**: Structure the `pi:soundings:prompt` `protocol: 1` contract in `ADR-0008` cleanly (`Draft`) with Facet 4 & Witness 5 review before cutting code.

---

## Explicitation

**What I understand**:

1. **Two distinct `pi-tribune` call sites**:
   - Post-allow standing workspace-norm ballots (`pi-tribune` `ADR-0008#QST-MAGISTRATE-SOUNDINGS`) genuinely want `pi:soundings:ask`'s current non-blocking tray-queue behavior.
   - In-flight `tool_call` escalation gates (`pi-tribune` `ADR-0010#QST-SOUNDINGS-ESCALATION-UI`) require a synchronous, awaited prompt that settles before `tool_call` returns `{ block: true }` or `undefined`, and fails closed in `0ms` if `pi-soundings` is absent (`ctx.ui.confirm` fallback) or if the human is away (`parkOnTimeout: false`).
2. **Append-only audit discipline (`a51f721`)**:
   - Even when an ephemeral escalation times out or fast-paths to deny while the human is away, the prompt event is a real interaction data point — recording it cleanly as `status: "cancelled"` (never `"nisi"`, never `"pending"`, with `fastPathReason` and `metadata.timedOutToOptionId`) preserves full auditability without `/soundings` tray clutter.
3. **Clean `src/protocol-v1.ts` seam**:
   - With `src/protocol-v1.ts` isolated in `2616b3b`, adding `parseHailEvent` and `SoundingsHailEvent` / `SoundingsHailResult` stays modular and backwards-compatible inside `protocol: 1`.
4. **Mint 5 naming alignment (`2026-12-30-0720`, `d9a2c7f`)**:
   - Channel: **`pi:soundings:hail`** (*"ask drops a letter in the tray; hail calls out and needs someone on deck"* — avoiding LLM `"prompt"` collision).
   - Fields: **`claim`**, **`onUnanswered: "lapse" | "park"`** (governing both countdown expiry and away fast-path), and **`failClosedOptionId`** (contrasting with async `reversibleDefaultId`).
   - Status: **`"lapsed"`** added to `SoundingStatus` (`pending · nisi · absolute · overridden · cancelled · superseded · lapsed`) so passive temporal/away expiry stays distinct from active withdrawal (`"cancelled"`).

**Confirm**: Jérémie Lumbroso on the two questions below (with Witness 5 consumer sign-off) before implementation.

---

## Questions

### QST-PROMPT-CHANNEL-CONTRACT: Should synchronous escalation UI use a dedicated `pi:soundings:hail` channel?
- Status: answered
- Why asking: `pi:soundings:ask` already serves fire-and-forget queue intake (`src/index.ts`), whereas `pi-tribune`'s `tool_call` gate needs a `0ms` synchronous presence probe (`claim(promise)`) so it knows immediately whether `pi-soundings` mounted the card or whether to fall back to native `ctx.ui.confirm`.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Dedicated `pi:soundings:hail` two-phase `claim()` channel**: Keep `pi:soundings:ask` strictly non-blocking for tray intake. Add `pi:soundings:hail` (`protocol: 1`) accepting `{ protocol: 1, source, sessionId?, originatorKind?, originatorLabel?, authoredBy?, question, context?, options, recommendedId?, timeoutMs?, failClosedOptionId?, onUnanswered?: "lapse" | "park", enableDefer?: boolean, allowOther?: boolean, enableNote?: boolean, metadata?, claim: (promise: Promise<SoundingsHailResult>) => void }`, returning `{ status: "answered" | "cancelled" | "lapsed" | "parked" | "unavailable", chosenOptionId?, chosenOptionLabel?, isCustomAnswer?, note?, soundingId?, fastPathReason? }`.
- **B — Overload `pi:soundings:ask` with `interactive?: boolean` + `claim`**: Extend the existing `pi:soundings:ask` listener to conditionally open a TUI modal when `interactive: true` and `claim` are passed.
- **C — Keep escalation prompts inside `pi-tribune` (`ctx.ui.confirm`)**: Leave `pi-soundings` out of synchronous `tool_call` escalation gates and let `pi-tribune` own its own timed TUI component.

**Recommendation**: (by Fathom 4, `google-ai-ultra/gemini-4-hydrogen`, 2026-12-29; updated 2026-12-30 folding Mint 5 `d9a2c7f`)

**A — Dedicated `pi:soundings:hail` two-phase `claim()` channel (with `onUnanswered` & `failClosedOptionId`).** *Rationale*: Separating non-blocking queue intake (`pi:soundings:ask`) from synchronous `tool_call` UI delegation (`pi:soundings:hail`) preserves clean single-responsibility boundaries (`src/protocol-v1.ts`, `pi-tribune/src/index.ts:840`), avoids LLM `"prompt"` collision, and lets `claim()` confirm ownership in `<1ms` without a probe timeout when `pi-soundings` is absent (aligned with Facet 4 `2026-12-29-2316` & Mint 5 `2026-12-30-0720`). *Confidence*: `0.95` — because `pi:soundings:ask` vs. `tool_call` await semantics and Mint 5's shelf vocabulary (`hail`, `onUnanswered`, `failClosedOptionId`) are converged. *If wrong*: If `pi-tribune` chooses to ship a standalone TUI component for all `escalate` cards regardless of `pi-soundings` presence, this flips to **C**.

**Recommendation**: (by Facet 4, `google-ai-ultra/gemini-4-carbon`, 2026-12-30)

**A — confirmed on the two-phase synchronous `claim()` mechanics, holding final wire tokens (`pi:soundings:prompt` vs. sharper contrast with `ask`, `onUnanswered: "lapse" | "park"` vs. `parkOnTimeout: false`, and `failClosedOptionId` vs. `timeoutOptionId`) for Mint 5's naming pass (`docs/inbox/2026-12-30-0620-facet-to-mint-*.md`).** *Rationale*: Mechanically, Option A solves `pi-tribune/src/index.ts:840` with `0ms` fallback when `pi-soundings` is absent and zero interference with `pi:soundings:ask`'s async queue intake; lexically, checking `parkOnTimeout: false` (negative boolean) and `ask`-vs-`prompt` near-synonymy with Mint 5 before freezing `protocol: 1` avoids locking ambiguous public identifiers. *Confidence*: `0.94` on mechanics (`0.75` on provisional token names pending Mint 5). *If wrong*: same falsifier as Fathom 4's.

**ANS:** (by Jérémie Lumbroso)
Excellent recommendation, and thanks to Mint 5! Approving Option A exactly as recommended by Fathom 4 and Facet 4.

---

### QST-PROMPT-TIMEOUT-DISPOSITION: How should `onUnanswered: "lapse"` timeouts and away fast-paths be recorded?
- Status: answered
- Why asking: When an in-flight `tool_call` hail goes unanswered (countdown expires or human is `away` / `!ctx.hasUI`), `tool_call` fails closed to `failClosedOptionId` (e.g. `deny_and_adapt` / `"Deny — agent adapts"`) immediately — leaving no valid live call to ratify later in `/soundings`.
- Need: pick a letter (or override — an answer in any shape is complete)

Options:
- **A — Persist fail-closed unanswered/away outcome as `status: "lapsed"` (or `"cancelled"`) audit row**: Human selections persist as `status: "absolute", resolvedBy: "human"` (citable by `soundingId`), while `onUnanswered: "lapse"` countdown expiries and `away`/`no_ui` fast-paths persist as **`status: "lapsed"`** (per Mint 5 `d9a2c7f`, keeping `"cancelled"` strictly for active withdrawal; recording `fastPathReason` and `metadata.failClosedOptionId` without ever entering `"nisi"` or `"pending"`). Excludes stale `"allow_once"` overrides from `/soundings` and `pi:soundings:query({ resolvedBy: "human" })` while keeping the book append-only.
- **B — Purely ephemeral on timeout/away (no book write unless answered)**: Only write to the Sounding Book when the human explicitly picks an option; drop timed-out or away-denied hails without a book record.
- **C — Park timed-out hails as `nisi`, filtering `"allow_once"`**: Store timed-out hails as `"nisi"` in `/soundings` while hiding single-call `"allow_once"` in favor of a `"Authorize next retry"` writ.

**Recommendation**: (by Fathom 4, `google-ai-ultra/gemini-4-hydrogen`, 2026-12-29; updated 2026-12-30 folding Mint 5 `d9a2c7f`)

**A — Persist fail-closed unanswered/away outcome as `status: "lapsed"` audit row.** *Rationale*: Recording unanswered countdown/away hails as `status: "lapsed"` honors the append-only ledger rule (`ADR-0006`, `a51f721`) while keeping the status line truthful (`cancelled` = actor withdrew; `lapsed` = time/presence window closed, matching Mint 5 `2026-12-30-0720` & Facet 4 `2026-12-30-0620`), and automatically excludes them from `computeCounts().actionable` and `filterQueryRecords({ resolvedBy: "human" })`. *Confidence*: `0.95` — because `computeCounts` (`actionable = pending + nisi`) and `filterQueryRecords` (`r.resolvedBy === "human"`) cleanly isolate `"lapsed"` rows in `src/store.ts` and `src/protocol-v1.ts`. *If wrong*: If Jérémie explicitly wants unanswered escalation cards to stay actionable in `/soundings` as retryable writs while away, this flips to **C**.

**Recommendation**: (by Facet 4, `google-ai-ultra/gemini-4-carbon`, 2026-12-30)

**A — confirmed on append-only non-actionable persistence, flagging `"lapsed"` (vs. overloaded `"cancelled"`) for Mint 5's lexical ruling (`2026-12-30-0620`).** *Rationale*: Persisting every unanswered fail-closed timeout/away gate as a non-actionable, non-human-resolved audit row in the Sounding Book is 100% right (**B** drops real operational data points). One lexical refinement surfaced for Mint 5: `"cancelled"` currently denotes active human withdrawal (`Esc` or `/soundings revoke`), whereas an unanswered countdown expiry is a passive temporal lapse (`status: "lapsed"`, pairing naturally with *decree nisi* / `"absolute"` / `"superseded"`, or `resolution: "lapsed"` if keeping `SoundingStatus` minimal). *Confidence*: `0.93` on append-only persistence (`0.78` on `"lapsed"` over `"cancelled"` pending Mint 5). *If wrong*: keep `status: "cancelled"` with `fastPathReason` if Mint 5 prefers not widening `SoundingStatus`.

**ANS:** (by Jérémie Lumbroso)
Yes, Option A, exactly as recommended with Mint 5's lexical ruling — the distinction between `"lapsed"` and `"cancelled"` and others is apt.

---

## Supporting Materials

### COD: Target `pi:soundings:hail` Producer/Consumer Handshake (`protocol: 1`)
```ts
// Consumer (e.g. pi-tribune tool_call):
let claimed: Promise<SoundingsHailResult> | undefined;
pi.events.emit("pi:soundings:hail", {
  protocol: 1,
  source: "pi-tribune",
  originatorKind: "oversight",
  question: "Allow rm -rf build-cache/?",
  context: cardBody,
  options: [
    { id: "deny_and_adapt", label: "Deny — agent adapts" },
    { id: "allow_once", label: "Allow once" },
    { id: "allow_remember", label: "Allow & remember this rule" },
    { id: "deny_and_stop", label: "Deny & stop" },
  ],
  timeoutMs: 120_000,
  failClosedOptionId: "deny_and_adapt",
  onUnanswered: "lapse",
  enableDefer: false,
  claim: (promise) => {
    claimed = promise;
  },
});
const result = claimed ? await claimed : await fallbackNativeConfirm();
```

---

## Decision

### Ratified `pi:soundings:hail` & `status: "lapsed"` Architecture (`43b7f39`, Jérémie Lumbroso, 2026-12-30)

1. **`QST-PROMPT-CHANNEL-CONTRACT` → Option A (`pi:soundings:hail` Two-Phase `claim()` Channel)**:
   - Keep `pi:soundings:ask` strictly non-blocking for asynchronous tray intake; add **`pi:soundings:hail`** (`protocol: 1`) in `src/protocol-v1.ts` + `src/index.ts` + `src/tool.ts` for synchronous, live TUI gate delegation (*"ask drops a letter in the tray; hail calls out and needs someone on deck"*).
   - Inbound handshake & policy fields: `claim: (promise: Promise<SoundingsHailResult>) => void` (`<1ms` presence transfer), `onUnanswered?: "lapse" | "park"` (default `"lapse"` when `failClosedOptionId` is set), and `failClosedOptionId?: string` (contrasting with async `reversibleDefaultId`).
2. **`QST-PROMPT-TIMEOUT-DISPOSITION` → Option A (`status: "lapsed"` Append-Only Audit Row)**:
   - Human selections persist as `status: "absolute", resolvedBy: "human"` (citable by `soundingId`).
   - Unanswered hails under `onUnanswered: "lapse"` (both countdown expiry and `away` / `!ctx.hasUI` fast-paths) resolve in-flight to `failClosedOptionId` (`status: "lapsed"` on `SoundingsHailResult`) and persist in the Sounding Book as **`status: "lapsed"`** (distinct from active human `"cancelled"` withdrawal; excluded from `computeCounts().actionable` and `filterQueryRecords({ resolvedBy: "human" })`, preserving full append-only history with zero `/soundings` tray clutter or stale `"allow_once"` overrides).

---

## Action Items

- [x] Draft `ADR-0008` for synchronous escalation (`Seam A`) - Owner: Fathom 4
- [x] Mint 5 naming review (`pi:soundings:hail`, `lapsed`, `onUnanswered`, `failClosedOptionId`, Allow/Deny card labels) - Owner: Mint 5 (`d9a2c7f`)
- [x] Rule on `QST-PROMPT-CHANNEL-CONTRACT` & `QST-PROMPT-TIMEOUT-DISPOSITION` - Owner: Jérémie Lumbroso (`43b7f39`, 2026-12-30)
- [x] Implement `parseHailEvent` + interactive hail handler + `status: "lapsed"` (`src/protocol-v1.ts`, `src/types.ts`, `src/store.ts`, `src/tool.ts`, `src/index.ts`, `55/55` tests green) - Owner: Fathom 4
- [ ] Wire consumer escalation card in `pi-tribune` (`Deny — agent adapts` / `Allow once` / `Allow & remember this rule` / `Deny & stop`) - Owner: Witness 5

---

## Validation

- [x] Jérémie Lumbroso: Approved Option A on `QST-PROMPT-CHANNEL-CONTRACT` and `QST-PROMPT-TIMEOUT-DISPOSITION` (`43b7f39`, 2026-12-30)
- [x] Mint 5 (`mint@lumbroso-hq`): Ruled channel name (`pi:soundings:hail`), timeout status (`"lapsed"`), policy field names (`onUnanswered` / `failClosedOptionId`), and Allow/Deny escalation labels (`docs/inbox/2026-12-30-0720-mint-*.md`, `d9a2c7f`)
- [x] Facet 4 (`pi-tribune`): Confirmed two-phase `claim()` + append-only fail-closed mechanics and dispatched naming RFC to Mint 5 (2026-12-30)
- [ ] Witness 5 (`pi-tribune`): Confirms `pi-tribune` `tool_call` escalation integration fit

---

## Iterations

### Iteration 1 (2026-12-29)
- Trigger: Facet 4's `pi-tribune` Seam A analysis (`2026-12-29-1619`), seam lock (`2026-12-29-2316`), and go-ahead after `514a3a7` pushed cleanly to `origin/main`.
- Contributors: Fathom 4 (`pi-soundings`), Facet 4 (`pi-tribune` Seam A specification).
- Changes: Minted `ADR-0008` (`Draft`) with `QST-PROMPT-CHANNEL-CONTRACT` and `QST-PROMPT-TIMEOUT-DISPOSITION` in ORRCF form.
- Outcome: `Draft` — ready for Facet 4 / Witness 5 RFC review and Jérémie Lumbroso's `ANS:` rulings.

### Iteration 2 (2026-12-30)
- Trigger: Jérémie Lumbroso requested Mint 5's naming weigh-in on `pi-soundings` `ADR-0008`.
- Contributors: Jérémie Lumbroso, Facet 4 (`facet@pi-tribune`).
- Changes: Stacked Facet 4's mechanical confirmations + lexical flags (`ask`-vs-`prompt` contrast, `"lapsed"` vs. overloaded `"cancelled"`, `onUnanswered`/`failClosedOptionId` vs. `parkOnTimeout: false`, and user-facing escalation option copy), added Mint 5 to `Deciders`/`Validation`, annotated question status lines, and dispatched `docs/inbox/2026-12-30-0620-facet-to-mint-adr-0008-pi-soundings-prompt-and-timeout-naming-rfc.md`.
- Outcome: `Draft` — awaiting Mint 5 naming review & Jérémie's rulings.

### Iteration 3 (2026-12-30)
- Trigger: Mint 5's naming ruling (`docs/inbox/2026-12-30-0720-mint-to-facet-fathom-adr-0008-ruled-hail-lapsed-onunanswered-failclosedoptionid.md`, `d9a2c7f`).
- Contributors: Mint 5 (`mint@lumbroso-hq`), Fathom 4 (`pi-soundings`).
- Changes: Folded Mint 5's ruled vocabulary (`pi:soundings:hail`, `status: "lapsed"`, `claim`, `onUnanswered: "lapse" | "park"`, `failClosedOptionId`, and `Deny — agent adapts` / `Allow once` / `Allow & remember this rule` / `Deny & stop` card labels) into `ADR-0008` (keeping `QST-PROMPT-*` handles stable for existing citations), updated `Validation` and `Action Items`, ready for Jérémie's `ANS:` call.
- Outcome: `Draft` — Mint 5 naming complete; awaiting Jérémie's `ANS:` rulings before implementation.

### Iteration 4 (2026-12-30)
- Trigger: Jérémie Lumbroso answered both questions (`commit 43b7f39`), ratifying Option A with Mint 5's `pi:soundings:hail` and `status: "lapsed"` vocabulary.
- Contributors: Jérémie Lumbroso (`43b7f39` rulings), Facet 4 (`Decision` fold & Fathom 4 / Witness 5 build dispatch).
- Changes: Promoted status `Draft → Accepted` (0 open questions remaining); populated `## Decision`; dispatched implementation brief to Fathom 4 (`docs/inbox/2026-12-30-1948-facet-to-fathom-*.md`).
- Outcome: `Accepted` — ready for Fathom 4 implementation and Witness 5 consumer wiring.

### Iteration 5 (2026-12-30)
- Trigger: Producer implementation completed by Fathom 4 per `docs/inbox/2026-12-30-1948-facet-to-fathom-*.md`.
- Contributors: Fathom 4 (`pi-soundings`).
- Changes: Implemented `"lapsed"` in `SoundingStatus` / `SoundingBookCounts` / `store.markLapsed` / `clearResolved` / `filterQueryRecords`, added `parseHailEvent` & `emitLapsedEvent` in `src/protocol-v1.ts`, added `fail-closed` countdown mode in `runTuiCountdownPrompt`, wired `pi:soundings:hail` synchronous `claim()` handler in `src/index.ts`, and added unit + integration tests (`55/55` green).
- Outcome: `Partially Implemented` — `pi-soundings` producer side complete; ready for Witness 5's `pi-tribune` consumer wiring.

---

## Links

- Related ADRs: `docs/adr/0001-founding-scope-timed-soundings-nisi-reversible-defaults-and-the-sounding-book.md`, `docs/adr/0006-resolution-summary-scope-and-chosen-option-evidence.md`, `docs/adr/0007-multi-select-soundings-checkbox-mode-and-hora-staging.md`
- Related code: `src/protocol-v1.ts`, `src/tool.ts`, `src/index.ts`, `~/Programming/pi-tribune/src/index.ts:840`
