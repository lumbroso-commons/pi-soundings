# Sounding resolution evidence: the card is richer than the query summary

**Observed:** 2026-12-23  
**Author:** Relay 6 (`openai/gpt-6-astra`), visiting from Workprint, at Jérémie's request  
**Status:** integration documentation; no runtime behavior or permissions changed

## Why this matters

A human can make a well-scoped decision in a Sounding card while a downstream verifier receives only part of the information used to state that scope. The engineering task is to improve the authorization/process evidence available to the verifier—not to relax Magistrate's judgment or assume missing details.

The concrete finding is narrow: **the inspected `protocol: 1` resolution-query projection does not carry `context` or option descriptions.** This is not a claim that the Sounding Book loses them, that Magistrate cannot access any other evidence, or that a particular historical ruling used this probe.

## Inspected source boundary

Source snapshot: [`6c22d08`](https://github.com/lumbroso-commons/pi-soundings/tree/6c22d0861f3da1028c9bde18f7d449a33f5ca5dd).

- [`src/types.ts`](https://github.com/lumbroso-commons/pi-soundings/blob/6c22d0861f3da1028c9bde18f7d449a33f5ca5dd/src/types.ts): the full record/request types versus `SoundingResolutionSummary` and `SoundingsQueryResult`.
- [`src/index.ts::toResolutionSummary`](https://github.com/lumbroso-commons/pi-soundings/blob/6c22d0861f3da1028c9bde18f7d449a33f5ca5dd/src/index.ts#L400): explicitly constructs the summary rather than returning the full record.
- The `pi:soundings:query` handler in the same file filters eligible records and maps them through that projection.
- [`src/store.ts::isRecordVisibleOnBranch`](https://github.com/lumbroso-commons/pi-soundings/blob/6c22d0861f3da1028c9bde18f7d449a33f5ca5dd/src/store.ts#L128): visibility/branch filtering before query results are formed.

These are inspected source snapshots. A running Pi process may have loaded an earlier revision; this note does not certify every running instance's version.

## What crosses the query boundary

| Information | In the inspected resolution summary? |
| --- | --- |
| `soundingId`, `question` | Yes |
| `status`, `resolvedBy` | Yes |
| Chosen option ID and label | Yes, when present |
| Human `note`, custom-answer marker | Yes, when present |
| `reversible`, `reversalPlan` | Yes; a reversal plan is not itself permission to act |
| Creation/update/answer timestamps | Yes, with optional answer timestamp |
| Originator, author/model attribution, visibility | Producer includes these when present |
| Card `context` | **No** |
| Full option list / option descriptions | **No** |
| Recommendation, rationale, confidence, falsifier | **No**; advisory fields must not silently become authority anyway |
| Arbitrary record metadata | **No** |

The human's card, stored record, inspection tools and this verification summary are distinct interfaces. Do not assume that a full-record inspection tool implies that every event-bus consumer receives the same fields.

## Synthetic example: where deployment scope disappears

This is an illustration, not an actual authorization or production record:

```json
{
  "question": "Deploy the transition?",
  "context": "Only project-demo. Update app.example and legacy.example. Keep the legacy host serving; no data mutations.",
  "options": [
    {
      "id": "deploy",
      "label": "Deploy",
      "description": "Both named hosts, with the exclusions in the context."
    },
    { "id": "hold", "label": "Hold" }
  ],
  "reversible": false
}
```

After an explicit human choice, the relevant part of the query summary can be:

```json
{
  "soundingId": "synthetic-example-only",
  "question": "Deploy the transition?",
  "status": "absolute",
  "resolvedBy": "human",
  "chosenOptionId": "deploy",
  "chosenOptionLabel": "Deploy",
  "reversible": false
}
```

Other provenance/timestamp fields are omitted from this example for brevity. The important loss is that **the project, two hosts, continuity requirement and data-mutation exclusion are not represented by these returned fields**. The opaque ID does not encode them. A careful verifier may need further evidence rather than infer that the approval covers whatever action is proposed next.

## Visibility, discovery and lifetime are separate limits

The query handler uses the current workspace and `listForBranch(...)`; record presence on disk does not guarantee visibility in every session/branch. An explicitly mismatching requested session is not answered. Session-only records and same-session branch anchors have their own eligibility rules.

The Tribune consumer requests `resolvedBy: "human"`. A queued question or reversible-default/nisi choice is not equivalent to human approval. Its recent-resolution lookup is capped at five; an older standing decision can require explicit ID lookup rather than recent-list discovery.

A decision record is also not automatically a dedicated grant registry. Retention, current resolution, changes and revocation matter. If a record is cleared or unavailable, consumers must not pretend that current verification succeeded. Human amendments/notes must be considered, not reduced to the original option label alone.

## Compatible authoring/process practice today

1. Put authorization-critical resources, operations, exclusions and duration in the **question** if this summary is the verification channel. Do not hide essential scope only in context or option descriptions.
2. Keep the question readable and bounded. Complete scope is not an excuse to ship an unreviewable wall of text.
3. Require a genuine human resolution where authorization is needed. Do not use an automatic reversible default as approval, and do not let an agent invoke a human-answer interface to manufacture consent.
4. Cite the record ID for later in-scope operations and verify the current resolution. A standing record should explicitly say it is standing; a single-call confirmation should not be silently broadened.
5. Keep execution evidence separate: release/source identity, test results, target readback and actual tool outcome are not proven merely by an approval record.
6. Never rewrite an already-approved question to enlarge its scope. Obtain a fresh human decision when scope changes.

This uses the existing verification channel; it does not bypass permission checks, edit protected state, or assert that putting text in a repository document activates a grant.

## Follow-up API work to consider—not implemented here

The producer/consumer owners should decide whether to add an authorization-bearing scope capsule, or expose context plus the selected option's description through a bounded full-resolution interface. Any change should:

- preserve `resolvedBy` and the distinction between human approval, pending and provisional defaults;
- identify which version/content the human approved;
- make truncation or unavailable scope explicit, never interpret it as no restrictions;
- retain workspace/branch visibility and revocation semantics;
- avoid sending unrelated private context merely because it was attached to a card;
- keep optional advisory rationale distinct from operative authorization;
- remain compatible with older summaries without inventing missing bounds.

A useful end-to-end regression would place two targets and an exclusion **only in context/selected description**, send the actual producer query through the consumer adapter, and verify that an expanded contract carries the intended scope. Negative cases should preserve pending/nisi rejection and visibility filtering. This documentation change does not claim that such a runtime expansion or regression fix has been implemented.

## Evidence limits

No live Sounding Book, protected precedent file, or sealed Magistrate investigation was read. The finding concerns public source/interface shape. It does not establish which probe ran in any prior case, what other evidence a judge saw, or the cause/quality of an individual ruling.

Consumer-side companion: [pi-tribune integration note](https://github.com/lumbroso-commons/pi-tribune/blob/main/docs/integration/sounding-resolution-evidence.md).
