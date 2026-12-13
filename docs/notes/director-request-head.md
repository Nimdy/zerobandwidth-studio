# Director request head (2026-11-28)

**Current flow.** `app/api/projects/[projectId]/director/route.ts` reads one typed turn through several verb-led readers, in this order:
- the Editor's words, `directorEditSequenceRequested`, and its entry, `directorEditorEntry` over `directorMessageIntent`;
- the question route, `directorQuestionRoute` (its `REQUEST_HEAD` and `clauses`);
- the planning parser, `typedDirectorPlanningCommand`. Its "Fix …" regex and `directorCorrectionAsked` lead into `directorCorrectionResolve` and `directorChangeTargetClarification`;
- the story parser, `typedDirectorStoryCommand` and `bareDraftRevision`.

Each reader anchored its verb at `^`, removed its own courtesy list, and read the target and version from the whole turn.

**Where they disagreed.** A leading scope hid the verb from all of them at once:
- "On Film shots version 2, change …";
- "In shot list version 4 make …";
- "For the second draft, have her …";
- "About shot 3: …".

A trailing scope ("Fix the notes in version 3") became part of the correction's head, so no target was found. The readers also gave one turn different targets:
- the correction resolver read "Film shots" and "shot 12" as two records and asked which;
- the clarification gave a version with no noun to the waiting question's stage, not to the record the scope named;
- the Editor took a turn scoped to a planning record as an edit of the cut.

Courtesy was read three ways:
- the correction reader accepted only "please/ok/now …";
- the story reader also accepted "can/could/would you";
- the route used its own longer list.

**Seam.** One pure resolver, `lib/director/request-head.ts` `directorRequestHead(text)`, returns:
- the scope phrases (lead, or a version at the end of the first sentence);
- the target the scope names: a stage, a Shot, a draft (the story's or the waiting record's), or the cut;
- the stated version (the `DirectorStatedVersion` that `directorStatedVersions` read over the turn);
- `clause`, the turn without the scope;
- `request`, the clause without filler and courtesy;
- `asking`;
- `constraints`.

A phrase counts as a scope only when all of it names a record in the existing vocabularies:
- `directorStatedVersions`;
- `directorStageOfNoun`, which moved from `correction-target.ts` to `stated-version.ts`, plus "shot list" for the Film shots stage;
- `directorShotNumbersNamed`.

A question keeps every word. The courtesy list `DIRECTOR_REQUEST_COURTESY` is now the route's `REQUEST_HEAD`.

**What moves where.** No reader re-parses a scope:
- `question-route.ts` `clauses()` reads the head's clause. Through `directorRouteClauses`, so does `directorMessageIntent`.
- `directorCorrectionAsked` reads `request` and carries the scope's target on the ask (`scope`).
- `directorCorrectionTarget` treats a stage scope as the record. A Shot the clause names inside it, with no part stated, is that plan's row; a stated part still asks which.
- `directorChangeTargetClarification` gives a version stated inside the scope to the scope's stage.
- `directorCorrectionResolve` reads its object from `request`.
- The planning parser's "Fix …" regex reads `request`.
- `bareDraftRevision` accepts a lead draft scope followed by a change verb, unless the turn names a planning record by its app name. It reads its own forms on `request`.
- `directorEditSequenceRequested` declines a turn scoped to a stage or a draft.

**Owners keep their decisions:**
- a conflict between the scope and the clause still asks, through `directorCorrectionResolve` and S2;
- a question starts nothing;
- the cut stays the Editor's;
- the version is still resolved by S2 (`resolveDirectorStatedVersions`, `directorStated*Refusal`) over the same words.

**Left out:**
- "the shot list version 4": the shared grammar treats it as content by its lead decision ("the shot list draft 2"), so the head does too;
- constraints are read and carried, but no decision uses them yet;
- `route.ts` is unchanged.

## Round 5 (2026-11-28, I1–I9)

**Scope, target, version (G1).** `directorRequestHead` reads scope headers with no preposition ("Draft 2 - add …", "Shot list - version 2 - make …", "The notes: …", "Film Notes (v3): …"; a lone word such as "Note:" or "Look:" is not one), number words and ordinals as digits ("draft two", "the third shot list", "the plan version 2", "the angles plan version 3"), and up to three scope phrases in a row. Phrases naming one record combine ("On the story, draft 3: …"); two records or two versions set `conflict`, and the story and planning owners answer it first with one question naming both (`directorRequestConflictWords`), starting nothing; the Editor declines it. The scope's bare version is given to the scope's record by every version resolver (`directorRequestScopedVersions` → `resolveDirectorStatedVersions`), so "Shot list - version 2 - …" on a Notes question is never read as Notes version 2.

**One change vocabulary (G2).** `lib/director/change-vocabulary.ts` holds the route's change verbs (`question-route.ts` reads them), the correction ask's (the same less production, decision and navigation verbs; an ask led by one of the new verbs is `extended` and admitted by the planning parser only where its change-target question would read it), and the Editor's operation words with their synonyms (the Editor's reader heads clauses with all of them). In the Editor (`editorContext`), a request whose open target names one of the cut's own sound tracks enters the Editor (`directorEditorEntry`'s `cut`). Track names resolve by their distinctive words, singular or plural (`directorEditTrackMentions`); words fitting two tracks get one question before any model.

**Preservation (G3).** The Editor's reader reads a list of kept things item by item, and every constraint the head read; an item or constraint with nothing in the cut is said as "Not resolved: …" before the proposal, and a resolved one refuses a draft that changes it.

**Left out:** constraints on story or planning drafts are not enforced (the writer's text has no structure to check them against); "drop" is not an Editor synonym (it lowers as often as it removes); "Notes: …" with no determiner is not a header.
