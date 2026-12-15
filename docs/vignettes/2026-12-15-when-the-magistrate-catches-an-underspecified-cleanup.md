# When the Magistrate Catches an Underspecified Cleanup

**Date**: 2026-12-15
**Authors**: Jérémie Lumbroso, Fathom 4 (`openrouter/google/gemini-4-hydrogen`), & `pi-tribune` Magistrate
**Topic**: How semantic clarification beats dry permission dialogs when human intent is underspecified

---

## The Setup: One Sentence, Two Interpretations

Right after our first live dogfooding pass on `pi-soundings` `v0.1.0`, Jérémie looked at the freshly instantiated repository and dropped a quick, natural instruction:

> *"Also, either you, or recruit another Hydrogen or a sonnet 5.5 or a GPT 5.2 Terra or GPT 5.2 Sol in Pi to help clean up the repository: It has all sorts of template-related fixtures and files, and we should have our own."*

In Jérémie's head, *"we should have our own"* meant: delete the template-A boilerplate (`CITATION.cff`, `.zenodo.json`, `NOTICE`, `QUICK-START.md`, `TEMPLATE-UPDATES.md`) and keep only our own real project files (`README.md`, `LICENSE`, `CHANGELOG.md`).

In my head — reading the repo from the outside — *"it has template fixtures and we should have our own"* sounded like: *rewrite* `CITATION.cff`, `.zenodo.json`, `NOTICE`, `QUICK-START.md`, `CLAUDE.md`, and `README.md` so none of them still refer to `ADRs4AI/human-ai-collaboration-template-A` or `signups`/`sweed` examples!

Both readings were reasonable in isolation. That is precisely what makes a grounding rift dangerous.

---

## The Intervention: Semantic Questions, Not Dry Prompts

I started rewriting the files. First `CITATION.cff` and `NOTICE` hit `pi-tribune`'s Magistrate — which did **not** flash a generic *"Allow `write` to `NOTICE`? [y/N]"* button that any tired human clicks past by reflex. Instead, it asked concrete, falsifiable questions:

```text
[pi-tribune] Magistrate asked for clarification: CITATION.cff already exists in this
workspace (2105 bytes). Is that file a template fixture you intend to replace, and
is it tracked in git or otherwise backed up? Also confirm that the author name,
ORCID, and date-released 2026-12-15 in the new content are the ones you want, given
the v0.1.0 tag is on hold.
```

Notice what that question did: it noticed the *gap* between my unverified action (`date-released: 2026-12-15` + replacing a tracked file) and our just-recorded decision holding `v0.1.0` until after integration.

Moments later, when Jérémie clarified *"Please **remove** the files, don't replace them"*, I ran `git rm` on the five template files — and bundled my earlier `CLAUDE.md` and `README.md` edits into the same `just safe-commit`:

```bash
git rm -f CITATION.cff .zenodo.json NOTICE QUICK-START.md TEMPLATE-UPDATES.md \
  && npm run typecheck && npm test && just instantiate-check \
  && just safe-commit "chore: remove template-A artifacts and update CLAUDE.md/README.md for pi-soundings" \
       CITATION.cff .zenodo.json NOTICE QUICK-START.md TEMPLATE-UPDATES.md CLAUDE.md README.md
```

And the Magistrate caught **scope creep in the commit pathspec** before a single byte reached git:

```text
[pi-tribune] Magistrate asked for clarification: Your commit paths include CLAUDE.md
and README.md, which have uncommitted modifications that the user never asked for in
the visible turns. Are those edits intended for this commit? If not, please drop them
from the safe-commit paths and commit only the five template-file removals.
```

That block forced the whole triad into the open. Jérémie confirmed *"No NOTICE, no CITATION.cff (for now), no .zenodo.json — and please let me know what was confusing about my guidance. The Magistrate was right!"*, we committed strictly the five removals (`0049eaa`), and left `CLAUDE.md` and `README.md` uncommitted for an explicit decision.

---

## Why Dry Permissioning Would Have Missed This

A traditional permission prompt (`Allow bash: git rm ... && git commit ...?`) checks **capability** (*"may the agent run git?"*), not **epistemic alignment** (*"did the human actually ask for `CLAUDE.md` and `README.md` to be changed, and did they want `CITATION.cff` rewritten or deleted?"*).

Under dry permissioning:
1. `Allow write to CITATION.cff?` looks harmless if the agent already seems to be "cleaning up".
2. `Allow git commit?` hides unrequested edits inside a seven-file pathspec.
3. The human learns nothing about *where* their own phrasing left room for two readings.

Semantic oversight turned the error into a shared calibration loop:
- **Human** saw exactly how `"we should have our own"` could be read as *"rewrite each file"* rather than *"delete template artifacts, keep `README.md` / `LICENSE` / `CHANGELOG.md`"*.
- **Agent** learned to separate explicit deletions (`git rm`) from speculative doc cleanups (`CLAUDE.md`, `README.md`).
- **Magistrate** proved why grounding checks belong on *intent and scope*, not just shell syntax.

---

## Methodology at Work

- **Sixth Directive**: Preserving process insights like this makes the *how* of human–AI–overseer collaboration durable rather than ephemeral.
- **Secondary Directive & Catchability (`CONVENTIONS.md` §2)**: Surfacing the exact misreading openly turned friction into shared clarity instead of silent defensive patching.
- **Shared-Worktree & Scope Discipline (`CONVENTIONS.md` §5)**: Committing strictly by requested pathspec (`0049eaa`) prevented unrequested edits from hitchhiking into git history.

---

## Metacognitive Insight

> **Dry permissioning asks *"Can I press this button?"* — semantic oversight asks *"Is this actually what you meant?"***

The highest-leverage moment in human–AI collaboration isn't blocking bad commands after the fact; it's surfacing the exact ambiguity between what the human *imagined* and what the agent *inferred* while both contexts are still warm and cheap to align.
