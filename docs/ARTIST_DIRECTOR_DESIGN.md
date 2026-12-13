# Artist Director: final design

> **Retired since this was written, 2026-11-23 (security review, decision C).** The one-shot route
> (`POST …/one-shot`), the bulk still-direction route (`POST …/still-directions`) and the experiment lane
> (`POST /api/experiments`) answer 410, and their writers are deleted: `one-shot-gates-server.ts`,
> `one-shot-decision.ts` (with `ONE_SHOT_GATES`), `still-direction-bulk-server.ts`, `experiment-server.ts` and
> `experiment-plan.ts`. The store writes only the artist's board approval; a stored `by: "autopilot"` still reads. The
> legacy render batch is paused (`PUBLIC_ALPHA_RENDER_BATCH_ENABLED = false`). Where the design below builds on those
> (§3.1's one-shot decisions, D8, §10.3, the autopilot ticker), it is history until a reviewed design replaces them;
> file:line citations to the deleted files point at the tree before that date.
>
> **Owner answers, 2026-09-24 13:55.** (1) **Cast follows the look**: "if its cinema and human char if its anime any
> cartoon char". Each pitch proposes its cast together with its medium, from library characters whose form matches
> (photoreal Zero/Bandwidth; the wisps for light-being looks; drawn versions for anime or cartoon, which the library
> does not have yet). This sharpens axes 4 (`figure`) and 10 (`character`) and D9: never cast by default. (2) The
> owner supplied the *Love Has a Shape* songbook entry (Infinite Pulse #15: D minor to F major lift, warm soulful deep
> house, female lead with a male ghost; it plans a 4:45-5:20 arrangement while the file is 3:17, so the audio decides
> time and the text decides meaning). It is that project's treatment. (3) Zero's wardrobe sentence is confirmed by
> the owner (D5 origin: artist-confirmed).
>
> **Decisions, 2026-09-24 12:50: the owner approved all thirteen recommendations in §13.3 (D1–D13) as written.**
> Issues opened: #175 Slice 0 (approval integrity), #176 Song Reader, #177 Cut v2, #178 One-shot, #179 Look Genome and
> atoms, #180 Planning runtime.
>
> **Owner update, 2026-09-24 12:35 — the proving song is now *Love Has a Shape*.** Drum and bass was the wrong
> proving ground: the beat tracker locks its half-time pulse, and at 175 BPM the beat-cut cannot hold both the beat and
> the section schedule at 24 fps (Cut v2 is still needed for it). *Love Has a Shape* holds 116.01 BPM to 0.013 s
> (MEASURED_REFERENCE §8bt) and has never been made into a film. The **First slice** therefore runs on *Love Has a
> Shape*. With no hand-made board for that song, it is judged against the hand board's **properties and labelled
> defect counts** (§1.2–1.3) and by the owner's read. *Yours to Give* stays the G-A craft regression once Cut v2 lands.
>
> Produced by a 13-agent design workflow (run `wf_445648c1-3cc`): five code surveys, three independent designs,
> one merge, three adversarial reviews (rules, feasibility, quality), one revision. Two load-bearing code claims were
> re-checked by hand afterwards (`clampStoryboardHold` quarter-second rounding at `storyboard-board-types.ts:1770`;
> the Director review auto-resolving open findings at `lib/director/service.ts:1218-1239`). Nothing here is built. This is a design, not a record of shipped behaviour.


*2026-09-24 · branch `feat/dgx-hardware-agent-runtime` at `4ac9bb5f` · DGX Spark only · design only: nothing was built, rendered or written.*

This version merges three designs and then applies three adversarial reviews: rules, feasibility and quality. Every blocker and major issue was either applied or rejected with evidence. Review IDs appear inline in brackets, for example (R6), and are resolved one by one in **Review disposition** at the end. **First slice** follows it. That is the smallest end-to-end slice that lets the Director reproduce a board of the approved quality for *Yours to Give*.

**Where each part of the merge came from:**
- **Pipeline design.** The runtime spine: stored passes, the planning runner, staleness, projection.
- **Diversity design.** The identity engine: Model Law versus Piece Law, the Look Genome, style atoms, the pitch sampler, taste memory.
- **Verification design.** The checking discipline: the finding record, precision budgets, approval bound to content, calibrated VLM questions, revisions that may only remove failures.

**Verified for this final version.** Code reads:
- `lib/director/service.ts:1187-1240` (the review auto-resolves open `finding` rows on every pass) and `:885-905`.
- `lib/director/heartbeat.ts:94`.
- `lib/projects/destructive-admission.ts:76-105,300-390` (library scope is unscoped and covers any job kind).
- `lib/projects/gpu-job-store.ts:1150-1165,2727`. CPU rows are inserted `running`, and only `claimNextGpuJob` exists.
- `lib/projects/still-direction-bulk-server.ts:78-90,145-180` (names are stripped).
- `lib/projects/artist-still-direction.ts:28,145-260`. A `drawing` source composes "Use Image 1 for the composition…".
- `lib/projects/artist-still-direction-server.ts:66-77` and `tests/unattended-still-instruction-names-no-images.test.mjs`.
- `lib/projects/render-batch-server.ts:760-800` (VLM keyframe gate, "VLM down/null never blocks") and `lib/qa/vlm-critic.ts:1-12,48-58`.
- `brain/vlm-server.sh:9-21` (6 threads on aarch64) and `brain/brain-server.sh:12-22` (8 threads).
- `lib/system/services.ts` (ports 8188, 8090, 8091, 8095; nothing on 8092).
- `lib/projects/storyboard-shot-plan.ts:875-915`, `lib/projects/storyboard-build-server.ts:173,351,472-473` and `lib/projects/guided-script.ts:320-336`.
- `lib/projects/one-shot-gates-server.ts:140-160`, `app/api/projects/[projectId]/one-shot/route.ts:25-80` and `lib/projects/one-shot-decision.ts:20-100`.
- `docs/adr/2026-09-08-artist-direction.md:68,104-120` and `gh issue view 168`.
- `lib/projects/queue-admin.ts:80-100`.
- `tests/one-shot-is-not-director-authority.test.mjs:20-55`.
- `lib/brain/client.ts:84-176,228-236`.
- `lib/projects/store.ts:4383-4401` and `lib/projects/storyboard-panel-contract.ts:95-130`.
- `lib/projects/storyboard-board-types.ts:1765-1778,3100-3116` and `lib/projects/storyboard-style-contract.ts:406-413`.

Also verified:
- **GET of `decdcc9d`** (approval, holds, sizes, placement, posture, camera, contract). The quarter-second-rounded holds sum to **214.0 s**.
- **GET `/api/telemetry` for `e20174a7`.** 54 clips took 136.5 min; 54 project keyframes took 124.9 min; 92 storyboard panels averaged 26.3 s.
- **`panels5.py` evaluated.** Place word counts; the name "Zero" appears in 23 of 51 sketch prompts; the bar mix per section.
- **Opened at full sheet scale:** `y5/board-sheet2.png` and `y5/rev3.png`.

**Conventions:**
- Panel numbers are 0-based indexes into `panels5.py`. The contact-sheet label is the index plus one.
- **H#** marks an unmeasured hypothesis (§13.2). **D#** marks an owner decision (§13.3).
- Severity is written *director/artist*. The first value applies in Director and autopilot mode, the second on a board a person is editing.

---

## 0. The plan on one page

1. **One stage graph, two modes. GPU work always needs a press.**
   - The same fixed stages run in artist mode and in one-shot mode.
   - In artist mode, every GPU stage waits for its own labelled button (#156 amendment). Only CPU drafts start by themselves.
   - One-shot admits renders only through the existing batch routes, and only if the owner grants that (D8).
   - One-shot stops at the board gate for a person's contact-sheet read until the board-level checks are gate-grade (D1). (R5, Q12)
2. **The project's context manager is a set of stored passes.**
   - Each pass reads bounded digests of accepted artifacts, identified by content hash.
   - Each pass writes one versioned artifact and records the hash of every input it read.
   - Staleness is computed, never stored.
   - Passes run from their own `planning_jobs` table, not `cockpit_jobs`, so hours of planning never fence off library edits. (F5)
3. **The brain proposes, code composes, checks verify, receipts record, people judge craft.**
   - Every render string is assembled by code at draft time, where the artist can preview it.
   - Every field has **one owner**. The plan owns a planned shot's motion text and duration, and an artist's hand edit is detected, never overwritten. (R6, R7)
4. **Model Law and Piece Law, kept apart, and sorted correctly.**
   - *Model Law* is "this phrasing lands for this intent", as measured.
   - *Piece Law* is which intent to use and how often: head angles, placement, share of empty panels, pacing, place kinds, how small the lead may be.
   - The recipe that produced the approved board is **Piece Law for *Yours to Give***, not machinery. (Q2)
5. **Where thousands of distinct looks come from:**
   - a 16-axis **Look Genome**;
   - **atoms** whose landing status is recorded per engine;
   - **concrete anchors** drawn from a large neutral lexicon;
   - a **seeded, mode-avoiding sampler** whose seed includes a random install id;
   - a **divergence validator**;
   - **proofs**.
   A **cold-start cohort** measures sameness across users, which the owner's own install cannot see. (Q1, Q3, Q4, Q5)
6. **Song Reader.** A CPU instrument (ffmpeg plus numpy) measures the sections, the beat grid, the downbeat and descriptors that differ between tracks of the same genre. The Suno tag supplies names and lyrics only. Holds are computed in whole bars, and a new cut planner stops the beat-cut drift.
7. **Production design is stored parts.**
   - Style lock, piece rules, presence, places (typed by kind, with facets), props, camera dictionary, beat map, section plan.
   - The every-panel contract is *derived* by code.
   - **Wardrobe words come only from the artist, or from text confirmed against the reference image.** (R2)
8. **Mechanical panels.**
   - The brain returns **Shot Specs**; code composes each panel.
   - **A character's name never enters render text.** Form and pronoun do. (R3, Q14)
9. **One rule engine, extending the existing advisory owners.**
   - Findings live in their own table, keyed by board content hash, where the Director's review cannot auto-resolve them. (R1, R12)
   - Every rule carries a recall fixture, a break-test and a precision budget.
10. **The critic works deterministic-first, on a budget.**
    - Instruments run first, then budgeted VLM calls, then pixel clustering across the whole board, then the film read.
    - A revision is kept only if it removes failures without adding any, with calibrated margins. Two rounds at most. (F2, R9, Q12, Q17)
11. **Approval is bound to board content** and resets on any edit. Existing approvals are grandfathered until their first edit. Autopilot never acknowledges a BLOCK. (F7)
12. **Honest time.** MP3 to film is **≈9–12 h of wall clock with overlaps (≈11–14 h of additive work)**. That is not reliably one night, and the whole run blocks `--sync`. (F1)
13. **Build order.**
    - Slice 0 fixes a live defect.
    - Then comes the **First slice**, a vertical cut that reproduces the approved board's properties in artist mode.
    - The horizontal slices then deepen it.
    - A GPU measurement track runs from week 1.

---

## 1. What we are building and the quality bar

### 1.1 The product

- **One-shot.** The artist drops an MP3, with or without words, and presses "Make it for me" under a visible policy. The default policy is **co-pilot**: it plans, sketches and stops at the board gate for a person's sheet read. Every machine choice is recorded with its reason.
- **Artist mode.** The same stages appear as cards: accept, change (with a note), edit, lock, or "run to" a named gate. GPU stages are labelled buttons.
- **Hybrid.** "Run to the board gate".
- **Scope.** The owner's piece has one character per shot. The product supports casts in general.

### 1.2 The bar: the approved board on `decdcc9d`

The Director must reproduce these **properties**. It must never reuse this board's content (neon, palms, the marble sphere).

| Property | Value on `decdcc9d` (GET 2026-09-24) |
|---|---|
| Structure | 51 panels over 13 sections; approved 2026-09-24T13:33:47Z; 51 shots built |
| Timing | Stored holds sum to 214.755 s against a 214.75 s song. Every section ends on its measured boundary at 175.0207 BPM, offset 0.1979 s, bar = 1.37127 s (`panels5.py:10`). **What the build actually uses** (`clampStoryboardHold`, `storyboard-board-types.ts:1770-1775`) sums to **214.0 s** |
| Pacing | Holds of 2–4 bars that **vary within a section**: section 3 runs 2, 3, 3, 2, 3, 3; "Full relay" is 8 × 2; "Centre gift" is 4, 4, 4, 3, 3. Longest hold 5.68 s. Only the first and last panels are fractional |
| Presence | 28 panels have no figure: `castExcluded`, `shotSize` unset. Panel 02 is `castExcluded`, set to `wide`, and depicts Zero. 22 cast panels: 12 medium, 6 close, 4 detail, 0 wide. `subjectPlacement` is set on 5 panels (4 left, 1 right) and `subjectPosture` on none. Placement and head direction live **in the words** |
| Places | 7 place paragraphs plus 3 facets, composed **verbatim**. Panel counts: road 12, coast 11, roadside 7, house 5, shore 5, motel 4, water 4, white 1, palms 1, shore_night 1. Paragraphs run 32–82 words; facets 36–39 |
| Wardrobe | Final sentences in three variants (`panels5.py:56-60`) that open with the name ("Zero is a man. He wears…") |
| Contract | `world` "Real places in the humid tropics…". `staging` "Anamorphic widescreen framing, one sharp subject against a background that dissolves into large soft round bokeh". `light` "Low key and high contrast… a strong rim of light separating the subject from the dark". `filmLook` "Dual tone purple and cyan from practical neon…". `world`, `staging` and `light` compose into **every** sketch (`storyboard-style-contract.ts:409`). `filmLook` does too on a colour medium (`storyboard-board-types.ts:3106-3116`) |
| Camera | `static` on 51 of 51. Travel is written in the motion prose |
| Stills (planned) | `exactInstruction` = the panel words plus one finish sentence per palette group; drawing as composition source; `flux2-klein-base`; **no composer lines** (`ytg5.py:81-136`). Measured to hold composition on **one shot** (#137, shot 0) |
| Motion | The motion line only, PATCHed to `shot.motionPrompt`; the cinemagraph trigger added for world-only shots (`ytg5.py:172-196`) |
| Review | Read as a contact sheet, as a film. Two targeted revision rounds |

### 1.3 The bar has defects, and those defects are the calibration set

Seen on `board-sheet2.png` and `rev3.png`, opened for this version. Claims at sheet scale are marked as such and need confirming at full size.

- **02.** Asked for a small dark silhouette; drawn as a lit man facing the viewer. It is `castExcluded` while its words name and dress Zero, so no identity reference would bind at the still.
- **06, 21.** "…fills the entire frame from edge to edge" came back as a wide forecourt and a wide canopy.
- **37, 47.** Overhead views came back as an eye-level horizon and a one-point road into the sea.
- **42.** Gold rings around his torso (the halo family), and the chain "at his chest" on a back view.
- **49, and at sheet scale also 05 and 24.** Face centred, eyes lowered or closed. Three downcast panels against a treatment that says "not melancholy"; the owner should confirm the reading.
- **Composition collapse.** The three revision-3 fixes (08, 22, 48) are **one picture**: a waist-up man at a third, head turned, eyes off-frame, light streaks behind (confirmed on `rev3.png`). About 9 of the 22 cast panels share it (08, 11, 13, 22, 32, 35, 38, 44, 48 at sheet scale). Their gaze targets ("the road ahead past the lens", "the far horizon") lie outside the frame.
- **One-point compositions** still hold about 9 of 51 panels after revision: 01, 12, 14, 20, 23, 31, 43, 47, 50 at sheet scale.
- **Paper-edge vignettes** on about 9 panels. **38 and 40** read as near-photographic.
- **Dawn house panels 26–30** carry purple and lavender tints (sheet scale). The contract's piece-wide "purple and cyan" is the likely carrier (S6).
- **22** grew a halo in revision 2; revision 3 fixed it.

The approved board is a **labelled set**, not a per-panel gold standard. Checks must catch these defects without firing on what is right. Several of them (the composition collapse, the one-point share, the downcast faces) are **Piece Law judgements the owner approved**. They calibrate REPORT-level rules, never gates.

### 1.4 The anti-bar: `e20174a7` (the rejected film)

- `approvedAt` 04:49:15Z predates its 42 panels (created 11:39:13–14Z). None of them is drawn.
- Scenes present: {1, 2, 5, 6, 7, 8, 9}. Stored holds total 208.75 s.
- The contract `staging` holds "a pair of hands filling the picture…", "Where a person stands…" and "Zero is a man and wears a dark denim jacket…". `light` holds "…glows from inside". `filmLook` holds "…blooming…".

Today's build gate accepts it. It must score REJECT, with named BLOCKs (S1, S3, S4, S7, S11, T1, T3). The approval-ordering defect is caught by A1 on its first edit (§10.4).

### 1.5 The golden tests (§11)

- **G-A, craft.** Given the *Yours to Give* MP3 with the songbook as artist words, the Director's board:
  - passes every timing rule exactly;
  - meets the piece's declared presence share;
  - has zero BLOCK findings;
  - is no worse than the hand board on the critic's failure rate;
  - ties or beats the hand board in the owner's blind review.
- **G-B, identity.** Given the same MP3 **alone**, the Director produces a different identity that still passes every craft gate.
- **G-C, cold start (new; Q1).** On fresh installs with taste memory off, 20+ songs (10 or more of them same-genre) produce chosen looks whose largest shared cell stays within the §11.4 limit. Their frames must be separable by project on subject-masked style features.

---

## 2. Principles

1. **Scripted, never agentic** (#118). The graph, the gates and the order are code. The brain writes content into typed slots.
2. **Stored passes are the context manager.** Passes read bounded digests of stored pieces and record their hashes. The limit is time: a 40k-token prompt costs about 7 minutes before the first word.
3. **The brain proposes, code composes, checks verify, receipts record, people judge craft.** A rule stated only in a prompt is not enforced.
4. **Model Law and Piece Law, sorted by what they are.**
   - Model Law ships in code and is measured behaviour: nouns are drawn; a negation injects the word; the contract overrides the panel; conditionals are not evaluated; relational destinations and transformed copies add figures; hex is drawn; labels become captions; a phrasing lands or fails for a stated intent.
   - Piece Law is data on the project: medium, palette, places and their kinds, presence share, head-angle mix, placement mix, size floor and ceiling, pacing, lettering, forbidden moods and imagery.
   - **A Piece Law value is never a code default, and a fallback is never a code-chosen formula.** (Q2, R15)
5. **Checks test conformance to declared intent, never taste.** A frontal, centred figure is a failure only where a panel *declared* another head direction. (R15)
6. **The bound instruction is exactly what was previewed and accepted.**
   - Nothing is added at queue time.
   - No identity-naming image lines in anything unattended (§8k).
   - Nothing describes what a reference already shows; facts it cannot carry, such as height, are the exception.
   - **Wardrobe words have a recorded origin.** (R2)
7. **Rules for render text.**
   - One rendering statement per prompt.
   - The shared layer holds only what is true of every frame.
   - Colour names, never hex.
   - State things positively.
   - Camera travel toward furniture the model can find.
   - **No character name in render text.** (R3)
8. **An atom counts only once it has landed on the shipping engine:** two seeds, a control, a person opening the images. A verdict expires when the manifest hash changes.
9. **Every rule carries** a scope, a recall fixture, a precision budget, a break-test and a `measuredRef`.
10. **Nothing is silently skipped, cut, silenced, resolved or re-rolled.** That covers truncations, dropped sections, stale approvals, acknowledgements, QA re-rolls, and which critic re-rolled a seed. (R1, R8)
11. **Revisions are monotone.** Keep a redraw only if it removes failures and adds none beyond calibrated margins. (R9, Q17)
12. **Autopilot fails closed.** It halts at the next gate, and says why, on a BLOCK, a guardian refusal, an exhausted budget, a critic outage or an undecidable octave.
13. **Open the images.** A number is a hypothesis until someone has looked at the picture it measures.
14. **DGX Spark only, local only, open source.** The 5090 lane stays untouched. The Qwen-only composers carrying house text are excluded from Director mode and logged as pre-release debt.
15. **One owner per field, in both directions.**
    - Planned shots take motion and duration from the plan (R6).
    - Hand edits to planned panels are detected and recorded, never recomposed over (R7).
    - Findings and decisions have their own stores (R1).
16. **Artist mode never starts GPU work without a labelled press.** (R5)

---

## 3. The stage graph

### 3.1 Runtime

**Artifact store.** A new table in `lib/server/sqlite.ts`, beside `room_passes`:

```sql
CREATE TABLE IF NOT EXISTS planning_artifacts (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
  kind TEXT NOT NULL,            -- 'song.reading' | 'song.map' | 'song.notes' | 'pitch' | 'design.style' | 'design.presence' | 'design.place' | 'plan.shots' | 'contract.override' | 'critique' ...
  key TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL, schema_version INTEGER NOT NULL,
  pass_version TEXT NOT NULL,
  inputs_json TEXT NOT NULL, inputs_sha TEXT NOT NULL,
  content_json TEXT NOT NULL, content_sha TEXT NOT NULL,
  findings_json TEXT NOT NULL DEFAULT '[]', metrics_json TEXT NOT NULL DEFAULT '{}',
  origin TEXT NOT NULL,          -- 'brain' | 'code' | 'vlm' | 'artist-edit' | 'import'
  model TEXT, room_pass_id TEXT, planning_job_id TEXT,
  status TEXT NOT NULL,          -- 'draft' | 'accepted' | 'rejected' | 'superseded'
  locked INTEGER NOT NULL DEFAULT 0,
  decided_by TEXT, decision_id TEXT, created_at TEXT NOT NULL, decided_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_planning_one_accepted
  ON planning_artifacts(project_id, kind, key) WHERE status = 'accepted';
```

- **Append-only.** A trigger rejects content updates. Status only moves forward.
- **Stale** means an `inputs_json[k]` differs from the current accepted `k`'s `content_sha`. It is computed by a pure function.
- **Projection is two-way (R7).**
  - Accepted artifacts project onto `data/db.json` (table below).
  - **Every legacy write to a planned field on a Director board records an `artist-edit` artifact version** for the kind it touches, so staleness sees it. The legacy writes are: panel PATCH, contract PATCH, directions choose, DP and hue apply, scene setting.
  - Artist-edited and imported artifacts are **locked by default**.

| Artifact | Projected to | Existing reader |
|---|---|---|
| `song.reading` | `project.song.reading`, `beatSource` | beat-cut, animatic, `projectBeatTimes` |
| `pitch` ×3 | `board.directions` (option schema extended; `palette[].hex` kept beside `nameId`, R16) | directions UI, `chooseStoryboardDirection` (`store.ts:5275-5284`) |
| `design.style` | `board.styleContract` (derived, §6.4) plus sketch settings | sketch composer |
| `design.presence` | `board.casting[]`: one official card per cast person, through the from-library owner, added only; a card of the same name (an artist's redesign) stands and the person is not added (2026-09-25) | References roster; the checks' official cast names (a name in a panel marked as nobody is P2, in a shared field S1, both BLOCKs); the reference sketch engine's Image 2 for a panel whose own words name them. Never the build or a still (they read `plan.presence` and `castDescriptors`) |
| `design.place` | nothing: a designed place is words, not a library location; the roster reads it through the planning GETs, again after each settled planning action | References roster (read only) |
| `plan.shots:<s>` via composer | `board.panels` plus optional `panel.plan` | sketch, build, animatic |
| `stills.direction:<shot>` | `shot.stillDirection` through the existing preview and accept | artist still lane |

**Planning runner (F5, R12, F10).** Planning passes do **not** go in `cockpit_jobs`. Their `project` and `library` fences (`destructive-admission.ts:76-86,354-386`) would refuse character, location, item and motion edits install-wide, plus config, song attach and beat-cut on the project, for the hours a plan runs. They also would be labelled "render" (`queue-admin.ts:86-97`).

```sql
CREATE TABLE IF NOT EXISTS planning_jobs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, stage TEXT NOT NULL, key TEXT NOT NULL DEFAULT '',
  inputs_sha TEXT NOT NULL, pass_version TEXT NOT NULL,
  status TEXT NOT NULL,            -- queued | running | done | failed | cancelled
  runner_id TEXT, heartbeat_at TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  artifact_id TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
```

- **Runner.** `ensurePlanningRunner()` in `lib/projects/planning/runner.ts`, registered in `instrumentation-node.ts`. It is one in-process sequential runner, in the pattern of the render-batch orchestrator, which inserts CPU rows as `running` and runs them in process (`gpu-job-store.ts:1150-1165`).
  - It is a **new CPU queue, not a GPU claim loop**. Its GPU effect is nil. It needs the owner's approval (D13).
- **Heartbeat** comes from runner liveness, not stream bytes. With `-np 1`, a request queued behind another sends nothing.
  - Before re-running an expired job, the runner checks `/slots` that the server is idle and cancels the orphan request (H1 checks that disconnect cancels).
- **Resume.** Look first for a draft with the same `(kind, key, inputs_sha, pass_version)` and link it; otherwise re-run. Killing Next costs one pass, never correctness.
- **Deletes during a pass.** The runner checks the project still exists before writing. A library entity deleted mid-pass shows up as staleness (inputs are read by hash).
- **`/api/queue`** lists planning jobs as "planning pass", so a person sees them before syncing. A sync kills one pass, which then resumes. It does not wedge the way a batch does. Renders an autopilot run admits are ordinary `cockpit_jobs` rows, and **the never-`--sync`-mid-batch rule applies to the whole autopilot run**.

**Findings store (R1).**
- Board findings live in `board_findings(id, project_id, board_content_sha, code, layer, severity, scope_kind, scope_id, segment, match, status: open|acknowledged|cleared, acknowledged_by, note, first_seen_at, last_seen_at)`.
- Liveness is owned by the lint snapshot. A finding is open when the snapshot for the current content sha contains it, and cleared only when a snapshot for a newer sha does not.
- **Never `director_ledger` kind `finding`.** `runDirectorReview` resolves every marked open finding its own validators did not re-emit, about every 30 s (`service.ts:1219-1240`; `heartbeat.ts:94`).

**Decision store (R1, R12).**
- Extend `ONE_SHOT_GATES` (`one-shot-decision.ts:34-39`). Keep its four ids as they are: `direction` (= pitch), `casting-proof`, `board-approval`, `still-direction`. Add `song-reading`, `brief`, `design`, `section-plan`, `clips` and `export`.
- Extend `OneShotDecision` with optional `options[{id, sha, scores}]`, `rngSeed`, `policyVersion`, `findingsAtDecision`, `runId` and `actor: "autopilot" | "artist"`.
- Persist through `recordOneShotDecision` into a new `one_shot_decisions` table. Today the route only returns them (`route.ts:61-76`).

**Ledger visibility.** Each finding snapshot and each decision also writes **one** `director_ledger` row, of kind `board-lint` or `producer-decision`. The writer is `lib/projects/producer-ledger.ts`, which never adds `DIRECTOR_EVIDENCE_MARKER`. So:
- the ledger shows every hop;
- the Director's review, `readOpenFindings`, `readLedger` and `setLedgerFeedback` (`service.ts:955-1022`) never treat these rows as the Advisor's evidence;
- the autopilot never imports `lib/director`.

Regression tests: write a board finding and run `runDirectorReview`; it stays open. `readOpenFindings` never returns producer rows.

**CPU scheduler (F3, F11, R12).** `lib/brain/cpu-scheduler.ts` **extends** the client's reservation (`client.ts:124-161`) rather than adding a second lease:
- per-endpoint context size, tokenizer and token counter, so a 35B call is not refused against the 4B's 16,384-token context (`client.ts:86-100,141-146`);
- one shared CPU admission across the three llama servers: at most one of {35B, VLM} at a time, with a 4B chat call allowed beside it;
- **every** VLM caller goes through it, including the keyframe gate inside batches (`render-batch-server.ts:772-775`), `critiqueFinalTake` (`:946-951`) and `scene-builder-vlm-service.ts`;
- thread budget at most 20 cores: a starting split of 35B `-t 12`, 4B `-t 4`, VLM `-t 4`, re-measured under H16b. Today's defaults ask for 16 + 8 + 6 = 30 on 20 cores.

> **Not built (note 2026-11-23, director-architecture U9).** `lib/brain/cpu-scheduler.ts` does not exist; no shared CPU
> admission or thread budget was ever implemented. Its premise is superseded in part: the 35B planner has run on the
> GPU since 2026-09-25 (CUDA build, `-ngl 99`), so it no longer competes for cores; VLM calls are serialised by
> `lib/brain/vlm-gate.ts`; the VLM is pinned to the ten X925 cores (`vlm-server.sh`); and the 4B still runs `-t 8`
> unpinned. The 4B's placement, thread count and residency are measured by director-architecture U4 on an isolated
> copy (MEASURED_REFERENCE §8dr). The rows below that mark this scheduler "Applied" describe the design, not the code.

**Autopilot run state.**
- A table `autopilot_runs (id, project_id, mode, policy_json, seed, stop_at, status, halt_reason, heartbeat_at, started_at, updated_at)`.
- The ticker in `lib/projects/autopilot/` re-derives the next action from stored state on each tick. It is idempotent and outside the Director fence (§10.5).

### 3.2 New routes

All writes go through these routes. None writes `data/` from a script.

| Route | Purpose |
|---|---|
| `GET /api/projects/[id]/planning` | Derived stage table: status, accepted and draft ids, finding counts, reasons for staleness, planning jobs |
| `POST …/planning/[stage]/run {key?, note?}` | 202 `{planningJobId}`. Refused while an upstream input is not accepted. `{all: true}` queues a Film stage's remaining places or scenes, each through the same admission |
| `GET …/planning/[stage]?key=` | Versions with findings and metrics |
| `PUT …/planning/[stage] {key, content}` | Artist edit. Validated; creates an `artist-edit` version, locked |
| `POST …/planning/[stage]/accept {artifactId, acknowledge?}` | The gate. Writes a decision (when autopilot) and projects |
| `POST …/planning/[stage]/lock {key, locked}` | Artist lock |
| `GET/POST/PATCH …/song/reading` | Read, measure, apply artist overrides |
| `GET …/storyboard-board/findings` | Current snapshot keyed by the board content hash, with segment attribution |
| `POST/GET …/storyboard-board/critique {round, mode}` | A critic round |
| `GET/POST …/planning/look/proofs {artifactId, letter, engine?, redraw?}` | Built 2026-09-25 at this path (the design named `…/pitches/[pitchId]/proofs`). POST writes a pitch's four key-frame proofs onto the board as concept-lane concepts (`role: "pitch"`) and queues nothing; each is drawn through the existing `…/storyboard-board/concepts/[conceptId]/preview`, one Run at a time, from the labelled "Draw the look · GPU" and "Draw all three looks · GPU" buttons. GET names the engines this machine draws with. Refuses a key frame naming a library character (409, naming the frame) and an engine not on this machine |
| `POST/GET/DELETE …/autopilot {mode, stopAt, policy}` | Start, status, stop |
| Board PATCH `{approval: true, acknowledge?: [...]}` | Approval gate (§10.4) |

The existing `/one-shot` route stays, meaning "pass the pending gates now", and persists its decisions.

**Room pass names** to add to `lib/brain/room-pass.ts`: `song-notes`, `pitches`, `pitch-combine`, `design-style`, `design-presence`, `design-place`, `design-props`, `design-camera`, `design-beatmap`, `design-import`, `section-plan`, `shots`, `revise-panel`, `film-read`, `critic-panel`, `critic-strip`, `critic-compare`.

### 3.3 Graph

`[GPU]` stages are labelled buttons in artist mode, and admitted by autopilot only under D8.

```
 S0 intake (song attach, ffmetadata tag, optional words)
  └► S1 song.reading ─(gate: song)─► S2 song.map ─► S3 song.notes ─(gate: brief)
        └► S4 bible (existing #166; ARTIST WORDS ONLY)
  S5 seeds (code) ─► S6 pitches ×3 (each with its own machine premise when there are no words)
     ─► S7 pitch.proofs [GPU, reduced compiler] ─► S8 pitch.critique ─(gate: pitch; choose/cross/vary)
  S9 design.style ─► S10 design.presence ─► S11 casting (existing #169) ─► S11b cast.proof [GPU]
     ─(gate: cast)─► S12 design.place:<id> ×N ─► S13 design.props ─► S14 design.camera ─► S15 design.beatmap
     ─► S16 contract.derive (code) ─► [S17 look.plates, GPU, optional] ─(gate: design)
  S18 plan.sections (code timing + brain intent) ─(gate: plan)
  S19 plan.shots:<s> ×sections ─► S20 board.compose (code) ─► S21 lint + revise-text ─► S22 sketches [GPU]
     ─► S23 measure + critique:<n> ─► S24 revision:<n> [GPU redraws] ─► back to S20/S22 (≤2 rounds) ─(gate: board)
  S25 build ─► S26 cut v2 ─► S27 stills.direction ─(gate: stills, scene 1 first, #171) ─► S28 stills [GPU]
     ─► S29 motion + lane (plan-owned) ─► S30 clips [GPU] ─► S31 export + cut audit ─(gate: export)
```

**Overlaps:**
- Each pitch's proofs render while the next pitch is written (F4). The design passes need the chosen pitch, so proofs cannot overlap them.
- Section *s* is sketched while section *s+1* is written.
- VLM calls on stills pipeline under the GPU still renders once the 35B is idle.

### 3.4 Stage table

Budgets assume the 35B on the Spark CPU at about 95 tok/s prompt and 10.6 tok/s generation, with thinking counted as generation: **t ≈ P/95 + (T+A)/10.6 s**. That rate was measured with nothing else running (H16b). Token counts are estimates. Measured brain runs: the monolithic Visual Bible (1,123 s) and three pitches in one call (589 s).

| # | Stage | Reads | Writes | Validator | Budget | Plugs into |
|---|---|---|---|---|---|---|
| S0 | intake (code) | mp3 bytes; `ffmpeg -f ffmetadata` | `project.song`, `song.tag` | tag parse; sha256 | – | `attach()` `project-song-server.ts:78-122` |
| S1 | song.reading (py) | bytes, tag, overrides | `SongReadingV1` (§5.4) incl. descriptors | T6, T10, T11; `--selftest` | ≤30 s CPU | new `lib/qa/song_reader.py` via `execCockpitPython` |
| S2 | song.map (code) | reading + overrides | ≤250 chars per section + paged lyrics | every section in order | – | replaces the dead `SONG:` socket (`prompts.ts:1665`) |
| S3 | song.notes | map; tag phases and lyrics (paged); Bible brief if one exists | `{sectionMoods, imageryQuotes, voiceRoles, harmonicTurns, pieceIsNot, contradictions}`. **No premise** (R10, Q3) | quotes verbatim; W7, W18 | ≈4.5 min | Brief step (`program.ts:70`) |
| S4 | bible (existing) | **artist words only** | `project.bible` | existing quote validator; T9 | 4B ≈7.5 min for 13 sections | `project-bible-server.ts:41-103` |
| S5 | seeds (code) | atoms, map, notes, locks, taste index, shipped centroid, anchor lexicon, **run seed** | `pitch.seeds[3]` | distance floor on landing axes; compatibility; mode avoidance | <2 s | `lib/projects/style/sampler.ts` |
| S6 | pitches | seeds; notes; Bible brief (≤8k chars) or none | `PitchV1` ×3, each with a `premise` (origin brain) when there are no words | schema; B4–B8; W on prose; S on `worldSentence`; anchors present | **one call for three** + retake of a colliding pitch: ≈10 min + ≈7 min per retake (F14; H2b compares with three calls) | `directions-server.ts:75-164` body |
| S7 | pitch.proofs [GPU] | pitch fields only: medium treatment, capture, palette names, each place's `oneLine`, key-frame shot words (**reduced compiler**, F4) | 4 frames per pitch | admission | 12 × ~139 s ≈ 28 min | new proof route |
| S8 | pitch.critique | proofs | medium-landing verdicts + fingerprint | I1, I5, I9; Q11; fingerprint gate | ≈12 VLM calls | `lib/qa/*` |
| S9 | design.style | chosen genome; Bible look and rule quotes; atoms | style lock, `paletteGroups[{id, names, groupPhrase, finishSentence}]`, **`pieceRules` derived by code from the genome** (Q19) | W3, W4, W19; S5–S7, S12, S13; finish 20–60 words | ≈5.6 min | new `…/storyboard-board/design` |
| S10 | design.presence | pitch cast and forms; Bible characters; official cast forms and pronouns; **artist-supplied or quoted wardrobe only** (R2) | `PresenceV1` | W10; P7; person lexicon; wardrobe provenance | ≈4.3 min | casting |
| S11 | casting (existing) | presence, style, `character` axis (Q6) | `board.casting` → official | existing; A5. On **Director projects only**, the official description is the confirmed `form` sentence, never appearance prose (R11). Hand projects are unchanged (`casting-official-server.ts:103`) | existing | `casting-concepts.ts` |
| S11b | cast.proof [GPU] | official cast, style finish | one cast still per character with its reference bound | `face_identity` with `dPitchDeg`/`dYawDeg` read first; DINOv2 ranker for faceless (order only). Dropped when no cast exists | ~139 s each | still lane |
| S12 | design.place ×N | style; pitch place line; Bible place quotes; palette groups; anchors | `PlaceV1` typed by kind, with facets (§6.2) | §6.3 | ≈3 min each | none today |
| S13 | design.props | style, places, non-person presences | `PropV1[]` | W5, W1; size anchor; allowed places | ≈3 min | – |
| S14 | design.camera | style; place furniture; capability registry | `CameraDictionaryV1` | move ids ∈ `STORYBOARD_CAMERA_MOVES`; destinations ∈ furniture; W2, W14, W15 | ≈3.5 min | `camera-move-evidence.ts` |
| S15 | design.beatmap | layers; tag instruments; places | `BeatMapV1` | measured layers only; water motion only in water places | ≈2.5 min | – |
| S16 | contract.derive (code) | design.style | `board.styleContract` (§6.4) | S1–S13 clean **before** the write | – | replaces the raw copy (`store.ts:5266-5274`) on Director boards |
| S17 | look.plates [GPU, optional] | places, finishes | one plate per palette group | critic | 3–4 stills | critic reference only (H13) |
| S18 | plan.sections | map; places; presence; **pacing grammar (generative, §5.7)** | `SectionPlanV1` | T1–T6, V5 | ≈6.5 min | replaces the outline call (`storyboard-generate-server.ts:337-357`) |
| S19 | plan.shots:<s> | section entry; places as id + name + kind + furniture + lights + **timeOfDay + palette group colour names** (Q16); props; presence; camera dictionary; beat-map rows; previous 2 shot summaries; the phrase-bank entries **allowed on the target engine** | `ShotSpecV1[]` | schema; T2; P3–P6, P8, P16, P17; W on words and composed text; retake offending slots ≤2 | ≈3–5.5 min each; 13 sections ≈40–70 min | replaces per-scene calls; slots from `/props` |
| S20 | board.compose (code) | accepted shots + design | panels via **`replaceStoryboardSection`** (one lock, one `writeDb`, F12) plus `panel.plan` | full lint on segments; T3/T4; length ≤2,000 | – | new writer beside `store.ts:4616-4651` |
| S21 | revise-text | one spec, the finding, the place furniture | new spec version | the same rule silent, no new finding | ≈1.1–2 min per call; ≤30 per round | shape of `panel-revision.ts:52` |
| S22 | sketches [GPU] | panels | `panel.art` | admission | 26.3 s per panel mean (telemetry, n=92) ≈ 22–27 min for 51 | existing sketch route |
| S23 | measure + critique:<n> | art; spec; sketch receipt text | findings, captions, clusters, notes | §9 | instruments seconds; **≤1 VLM call per panel** (§9.1); film read ≈7.4 min | new `…/critique` |
| S24 | revision:<n> [GPU] | critique | spec versions + redraws | acceptance rule (§9.5) | ≤30 redraws (≈13 min GPU) + ≤30 calls (≈35–60 min CPU) per round; ≤2 rounds | – |
| S25 | build | approved board | shots incl. plan-owned motion, lane, duration | preflight + A1–A3 + open BLOCKs | – | `storyboard-build-server.ts:124-249` |
| S26 | cut v2 (code) | reading; planned absolute cut times | **stored cut plan** (slot, take); the plan reads take lengths from it (R6) | T7 | – | replaces `planBeatAlignedCut` (`project-song.ts:594`; the file has a NUL byte at `:127`, use `grep -a`) |
| S27 | stills.direction (code) | spec; design; art hash; identity views | `exactInstruction` via existing preview and accept (§7.6) | W11 (identity family), W22, R1–R5 | – | `artist-still-direction-server.ts:60-86` |
| S28 | stills [GPU + CPU] | accepted directions | stills + measurement | R6, I1, I5, I10, I13, Q13 hands; **question bank replaces the VLM keyframe gate on Director shots** (R8) | ~139 s per still (engine caveat §3.5) | `render/artist` route |
| S29 | motion + lane (plan-owned) | spec motion; beat map; lane rules | through the build and refresh (R6) | W14, W15, P11, P12, T12 | – | `planStoryboardShots` |
| S30 | clips [GPU] | stills | clips | existing clip QA; seed from receipt; I11, I12, I14 | ≈38 s per video second (telemetry) | render-batch |
| S31 | export + audit | cut, clips | film | `cut_times.py`: worst ≤1 frame | ~10 min | `lib/comfy/ffmpeg.ts` |

### 3.5 Totals, recomputed (F1, F2)

For a 3.5-minute song with about 51 panels:

| Work | Estimate | Basis |
|---|---|---|
| Brain planning to an approved board | **3.3–5.8 h** | §3.4 rows: S3 4.5 min, S6 17–30, S9–S15 34–40, S18 6.5, S19 40–70, S21 0–60, film reads 15, S24 reviser 70–120 |
| Sketches | 22–27 min | telemetry mean 26.3 s (n=92, `e20174a7`); `y5` log 32 s |
| Pitch proofs + cast proof | ≈30–35 min | ~139 s per still |
| Revision redraws | ≤26 min | 2 × 30 × 26 s |
| VLM, budgeted (§9.1) | ≈2.5 h in all: board rounds ≈1.35 h, stills ≈0.85 h, proofs ≈0.2 h | ≈147 calls × ~60 s (`vlm-server.sh:9-11`; that is a 5090-era comment, and Spark time is H6c) |
| Stills | ≈2.0 h | 51 × ~139 s: the mean of 54 project-keyframe renders on `e20174a7`. Telemetry labels that engine `z-image` although the shots are set to `flux2-klein-base`; **read the receipts before treating it as klein-base time** |
| Clips | ≈2.4 h | 214.75 s × 1.06 (cut-v2 surplus) × ~38 s per video second (54 clips, 136.5 min, 214.6 s). Not 51 × 5.6 min: that figure is the D0 flag comparison |
| Export | ≈10 min | – |
| **Additive total** | **≈11–14 h** | – |
| **Wall clock with overlaps** | **≈9–12 h** | brain overlaps sketches; stills VLM overlaps stills GPU |

The critic as first drafted (edge crops at two scales on every panel) came to 19–22 h in total, and is replaced.

**Levers, in order:**
1. Thinking off for shots and revisions where H1/H2 allow (up to ~1 h).
2. Skip the VLM on panels an L1 or L4 check has already failed.
3. **H0:** run the 35B with partial GPU offload during pre-production, when the GPU is idle apart from ~26 s sketches. This needs D6, because `services.ts:27` forbids GPU-offloading the VLM and says nothing about a planner.

Without H0, the CPU brain alone keeps pre-production at 5 h or more.

**Stated plainly in the UI:**
- A one-shot run is not reliably an overnight job.
- Its render batches block `--sync` for their whole length.
- Artist mode shows each card within ≈2–13 min.

### 3.6 Brain runtime changes (`lib/brain/client.ts`, `pooled.ts`; #155)

1. **Roles.**

   | Role | Endpoint | Model |
   |---|---|---|
   | `planner` | `BRAIN_PLANNER_URL` (default `:8092`) | 35B |
   | `chat` | `BRAIN_URL` (`:8090`) | 4B, so the Advisor stays responsive |
   | `reader` | default: chat | 4B |
   | `critic` | `:8091` | VLM |

   `brainChat(messages, {role})`. Record on `room_passes`: the model id (from `/props`), role, `finish_reason` and reasoning token count. The name is hard-coded today (`client.ts:232`).
2. **Truncation is visible.** `finish_reason === "length"`, or a stream without `[DONE]`, raises `BrainError("truncated")`. A partial answer is never parsed (B1). Today only `delta.content` is read (`client.ts:173-175`).
3. **Thinking is captured.** `delta.reasoning_content` goes into `room_passes.thinking`. `max_tokens` covers thinking plus answer.
4. **Thinking switch per pass** via `chat_template_kwargs.enable_thinking` (H1).
5. **Slots from `/props`,** replacing `BRAIN_SLOTS = 4` (`pooled.ts:8`). Per-endpoint context and reservation (§3.1). Timeouts scale with budget.
6. **Stable-prefix layout** for prefix KV reuse (H2).
7. **The planner is part of the product (F6).** Slice 4 adds:
   - a `services.ts` entry for `:8092`;
   - start, stop and status scripts beside `brain/brain-server.sh`;
   - a Spark user unit;
   - a model-manifest row.
   Residency is **by phase**: the planner is needed only up to the board gate, so autopilot releases it after approval. Stills and clips need no brain. Starting and stopping services is the owner's call (D6). *(Superseded 2026-09-25: after the planner was left up under a clip and ComfyUI was OOM-killed, the residency guardian enforces D6 itself. A still or a clip stops the planner before its load, waiting for a pass in flight, and a pass starts it only when the GPU ledger is empty. See `lib/projects/planner-residency.ts` and docs/RIG_DGX_SPARK.md.)* Its roughly 21 GB resident is host RAM the guardian already sees. GET `/api/system` today showed 77 of 131 GB used at idle (feasibility review).
8. **Baseline before the swap (R11, #28).** Capture a Tier-B run of the planning passes on the 4B before routing planning to the 35B. The 4B stays the recorded fallback (D12).

---

## 4. The identity and style engine

### 4.1 Why projects come out alike today

| Source of sameness | Evidence | Answer |
|---|---|---|
| One persona for every role | `VOICE` (`prompts.ts:30-34`) | voice derived from the seed; no named auteur |
| Fixed angles and examples | `STORYBOARD_STYLE_DIRECTIONS` (`prompts.ts:844-848`); example structures (`:1181`); house trio (`style-catalog.ts:247-251`) | sampler positions |
| The brain collapses to one mode | three 35B pitches all "liquid", sharing a template sentence (`vb_pitch.md:3,13,23`); "liquid channels" through the single bible (`vb_35b.md`) | sampler, divergence validator, **per-model attractor lexicon, anchors** (Q5) |
| **Defaults inside the slots** | the sampler fixes axes, but the 35B writes the world sentence, places and shot words | anchors; V10; specificity in scoring (Q5) |
| The look collapses into one global field | `styleTags: ""` and a global `filmLook` on choose (`store.ts:5266-5274`); on `decdcc9d`, piece-wide "purple and cyan" | scoped palette groups; S6 intersection (Q9) |
| Engine prior | klein base drifts photographic | atom landing probes |
| **The recipe itself as a house style** | `FINISH_HEAD` on every palette (`panels5.py:47`); one posing fix yields one composition (08/22/48, §1.3) | Piece Law distributions; several phrase-bank wordings (Q2) |
| **Same protagonist** | autopilot would pick klein's most photogenic default face; "library fit first" casts Zero on every one-shot the owner runs | `character` axis; seeded choice among passing candidates (Q6) |
| **No song signal between same-genre tracks** | with no words and no tag, only loudness and layers reach the look | measured descriptors; seed with an install id (Q3) |
| No memory | `style-adopted` has a writer and no reader; `outcome_json` never written | taste memory, artist-actor rows only (R1) |

### 4.2 The Look Genome: 16 axes

Each value has this shape:

```ts
interface AxisValue<T> {
  value: T; source: "artist" | "song" | "sampler" | "brain" | "library" | "album" | "reference";
  locked: boolean; scope: { kind: "piece" | "place" | "section" | "shot"; id?: string };
  landsOn: Partial<Record<EngineId, "lands" | "half" | "device" | "overlay" | "fails" | "unmeasured">>;
  evidence?: string;
}
```

| Layer | # | Axis | Vocabulary | Scope | Reaches | Lands on klein base today? |
|---|---|---|---|---|---|---|
| Rendering | 1 | `medium` | Atoms seeded from 62 historical Library entries, `STYLE_FORMAT_FAMILIES`, the 9 sketch media; "photographic film still" is a valid choice | piece | still finish, proofs; sketch only if the idiom is `same-as-film` | unmeasured except "black and white photograph" (§8av) |
| | 2 | `capture` | stock, grain, lens family, contrast. No brands, no lens distance, **no depth of field** (composed per shot, §4.9) | piece | still finish | unmeasured; reached 0 of 108 receipts |
| | 3 | `sketchIdiom` | 9 media, a derived treatment, or `same-as-film`; fidelity; paper-edge policy | piece | sketch | lands, with drift |
| | 4 | `figure` | keep or translate the reference into the medium; sketch figures | piece | still, sketch | translation unmeasured (H5) |
| World | 5 | `world` | material family + ≤25-word sentence; no time, hue or names | piece | contract world | lands, and dominates |
| | 6 | `places` | typed by kind (built, natural, abstract), with facets (§6.2) | place | sketch, still | lands; a composition clause drags |
| | 7 | `embodiment & motifs` | light phenomenon, material, weather, object, animal, pattern, performer, absent | place, section, shot | panel words | halo, lettering, device hazards |
| | 8 | `palette` | 2–7 **named** colours (hex in the UI and in the stored option for legacy readers), groups, an arc | piece, place, section | still finishes; colour sketches | hue words land strongly; hex is drawn |
| | 9 | `lightLaw` | a piece tonal RANGE without subject-presupposing words (S12), never a source count or "every frame" (LIGHT-EVERY-FRAME, 2026-09-25: "a single dominant tube source in every frame" became a tube light in five sketch prompts); where the light comes from is each group's finish and each place's practical sources | piece + place | sketch, still | tonal words land; jargon nouns are drawn |
| | 10 | **`character`** (new; Q6) | age band, build, era of dress, silhouette family, being kind | piece, per cast member | casting concept prompt only | reaches casting; identity then lives in pixels |
| Grammar | 11 | `composition` | **distributions**: size mix, empty share, head-angle mix, placement mix, in-frame gaze share, to-camera share, foreground layering, one-point cap, face-pixel band | piece distribution + shot | Shot Specs; V rules | size 6/6 (§8u); profile and foreground land; low, high, canted fail |
| | 12 | `camera` | temperament, allowed moves, destinations from furniture | piece + shot | motion | direction obeyed, magnitude not (§8r); magnitude via an end image (§8at) |
| | 13 | `pacing` | **generative** grammar (§5.7) | piece | timing | deterministic |
| Meaning | 14 | `structure` | montage, parallel worlds, episodic, loop, single journey… | piece | section plan | – |
| | 15 | `visualLaw` | one positive sentence | piece | brain context only | – |
| | 16 | `exclusions` | `{excluded → positive substitute}` | piece | lint + positive half | positive phrasing only |

**Optional influence layer (D11).**
- #81 recorded the owner asking for "an artist style as influence" layered on a format.
- If D11 = yes, an influence is a **verified format+name atom** (rendered at two seeds, opened, recorded) that may join `medium`.
- It is never a persona and never unverified.
- If D11 = no, none ships.

**The finish is compiled:** `finishSentence(group) = [medium.treatmentPhrase, ...capturePhrases, group.groupPhrase, lightLaw.piece].join(", ") + "."`. Depth of field and rim light are added **per shot from the frame kind** (§4.9), never at group scope. (Q9)

**Compatibility rules (code):**
- Photographic capture with a non-photographic medium is refused (W19).
- `wisps` figures with a people grammar are refused.
- A non-photographic medium with an unproven cast translation is marked `unmeasured` (H5).

### 4.3 Atoms and landing status

- **Store.** The Style Library store (`style-store.ts`; entry shape `style-input.ts:493-555`) becomes the atom store. Add `axis`, `landsOn{engine: {status, seeds, runIds, manifestSha256, openedBy, date}}`, `compatibility[]` and `tags[]`.
- **Probe protocol.** The same neutral scene with and without the atom, two seeds, on the shipping engine. Every image is opened. Verdict: lands, half, device, overlay or fails. SSIM is recorded at hypothesis grade only.
- **Ships:** only atoms with a landing record on the shipping still engine. No living artist's name unless D11. Nothing from the owner's bible.
- **Honest ceiling today:** zero verified capture atoms and one verified medium phrase on klein base. "Thousands" is true only as track M runs.
- **Explore mode** samples `unmeasured` atoms, each with a probe first. In artist mode the probe is a labelled button.

### 4.4 What the song contributes

A song-derived constraint is a *candidate*. It becomes a rule only when the artist's words or the tag say so.

| Feature | Candidate | Strength |
|---|---|---|
| Section count, energy ranks, 2-bar stops | section skeleton; stop sections | **hard** for time |
| Half-time hook over double-time drums | visual-law options | suggestion |
| Harmonic turns in the tag | where the palette arc and light turn | suggestion, quoted |
| Lyric nouns (verbatim) | motif candidates | suggestion |
| Voice roles in the tag | embodiment options; **the artist's presence rule wins** | suggestion |
| Loudness, onset density | energy rank → pacing row | hard, via pacing |
| Layers per section | beat-map layers | hard |
| **Measured descriptors (new; Q3):** key and mode from numpy chroma, spectral centroid (brightness), harmonic-to-percussive ratio, stereo width, tempo octave; title and filename from ffmetadata | low-weight `fit` terms toward palette temperature, world density, camera temperament | suggestion; watched by the genre–look mutual-information metric |
| **Genre** | **nothing automatic** | none |

**The run seed (Q3).** `runSeed = sha256(installId ‖ songSha256 ‖ runNonce)`, stored on `autopilot_runs` and on each pitch.
- `installId` is random at first boot (`cockpit_kv`), never derived from the host.
- Two users with the same song and the same shipped vocabulary therefore get different draws.
- The UI states that **with no words and no tag, the look is a seeded choice, not a reading of the song.**

### 4.5 The pitch sampler (code, seeded, recorded)

```
filter vocab[axis] by landsOn[targetEngine] ∈ allowed(mode), locks, pieceRules, compatibility
draw M = 500 genomes with rng(runSeed)
score(g) = α·min_j d(g, chosen_j)          # far from the other pitches in this set
         + β·min_h d_decay(g, history_h)    # far from this install's past chosen genomes (0 on a fresh install)
         − γ·modePenalty(g)                  # penalise only the top-k most frequent cells of the SHIPPED centroid
         + δ·fit(g, song, words, bible)      # δ = 0 for any text the brain wrote
anchors(g) = 2–3 concrete nouns drawn from the anchor lexicon, penalised against install history
pick K = 3 greedily (max-min); positions faithful / bold / wild; sample the rest uniformly among non-penalised cells
```

- **Distance `d`** sums only over axes whose values land on the target engine. Unmeasured axes contribute 0. The metrics and starting weights are as drafted: categorical 0 or 1; palettes CIEDE2000 EMD ÷ 50; distributions TV; places 1 − max Jaccard. The floor (1.5, with at least one medium difference) is calibrated against the owner (H14).
- **Mode avoidance replaces distance-from-centroid (Q4).**
  - Max-min plus "far from the centroid" on continuous axes pushes every user's bold pitches toward the same extremes (maximum chroma, extreme presence shares).
  - Penalising only the top-k default cells and sampling the rest evenly avoids a new shared attractor.
- **The shipped centroid (Q4).**
  - It ships with the model manifest.
  - It is computed from N ≥ 100 runs of the pitch writer on a **public synthetic brief corpus**, with **constrained-choice output**: the writer picks axis ids from the offered vocabularies, so no classifier is needed.
  - It is recomputed on any brain or prompt change, and an open-source user who changes model can rerun it.
  - The owner's private songs are never in it.
- **Anchor lexicon (Q5).**
  - A licence-checked open noun list: WordNet nouns under artifact, location, substance, occupation, weather, plant and animal hypernyms. The licence must be verified before shipping.
  - It is filtered through the W1/W2/W5 vocabularies (no sign-like, jargon-noun or halo-prone entries), with several thousand entries.
  - The pitch must build its world around its anchors (B9). This gives real variety in text, where the world axis measurably lands, without waiting on atoms.
- **Simulated 100 fresh installs** (Tier A, code only): draw pitch sets for 100 install ids × 10 synthetic songs and report the largest share any genome cell gets.
- **Positions are relative.** The artist can reassign them, or scale boldness.

### 4.6 The pitch writer

- **One call writes three pitches** (the measured 589 s path). The divergence validator then retakes only a pitch that collides. H2b measures this against three sequential calls. (F14)
- **Prompt:**
  - each seed's axis values and anchors as hard constraints;
  - song notes; the Bible brief (artist words only);
  - the per-model attractor lexicon, labelled "avoid defaulting to";
  - other pitches' values.
- **No words (R10, Q3).** Each pitch writes its own `premise`, 150–400 words, *after* its seed is drawn. It is stored in the pitch with origin `brain`, never enters `project.bible` or `project.brief`, and is labelled "machine-written premise" in every downstream context.
- **Voice** is derived from the seed. No named auteurs, unless D11 atoms are chosen.
- **Format:** a schema with depth targets, plus a synthetic example written for a fictional song. The owner's bible is never read by product code.

```ts
interface PitchV1 {
  id; letter; seedId; parents?: string[]; premise?: { text; origin: "brain" };
  title; logline; idea; visualLaw; structure: { name; meaning };
  voice: { family; phrase; sizeAnchor; behaviour } | null;
  worldSentence; anchors: string[];                         // from the seed; B9
  places: { name; oneLine; kind: "built" | "natural" | "abstract"; timeOfDay; paletteGroup }[];
  palette: { nameId; hex; role; scope }[];                  // hex kept for legacy readers (R16)
  paletteArc: { sectionIndex; group }[];
  medium: { atomId }; capture: CaptureV1 | null;            // seed-fixed (B7)
  character?: { ageBand; build; dressEra; silhouette; being };  // seed-fixed when casting is open
  keyFrames: { title; sectionIndex; shot: ShotSpecV1 }[];   // exactly 4
  risks: { what; axis; evidence }[]; thinking;
}
```

Colours come from the named vocabulary (`style-space-colours.json`). Hex is looked up by code, never emitted by the brain.

### 4.7 The divergence validator (code)

1. Pairwise distance on landing axes is at least the floor.
2. **Convergent motif:** a content noun in all three pitches (fixture: "liquid").
3. **Template sentence:** a shared 5-gram (fixture: "As the chord shifts to B-flat major").
4. **Attractor rate:** tokens in the **per-model attractor lexicon**, measured from the centroid runs' noun frequencies and penalised from day one, plus the install's cliché lexicon. (Q5)
5. **Exemplar leak** (B4).
6. **Honours its seed:** medium, capture, character and anchors (B7, B9).
7. **Specificity proxies (REPORT; Q5):** concreteness and rarity from licence-checked norms (to verify), and the count of named materials and objects per 100 words.

At most 2 retakes per pitch. On persistent collision the sampler moves that seed further away.

### 4.8 Proofs, choosing, steering

- **Proofs (S7) use a reduced compiler (F4).** Medium treatment + capture + palette names in scope + the place's `oneLine` + key-frame shot words, on **klein base**. Proofs test whether **the medium lands**, not the final composition: places, wardrobe and finish sentences do not exist yet at the pitch gate.
  - *As built (2026-09-25, `pitchProofBlocks` in `lib/projects/planning/look-types.ts`):* `[Tags]` the medium phrase at its commas, `[Target]` the frame title, `[Design]` the key frame's words verbatim, `[Style]` the capture at its commas plus one `palette of …` clause naming the colours of the frame's place's group. The place's `oneLine` is **not** composed in this first build: the frame's words already name where it is, and whether a second description of the place helps or adds objects is unmeasured. Drawn on the concept lane's own engines — Z-Image Turbo, or FLUX.2 klein **4B distilled** where its weights are (the Spark's default) — not klein base. No pixel fingerprint gate yet; one proof set is one seed.
- **Cast identity moves to S11b,** after casting, as a design-gate check. It is dropped when there is no cast.
- **Pixel fingerprint.** Mean DINOv2 CLS plus a 16×4 hue and saturation histogram plus a grain proxy. `subject_identity.py` loads vits14; whether it runs in the Spark venv is to be verified. **It is a gate (Q4):** two proof sets inside each other's within-pitch spread are "the same film in different words", and the later seed is re-drawn.
- **Choosable in autopilot** only if:
  - zero BLOCK findings;
  - the medium lands in at least 3 of 4 frames (Q11, once gate-grade; until then, instrument I9 plus the co-pilot stop);
  - the fingerprint gate passes.
- **Autopilot choice:** `score = 0.35·land + 0.15·clean + 0.20·fit + 0.10·specificity + 0.10·novelty + 0.10·bold`, **sampled** by softmax at τ = 0.1 with the run seed. Every score and a code-composed reason are stored (D1).
- **Artist controls:** lock an axis; vary one axis; cross two pitches; bolder or safer; surprise me (Explore, each atom with its probe button); from the Library; from my references (VLM closed questions → axis *suggestions* only).
- **Album genome (#113):** an album may lock axes, including a library character. The owner's data, never a default.

### 4.9 Coherence across 50 panels and four lanes

| Lane | Compiled text, in order | Never contains |
|---|---|---|
| Sketch | frame phrase → shot words → props → place or facet paragraph verbatim → wardrobe final sentences (origin-checked, **form and pronoun, no name**) → contract (piece world, tonal light) → picture clauses → one idiom statement → fidelity | finish, capture, hex, per-place palette at piece scope, character names |
| Proof | reduced compiler (§4.8) | hex, names |
| Still (klein base; drawing as composition) | shot words → place paragraph → wardrobe (D5) → group finish → **per-shot depth and rim clause from the frame kind**: fill, detail, close → shallow focus allowed; open, wide, empty → none | identity-naming lines, contract `staging`, hex, names |
| Clip | the subject's one action → environment motion for active layers → camera travel toward named furniture; **medium phrase with or without, pending H4b** | camera equipment, stillness requests, names |

**Drift monitors** after every batch:
- paper-edge rate (I8);
- photographic drift (Q11);
- palette adherence (I9);
- clip grade drift, **with the medium classified on first, middle and last frames** (H4b; Q13).

### 4.10 Taste and novelty memory

- Stored in `one_shot_decisions` and artist-actor decision rows: chosen and rejected genomes, proof run ids, and later the artist's `reward`.
- **Only rows where the artist chose or rated count toward taste.** Machine choices never train the sampler. (R1)
- Local to the install, with a reset. No cross-user data.

### 4.11 House pulls to remove (shared Spark code only)

- `STORYBOARD_STYLE_DIRECTIONS` is replaced by sampler positions; the example structures are dropped.
- `STYLE_CATALOG_DEFAULT_IDS` is demoted to seed atoms.
- `zb-filament` and the pencil idiom become per-piece atoms, **keeping their ids resolvable**, because stored boards compose them into the sketch CAS (`storyboard-board-types.ts:2247-2256,2368`; R16).
- The synthetic energy arc is replaced by the measured plan, and the single `VOICE` by the seed voice.
- The 5090-only Qwen text is not touched.

### 4.12 Where "thousands" comes from, honestly

The nominal count before compatibility filtering is above 10⁹ combinations: about 30 landing media, 6 capture profiles, 40 world families, 25 embodiment families, 100 palette cells, 8 composition distributions, 6 pacing grammars, 10 structures, character-axis cells, and several thousand anchors.

**What limits it:**
- atom verification on klein base;
- the distance floor;
- **whether different users actually diverge, which only the cold-start cohort (G-C) can show.**

Until track M reports, divergence rests on world, anchors, palette, places, embodiment, pacing, camera, character and sketch idiom.

---

## 5. The Song Reader

### 5.1 What the product knows today

- The file, its duration, a typed `beatGrid` and optional `measuredBeats` (`types.ts:204-257`). No sections, energy, layers, lyrics or bars (deleted 2026-08-18, `5ef86bdf`).
- The tracker locked half-time on this song (87.59 BPM, drifting).
- Measured beats silently win (`project-song.ts:511-513`).
- Brain passes see only the duration.
- ffmpeg already exposes the Suno tag as `lyrics-eng` through `-f ffmetadata`: 25 of 25 shelf tracks carry it, 24 with bracketed headers.

### 5.2 Principles

- **Measurement decides time; the tag decides names and words.** Tag BPM only picks the octave. The tag declares 168 bars; the file has 156.5.
- It is a CPU instrument with `--selftest`, run with the GPU hidden. No model (D3).
- The measurement is immutable. Artist overrides are a separate layer.

### 5.3 Algorithm (`lib/qa/song_reader.py`)

As drafted: decode; band features (sub, low, mid, high, loudness); adaptive-hysteresis presence runs for drums, kick and sub; tempo from drum spans with octave candidates; a grid or per-span beat list with `inferred` drumless beats; downbeat; boundaries from presence change points snapped to bars, keeping 2-bar stops; descriptors per section; tag alignment; vocals "not measured".

**Plus (Q3):** whole-song descriptors. Chroma key and mode, spectral centroid, harmonic-to-percussive ratio, stereo width. All numpy, all recorded under `reading.descriptors`.

**Feasibility evidence:** one song, 11 of 12 boundaries (`scratchpad/sr/bands.py`).

### 5.4 Stored record

`ProjectSong.reading` is in no hashed snapshot (`types.ts:1369-1389`). The record is as drafted, plus `descriptors: { keyMode; keyConfidence; spectralCentroidHz; hpr; stereoWidth }`.

`beatSource?: "reading" | "measured" | "typed"`. **When absent, readers keep today's precedence**: measured over typed (`project-song.ts:511-513`). So no existing project changes behaviour (R16).

### 5.5 Song Map digest

One line per section plus paged lyric lines, never silently truncated. With no tag and no words, the digest is the brief. The directions gate becomes "(Bible complete) **or** (song reading accepted)". Machine premises are labelled by origin (R10).

### 5.6 Confidence and the song gate

As drafted:
- octave margin < 1.2 → a choice (artist) or tag/hats evidence (autopilot, recorded; stops if undecided);
- grid residual > 1 frame → beat list;
- boundary confidence < 0.6 → dashed, never merged;
- tag match < 0.5 → label stays a suggestion.

Artist UI: a section strip over the band waveform (drag, split, merge, rename, octave, downbeat, lock).

### 5.7 Pacing grammar: generative, Piece Law (Q11)

The four fixed rows drafted earlier cannot reproduce the approved rhythm. `breath` would give "Centre gift" 2–3 panels where the board used 5. The approved board varies holds *inside* sections (§1.2). Four rows shared by every drum-and-bass film would also be a recognisable edit template.

```ts
interface PacingV1 {
  byClass: Record<"sparse" | "build" | "full" | "stop", { barsPerCut: number[]; weights: number[] }>; // e.g. full: [2,3,4] w [.5,.3,.2]
  withinSection: "uniform" | "alternate" | "brain";   // "brain": the writer picks each slot inside code-enforced totals
  crossBoundary: boolean;                              // a panel may bridge a section boundary (declared per panel)
  innerCutPositions: ("downbeat" | "beat" | "anticipation")[];
  fractionalEnds: boolean;
}
```

- `partitionBars(B, pacing, maxBars, rng)`: code samples slot lengths from the class distribution, or accepts the writer's choices, and enforces the section total.
  - The writer's choices survive the 0.01-bar rounding it was shown (2026-09-25; 10 of 12 PACE notes on the Spark's plan were a rhythm that added up to the bars shown): each interior cut within 0.02 bar of a bar line is put on it, and the LAST slot takes the section's remainder. Never the first: every interior cut is a running sum, so a residual folded into the first slot moves every cut after it off its bar line.
  - `maxBars = floor(16.04 s / bar)` (11 at 175 BPM; `ltx-timing.ts:121`), never under 1 s.
  - Bridging and off-bar inner cuts are Piece Law options, checked by T4 and T7.
- Holds are stored **exactly** as bars × bar length. The quarter-second rounding is bypassed when `panel.plan?.timing === "bars"`, so older boards read unchanged.
- **Acceptance:** a declared grammar plus the reading can reproduce the approved bar mix (section 3: 2, 3, 3, 2, 3, 3; "Full relay": 2 × 8), not only the section totals.

Director boards size themselves from the song.

### 5.8 Cut v2

As drafted. Five causes compound on `decdcc9d` (206.125 s against 214.75 s; the drop 5.5 s early).

**The fix:**
- absolute cut times;
- section cuts on downbeats, inner cuts on beats (or declared anticipation);
- frame quantisation;
- take = 1 + 8·ceil((n + h − 1)/8);
- trim at export, never stretch; master length = song;
- a2v head surplus.

**Added (R6).** The cut plan is **stored** (slot, take per shot). `planStoryboardShots` reads each planned shot's duration from it, so a refresh after a cut re-derives the same `durationSeconds` and reports zero stale shots.

**Tests:** the survey's nine, plus "apply cut v2, refresh, zero stale". Existing contracts change under D4.

### 5.9 Before the reader runs automatically (H15)

- Synthetic selftest.
- 5 shelf songs labelled with the spectrogram opened, 2 checked by the owner by ear.
- Boundary recall ≥ 0.9 within ±1 bar, ≤ 1 spurious per song.
- Correct octave on all five.

---

## 6. The production-design bible

This captures the **format** of the owner's bible, never its content.

### 6.1 Format map

As drafted:
- project controls → settings + `pieceRules`;
- style lock → genome, palette groups, light, finish;
- character locks → presence wardrobe (**origin-checked**) + reference pixels;
- location locks → `PlaceV1` verbatim;
- props → `PropV1`;
- camera dictionary → `CameraDictionaryV1`;
- action and motion map → `pieceRules.actions*` + `BeatMapV1`;
- negative block → positive substitutes, never appended;
- dual-world grammar → `montage`;
- shot template → `ShotSpecV1`;
- screen time → section plan.

### 6.2 Schemas

```ts
interface PieceRulesV1 {                             // DERIVED BY CODE from the accepted genome (Q19); the brain may only
  maxPeoplePerShot: number;                          // propose a recorded, lintable diff that the gate shows
  figurelessShare: { min: number; max: number } | null;
  castSizeFloor: "any" | "waist-up" | "mid-thigh";   // Piece Law, not Model Law
  facePixelBand?: { minPx: number; maxPx: number };  // §8ak: ~205px sits in the place, 288-295px reads pasted; a hypothesis per idiom
  headAngles: { turn: HeadTurn; weight: number }[]; toCameraShare: number;
  placementMix: { left: number; right: number; centre: number };
  inFrameGazeShare: number;                          // the recipe's "gaze at a named thing IN frame" (Q2 found this undelivered)
  actionsAllowed: string[]; actionsForbidden: string[];
  moodsForbidden: string[]; imageryForbidden: string[];
  allowLettering: boolean;
  sizeMix?: Partial<Record<ShotSizeOrFill, number>>; onePointMaxShare?: number; motifMaxShare?: number;
  compositionClusterMaxShare?: number;               // V9
  screenTime?: { cast: number; presence: number; world: number };
  hard: string[];
  source: Record<string, "artist" | "bible-quote" | "sampler" | "brain">;
}
interface PresenceV1 {
  people: { characterId: string; pronoun: string; form: string;           // "a man"; the name never reaches render text
            wardrobe: { text: { upper: string; full: string; hand: string; back: string };
                        origin: "artist" | "bible-quote" | "brain-proposal" | "casting-source";
                        confirmedBy?: "artist" | "vlm-gate-grade"; confirmedAgainstSha256?: string } | null;
            relativeScale?: string; sections?: number[] }[];
  nonPerson: { name: string; renderedAs: string; phrases: string[] }[];
}
interface PlaceV1 {
  id; name; kind: "built" | "natural" | "abstract";
  paragraph /* target 30-90 words; REPORT outside; no lower refusal (F13, R13, Q2) */;
  practicalLights: string[];    // required for built places at night; optional otherwise
  furniture: string[];          // optional; each entry verbatim in the paragraph; >=3 recommended for gaze and destinations
  timeOfDay; paletteGroupId; surfaces: ("dry"|"wet"|"water")[]; allowedSections: number[];
  facets: { id; subject; paragraph /* target 30-70 words */ }[]; locationId?: string;
}
interface PropV1 { id; phrase; sizeAnchor; allowedPlaceIds: string[]; maxShare: number; kind: "object"|"light"; nearHead: "never"|"allowed" }
interface CameraDictionaryV1 { moves: {...}[]; lightPhrases: { id; phrase }[]; angles: { id; phrase; status }[] }
interface BeatMapV1 { rows: { layer; source: "measured" | "tag"; worldMotion; placeIds }[] }
```

**Wardrobe provenance (R2).** The text brain never sees the reference image, so its wardrobe prose is a proposal only.
- **Composed into render text only when** the origin is `artist` or `bible-quote`, or it is confirmed.
- **Confirmed** means one of:
  - the artist accepted it against the adopted reference; or
  - in autopilot under D9, each garment passes a gate-grade closed VLM question on the adopted reference.
- `casting-source` means the words that *drew* the reference. They still need confirmation, because the model may not have obeyed them.
- With no confirmed wardrobe, **no wardrobe is composed**, and the cast panel carries a P15 REPORT (a BLOCK in autopilot).

The approved board's bounds, for reference: place paragraphs 32–82 words, water 32 with no practical lights, the white space one furniture item, facets 36–39. The drafted 35–110/60–100/≥5-furniture bounds would have refused the board's most distinctive places. Facets shorter than 40 words were what *fixed* the road drag.

### 6.3 Validators

**Place paragraph:**
- word count as a REPORT target;
- listed lights and furniture appear verbatim;
- no person words or names;
- no composition clause (S8);
- no lettering nouns (W1) unless allowed;
- no jargon nouns (W2);
- time words agree with `timeOfDay` (S5);
- wet words only with wet or water surfaces (S7);
- **no undeclared content noun shared with 3 or more other place paragraphs** (V10, the "liquid channels" case).

**Wardrobe:** final sentences only (W10); the back variant names nothing on the front (P7); drift (P8); provenance (P15).

**Non-person presence:** passes the person lexicon (A5).

**Finish sentence:** one medium; no brands (W3); no quality or process tokens; no surface treatment unless every place in scope is wet; no hex; **S2, S3, S4 and S12 applied** (it is shared across a group; Q9).

**Beat map:** motions name things in the listed places; measured layers only.

### 6.4 Contract derivation (Director boards; replaces the raw copy at `store.ts:5266-5274`)

| Field | Derived as |
|---|---|
| `world` | the piece world sentence |
| `staging` | `""` |
| `light` | the tonal light law, S12-clean (no "subject", "rim separating…", "bokeh", depth-of-field words) |
| `filmLook` | **piece-wide grade words only.** Any hue word must be in the **intersection** of every palette group's names (S6). **Capture never enters it**, because on a colour medium `filmLook` composes into every sketch (`storyboard-board-types.ts:3106-3116`; Q9) |
| `tags` | the medium's format tags (never reach the sketch) |
| `styleTags` | the idiom's derived treatment, or `""` |
| `finish` | legacy `unset` |

- S1–S13 must be clean before the write.
- Hand projects keep today's choose behaviour, but choose, lock-concept and contract PATCH now return findings (§8.3).
- **H9:** compare a derived contract against the approved one on 6 panels × 2 seeds, opened side by side, before Director boards switch.

### 6.5 Sub-pass order

style → presence → casting → cast proof → place (one per place) → props → camera → beat map.

### 6.6 Bring-your-own bible (`design-import`)

- Every kept string is a verbatim quote of the paste.
- Validator failures are **flagged, never rewritten**.
- Imported artifacts are **locked by default**. The design escalation (§9.5) never rewrites a locked or imported place, and in autopilot a flag on one stops the design gate (R7).

---

## 7. Shot writer and mechanical composition

### 7.1 Section plan

As drafted, with:
- `slots` from §5.7;
- optional per-slot `bridgesBoundary`;
- arc labels keyed by `sectionIndex` (T8).

### 7.2 Shot Spec

```ts
interface ShotSpecV1 {
  sectionIndex: number; slot: number; beat: string;
  placeId: string; facetId: string | null;
  presence: { kind: "none" } | { kind: "anonymous"; what: string }
          | { kind: "cast"; characterId: string; wardrobe: "upper" | "full" | "hand" | "back" }
          | { kind: "cast-distant"; characterId: string };      // H22: lead small in the landscape; offered only after it lands
  frame: { kind: "size"; size: "wide" | "medium" | "close" | "detail" }
       | { kind: "fill"; subject: string; viewpoint: "above" | "below" | "level" | "side" }
       | { kind: "open"; distance: "extreme-wide" | "wide" | "medium" }
       | { kind: "overhead"; subject: string };               // NOT emitted in Director mode until H10 lands (P17)
  placement: "left" | "right" | "centre" | "unset";
  head: "profile-left" | "profile-right" | "three-quarter-left" | "three-quarter-right" | "from-behind" | "to-camera" | null;
  gazeTarget: string | null;            // a furniture or prop noun IN the frame
  action: string | null; props: string[];
  words: string;                        // 20-60 words target; REPORT outside (the approved board has 64 and 76)
  motion: { subject: string | null; envStems: string[]; move: string; destination: string | null };
  endFraming?: { frame: ShotSpecV1["frame"]; words: string };   // Q13: a second sketch at the target framing -> bridge lane
  lane: "i2v" | "cinemagraph" | "bridge" | "slow-motion";   // STORYBOARD_PLANNED_LANES; settled by directorLaneRefusal (§7.7)
}
```

The writer sees places as id, name, kind, furniture, lights, **timeOfDay and palette-group colour names**, never the paragraph (Q16).

### 7.3 Phrase bank (Model Law = "this wording lands for this intent")

- Each slot holds **several wordings**, each with a `measuredRef` or the status `hypothesis`.
- The run seed chooses among the wordings that **land** on the target engine, so one posing fix does not yield one composition (Q2).
- Director mode emits only `lands` wordings.
- A frame kind with no landing wording is not offered (P17).

| Slot | Wordings (examples) | Status |
|---|---|---|
| fill | "{Subject} fills the entire frame from edge to edge, seen {viewpoint} at very close range." | recipe revision 2 fixed most cases; failed on tubes and a puddle (06, 21): **H10** |
| profile | "his face in profile turned toward the {right\|left} edge of the frame"; alternatives to measure | **hypothesis (H21)**: revision 3 changed several things at once (R14) |
| three-quarter | "in three-quarter view facing the {left\|right} of the frame"; alternatives | **H21** |
| from behind | "seen from behind" | **H21** |
| placement | "at the {left\|right} third of the frame"; "near the {left\|right} edge"; "in the {lower} {left} of the frame" | **H21** |
| gaze | "{pronoun} eyes on {gazeTarget}", with the target **in frame** | revision 2 fixed 6 of 8 frontal panels, confounded: **H21** |
| silhouette | only from behind, or a figure ≤ 1/5 of the height | §8ac; 02 failed: **H10** |
| overhead | "Seen from directly overhead, looking straight down at {subject}" | failed on 37 and 47: **H10**; not offered |
| size | existing `STORYBOARD_SHOT_SIZES` clauses | §8u, 6/6 on klein |
| low, high, canted | not offered | §8u fails |

**Head angles, placement and in-frame gaze are Piece Law distributions** (§6.2). V rules check the board against the declared mix. P rules check a panel only against its own declared intent.

### 7.4 Composer (`lib/projects/planning/compose-panel.ts`, pure)

```
sketchPrompt = framePhrase + placement/head/gaze phrases + words + prop phrases
             + (facet ?? place).paragraph   (verbatim)
             + (presence.kind === "cast" && wardrobe confirmed ? wardrobeSentences(form, pronoun, view) : "")
panel = { beat, sceneNumber, holdSeconds: bars × barSeconds (exact),
          shotSize: frame.kind === "size" ? frame.size : "unset",
          subjectPlacement: placement, subjectPosture: unset,
          castExcluded: presence.kind === "none" || presence.kind === "anonymous", camera: "static",
          plan: { artifactId, slot, placeId, facetId, presence, composerVersion, timing: "bars", composedSha256 } }
```

- **Names (R3, Q14).**
  - Cast references compose as `form` and `pronoun` ("The man…", "He wears…"), never the name.
  - The bulk still lane measured a named person at identity 0.218 against a 0.343 stranger floor, and a bare name rendered as a logotype (`still-direction-bulk-server.ts:83-86`).
  - Noun-names ("Moth", "Salt") would be drawn.
  - The approved board names Zero in 23 of 51 sketch prompts. H20 measures names against form in sketches before that is judged.
- **`plan` sits outside the sketch CAS token** (`storyboard-panel-contract.ts:98-151` picks id, sketchPrompt, seed and the three axes), so no stored digest moves.
- **Budget** ≈ 1,400 characters, under 2,000.
- **All or nothing, for real (F12).** A new `replaceStoryboardSection(projectId, sceneNumber, panels, expectedUpdatedAt)` replaces a section under one `withLock` and one `writeDb`. Today add, delete and reorder each lock and write separately (`store.ts:4631,4918,4877`).
- The cast list comes from official cast only.
- **Hand edits are detected (R7).** If `sha256(panel.sketchPrompt) !== plan.composedSha256`, the panel is **artist-edited**:
  - the plan's structured claims (presence, head, gaze, placement) are dropped from linting, leaving text rules only;
  - `recomposeFromPlan` refuses it without a per-panel confirmation;
  - the panel PATCH route records an `artist-edit` version of that section's `plan.shots`.
- **Re-composition** on a place change says "N panels will redraw; M are hand-edited and will be left alone" before the artist accepts.
- **Acceptance tests (R13, Q10, F13).**
  - Hermetic, in `npm test`: synthetic Shot Specs that exercise **every** phrase-bank, props, presence and wardrobe branch compose to expected text.
  - **Local script, not a gate:** `scripts/director-recipe-roundtrip.mjs` GETs `decdcc9d`. With words carrying the full recorded text, concatenation reproduces the 51 stored prompts. With structured fields back-filled from a hand-labelled mapping, it reports the textual diff. It reads the owner's board, so it never runs in CI.
  - A sample of 6 panels is re-sketched from the structured path at two seeds and opened.

### 7.5 Presence semantics

| Kind | Store | Rule |
|---|---|---|
| `none` | `castExcluded: true`, `shotSize: "unset"` | P1; person lexicon |
| `anonymous` | `castExcluded: true`; a size is allowed | no cast name or wardrobe (P2) |
| `cast` | normal cast | P3–P5, P9, P15 |
| `cast-distant` (H22) | normal cast; the identity reference is bound; `castSizeFloor` does not apply | offered only after H22 shows identity survives at small scale by wardrobe and silhouette |

Panel 02 is a P2 finding: named, dressed and `castExcluded`. It is recorded as a known defect in the fixture, not as a new presence kind (R13).

**Empty panels with a figure clause** get an opt-in board field, `figurelessFraming: "empty-clause"`, after H11. It becomes a **required argument** of `storyboardPanelSourceSnapshot` and of the keyframe composer at `storyboard-shot-plan.ts:645`, with every caller updated, because the snapshot's own comments record defaulted arguments causing permanent CAS divergence. Legacy boards pass `"none"` and keep every hash. (R16)

### 7.6 Stills (R4)

`composeDirectorStillText(panel, design)` is a pure function whose output is the direction's **`exactInstruction`**. That is the existing field the recipe used (`ytg5.py:117-124`; validated at `artist-still-direction-server.ts:66`).
- **Instruction:** panel words, form and pronoun with no name, + wardrobe per D5 + group finish + the per-shot depth and rim clause.
- **Contains no "Use Image" line of any kind.**
- **Draft:** `composition.source: "drawing"` (the panel art by hash). Identity views are chosen by wardrobe: body for full and back, source for close and medium.
- **Engine:** `stillEngine: "flux2-klein-base"`.
- **Path:** submitted through the existing preview and accept route.

**Not implemented as a case of `composeUnattendedStillInstruction`.** That function composes "Use Image 1 for the composition, viewpoint, placement and pose." for any non-`words` source (`artist-still-direction.ts:151-156,236-254`). The one measured success, 2026-09-24 shot 0, bound **no** composer line. Whether that line helps with a drawing is H13b.

**Guard.** `tests/unattended-still-instruction-names-no-images.test.mjs` is extended to read **every** server that previews and accepts without a person: `still-direction-bulk-server.ts`, the new Director stills server and `experiment-server`. None may reference `composeStillDirectionDraftInstruction`, and `composeDirectorStillText` is asserted to contain no `Use Image`.

**Before autopilot accepts Director stills: H13b.**
- Drawing as Image 1, solo and two-identity, two seeds, with and without the composition line.
- Images opened, hands and edges checked.
- Until then the stills gate stops for the artist.

The bulk drafter's default (whole `shot.prompt`, "Use Image 1 for the place", `artist-still-direction-authority.ts:147,175-177`) remains for hand projects. Scene 1 first (#171).

### 7.7 Motion and lane (plan-owned; R6)

- **Motion text.** For a planned panel, `planStoryboardShots` composes `motionPrompt` from `panel.plan`: the action, environment lines for the section's active layers, and travel toward the destination. The cinemagraph trigger is added when the lane is cinemagraph, visible in the bound text.
  - The build writes it; refresh compares against it.
  - Today's `composeStoryboardMotionPrompt` path (the whole sketch prompt prepended) is kept for unplanned panels.
  - `storyboardShotRefreshPatch` (`storyboard-shot-plan.ts:884-910`) and the refresh writer (`storyboard-build-server.ts:472-473`) need no new owner: the plan is the owner.
  - **Nothing PATCHes `motionPrompt` or `durationSeconds` from outside the plan on a Director project.** The recipe's direct PATCH (`ytg5.py:172-196`) would read stale on every refresh, flip back when the guided script offers the refresh (`guided-script.ts:323-334`), and stale the clips through the LTX snapshot drift check (`ltx-reference-snapshot.ts:936,969`).
- **Lane** is written by the build from `panel.plan.lane` and is part of the refresh patch for planned panels. One pure rule, `directorLaneRefusal` (`director-motion.ts`), decides it for the plan passes and the build alike; the clip's words are composed for the lane the shot renders on (2026-09-25). The build judges a bridge against the panel whose shot its shot LANDS ON -- the next shot by index in its scene, the order admission and the batch read (`storyboardLandingPanelIds`), which a board built in more than one pass, or a deleted shot, does not keep in board order -- and judges both pictures as they will render: a cast member the still will not bind (the panel's "nobody in this panel", or a character the library no longer holds) is an uncast figure. A panel whose words a person has since edited is no longer the plan's; the refresh that writes those words takes a bridge or speed pin the plan left back to two-stage (`revokedLtxPackageId`), and leaves a lane the artist sets afterwards alone:
  - `bridge` → `ltx25-i2v-bridge`. The take ends on the NEXT shot's keyframe (`journeySuccessor`, §8bq), not on a drawn `endFraming`. Only onto the next panel of the same scene, in the same place and facet, at another distance along one line of sight (a change of angle held its opening and cut, measured once on the Spark), with the same cast member in both or nobody in both (nobody-to-nobody is a proof arm), and with a subject or world line left to say. Its clip carries no camera sentence;
  - `slow-motion` → `ltx25-i2v-speed` (§8bk), with someone in shot and a subject action; no camera sentence and no speed word;
  - world-only with no travel → `cinemagraph`, **after H17**; until then it is recorded and renders two-stage;
  - `i2v`, and any lane the rule refuses → two-stage, with its camera sentence;
  - never a2v for beat sync (§8br).
- **A kept bridge clip goes stale with its landing.** The adopted take records the shot it lands on and that shot's keyframe (`Shot.clipLanding`, from the Run's `bridgeEndSource`); when the landing still is retaken, cleared or deleted, or the landing no longer follows it, the shot's readiness says `bridge-landing-changed`, the render batch and the clips verb take it again after its landing (an approved one is only said), and an export says which (`bridgeClipLandingChange`).
- **A landing's still is an EDIT of its opening's still (§8bw, 2026-09-25).** A bridge interpolates only what differs between its two pictures, so a separately drawn landing arrived as a dissolve or a cut, and an edited one transformed in place. A slot the plan marks as a landing (`plan.landing: { change, keeps }`, optional on read) is bound by `bindDirectorStills` with ONE composition input, the accepted still of the shot before it in its scene (the `landing` origin: that shot, the Run that drew it, its bytes; `journeyPreviousInScene`), no identity reference (the preview holds both shots to the same cast), and `composeLandingInstruction` as the whole instruction ("<change> The <keeps> stay exactly as they are.", nothing else, no word about an image). It is refused, naming the shot to render first (`awaitingShotId`), while that still does not exist, is being drawn, or is itself out of date; it is never drawn from its own words or drawing. Unlike a plate, the input stays bound to the opening: redrawing the opening's still stales the landing's direction (`stillDirectionInputConflict`) and, through the record its adopted still keeps (`Shot.keyframeOpening`), its still (`landingStillOpeningChange`: readiness `landing-opening-changed`; the batch and the stills verb draw it again), and a retaken landing then stales the bridge clip through `bridgeClipLandingChange`. The lane rule lets a bridge land on a well-formed landing in the same place, facet and FRAME with the same presence (never an uncast figure), and judges every other pair by the same-view rule above. The render batch walks a chain holding a derived landing FORWARD: the opening's still, then the landing's direction bound from it (the batch owns its shots between child jobs, `withRenderBatchShotSourceMutation`) and its still, then the bridge clip, which waited for it.
- **SET PIECES REPLACE THE SECTION'S "BRIDGE" TREATMENT (2026-09-26; MEASURED_REFERENCE §8bw, §8by).** A bridge between two separately drawn pictures arrived as a hard cut or a dissolve; one between an opening and a klein plate edit of it transformed in place, 24 of 24 on the Worlds night. So a bridge is planned only as a SET PIECE: an opening, a derived landing and an 8 s event bridge between them.
  - **The pitch** names three to five set pieces (`look@2`): `{sectionIndex, name, placeName, substrate, change ("... is now ..."), kind}`, the kind one of the recipe's eight (gather, burst, rise, ignite, transform, leave, reframe, return); every place carries a scale (vast, room, close), with at least one vast place and two scales (PLACE-SCALE, asked once).
  - **The section plan** (`section-plan@3`) gives a section at most one set piece, `{name, kind, placeId, facetId, scale: headline|small, idea, slot}`, in one of the section's places (refused otherwise). Every section at the song's top two energy ranks that can hold one carries a headline set piece (SETPIECE-PEAK, asked once, replacing PEAK-PLAIN); a quiet section long enough gets a small one (SETPIECE-MISSING, said). One place over 40% of the song is asked again once, over a third said (PLACE-SHARE, replacing V5). One kind in more than a third of four or more, the same place and scale twice running, and the Worlds' template in most set pieces are said (SETPIECE-KIND, -REPEAT, -TEMPLATE). A section's own lane is `i2v` or `slow-motion`; a "bridge" treatment is settled to cuts and said (LANE-SETTLED).
  - **Code owns the set piece's time** (`partitionBars` with `setPiece`): slot 0 is the bridge, whole bars nearest 8 s, within 6-12 s where the section allows and never outside 4.1-16.04 s; slot 1 is the landing, a take of its own; the rest come from the pacing, and the slots add up to the section exactly (T4). A section too short for both drops its set piece and says so (SETPIECE-SHORT).
  - **The shot writer** (`shots@2`) writes the opening with an `event: {change, keeps, motion, after}` and answers the landing slot with the placeholder `{"slot": N+1, "landingOf": N}`. Code derives the landing (`deriveLanding`): the opening's place, facet, frame, presence, placement, head and props; action none; the change as its words; the after line as its world motion, said whatever the section's layers are (a landing's take is the event's aftermath, then the opening's move); `landing: {change, keeps}`, the keeps completed with the place's furniture and lights that the opening's composed words show (a facet's paragraph replaces its place's, so a facet view adds only what the facet names), whose head noun the change does not name and no keep already names (KEEP-ADDED, said; review 2026-09-26). A landing written anyway is replaced (LANDING-DERIVED); an event on another slot is dropped (EVENT-DROPPED); an opening with no event is asked again (SETPIECE-UNSHOT). The opening is put on the bridge where this machine renders it; elsewhere it is two cuts, said once (SETPIECE-HOST). The event is held to the recipe's measured word rules (EVENT-NOW, -REMOVAL, -CAMERA, -BODY, -RELATION, the prose checks, EVENT-LENGTH; talk about the inputs, REF, is a BLOCK in an event, since its words are bound unattended), and to its picture: a keep that is not in the opening (KEEP-ABSENT, facet-aware), a change that names nothing in it (SETPIECE-SUBSTRATE), an opening whose composed words already show the change's new state (SETPIECE-SHOWN, asked once), and a person as the thing that changes (SETPIECE-PERSON). A partial retake of the opening re-derives its landing and never asks for it; so does the text revision (`revise-panel`), which sends a landing's finding to its opening; and an artist's edit of the shots re-derives the landing from the edited event and composes the card's words again, refusing an edit of the landing alone (`reconcileSectionShotsEdit`).
  - **The bridge's clip is the event line**, word for word, with no subject line, world line or camera sentence (`directorMotionParts`); a plan with no event composes exactly as before. The composed section records each slot's still words (`stillPrompt`: `composeDirectorStillText`, or `composeLandingInstruction` for a landing) and the set piece it shoots (`PlanShotsV1.setPiece`), and the planning card shows them before any GPU work: a lane chip per slot, "Still:", "Edit of slot N:", "Clip:", and a "Set pieces" list that gains the stills and the bridge clip once the board's shots render.
  - **The batch** draws the opening's still, binds the landing from it (on the opening's still model where this machine draws with it), draws the landing, then the bridge clip, whose colour criteria are skipped because the event IS a colour change (`clipQaVerdict` with `eventBridge`; the identity-morph criterion stays). The storyboard never sketches a derived landing; it shows the opening's drawing and the change.
  - **Every other path agrees with the batch (review 2026-09-26).** The Still step's Generate (`enqueueProjectRenders`) binds a planned landing from its opening's still just before admitting it, and refuses in the binder's own words, naming the opening, until that still exists. A bridge clip is refused at admission onto a landing edited from an earlier still of its opening (`landingStillOpeningChange`), on every clip path. The bulk still-direction lane leaves a planned landing to the Director (`left-to-director`) rather than drafting it from its words.
- **The plan asks for lanes and settles them (2026-09-25).** Only the lanes this machine renders are offered (`directorLanesOffered`: i2v everywhere, bridge and slow motion on the Spark).
  - The section plan gives each section a TREATMENT (slow motion or cuts; a bridge is a set piece's, above) and reads the pitch's idea, key frames and voice. A treatment not offered is planned as cuts and said; slow motion in most sections is said (TREATMENT-SPREAD).
  - The shot writer is offered the same lanes, told the section's treatment, and asked for one to three whole-body verbs, nothing touched, never a lean. Its check settles each slot's lane with `directorLaneRefusal` against the next slot (`settleLanes`: LANE-SETTLED, LANE-HOST) and STORES the settled lane, so the board and the build see what renders. A slow-motion line naming a speed, or an action too small to slow (a lean, a weight shift), is asked again for that slot once (SLOWMO-WORDS, SLOWMO-STILL); a bridge or slow-motion treatment that no settled slot keeps asks the whole section again once (TREATMENT-UNSHOT). A once-finding asks only the retake it earned, so a spent one never widens a later one-slot retake. A lane spelled as the prompts say it ("slow motion", "cuts") is read as that lane, and a word that is no lane is a cut, said (LANE-UNREAD), never a refusal of the whole answer. A subject line naming a class or a relation where the place's thing belongs ("a piece of the furniture", "one of the lights") is asked again (MOTION-PLACEHOLDER, §8bo). A retaken landing of a kept bridge is told, in code terms, the place, facet and presence it must keep.
- **H12** measures motion text with and without the place paragraph and wardrobe before the default changes.
- **Travel-hold cap (Q8).** Until a bridge lane has an end frame, a travel move's hold is capped per move family (T12), because moves overshoot within 5 s (§8r, §8bo).

---

## 8. Deterministic checks

### 8.0 Engine, segments, findings

- **One owner per rule family (R12).** `lib/projects/board-lint.ts` **composes the existing owners**: `prompt-advisories.ts` (including `transformed-copy` at `:143-149` and the camera-equipment list at `:69-74`) and `storyboardStyleContractAdvisories`. It adds only new rules. A rule needing a changed regex (W6's object constraint) changes it in the owner, so the panel editor and the server never disagree.
- **Vocabularies** live in `board-lint-vocabulary.json`, so open-source users can extend them.
- **Segments:** `composeStoryboardSketchPromptSegments()`, `composeStoryboardKeyframePromptSegments()` and a still and motion equivalent return `[{source, text}]`.
  - **Hermetic test:** joined segments equal today's composer output byte for byte on synthetic boards covering every branch.
  - **Local script:** the same on every stored board, reported, not a gate (R13).
- **Findings** go to `board_findings` (§3.1), keyed by board content sha.

```ts
interface DirectorFinding {
  code: string; layer: "L0"|"L1"|"L2"|"L3"|"L4"|"L5";
  severity: "block" | "gate" | "report";
  scope: { kind: "board"|"section"|"panel"|"contract"|"place"|"still"|"clip"|"song"; id: string | null };
  segment?: string; match?: string; expected?: string; observed?: string;
  measuredRef: string; calibration?: { precision: number; recall: number; n: number; set: string };
  retakeClass: "none" | "seed" | "words" | "structure" | "design"; runId?: string;
}
```

**Severity:**
- **BLOCK:** approval and build refuse. A person may acknowledge with a recorded note; autopilot never can.
- **GATE:** autopilot must clear it through a retake or the reviser; a person sees an advisory.
- **REPORT:** shown, never blocking.

### 8.1 Rule catalogue

Each rule: *code · rule · severity director/artist · prevents · precision note on `decdcc9d`.*

**S · shared text**

| Code | Rule | Sev | Prevents · note |
|---|---|---|---|
| S1 | Character name in a contract field, setting or place | block/block | strangers in uncast panels; `e20174a7` staging |
| S2 | Person noun + position or blocking word in the contract | block/gate | one two-shot on 40 of 54 panels |
| S3 | Conditional within 8 words of a person or framing word | block/gate | "where a figure is present"; `e20174a7` |
| S4 | Shot-size vocabulary in the contract or in conflict with a panel size | block/gate | staging turning close-ups into wides; must not fire on "anamorphic widescreen framing" |
| S5 | Time-of-day words at piece scope while places differ; place-scope disagreement | block/gate | sunrise-horizon `filmLook` |
| **S6** | **A hue word in any piece-scope field that is not in every palette group's colour names** (restated from "hue near a place noun"; Q9) | block/gate | the sunrise leak; **fires on the approved `filmLook` "purple and cyan" against the white and dawn groups**. The purple tint on dawn panels 26–30 is to be confirmed at full size |
| S7 | Surface treatments at piece scope or in a place that is not wet | block/gate | droplets; wet place paragraphs out of scope |
| S8 | Composition vocabulary in a place or shared field | gate/report | one-point drag; fires on the coast paragraph (true) |
| S9 | Scene setting > 240 chars refused at write | block at write | silent truncation (`store.ts:4310`) |
| S10 | Negation in a shared field | gate/report | §8bb |
| S11 | Garment or appearance words in a contract field | block/gate | `e20174a7` |
| **S12** | **Subject-presupposing or depth language at piece scope:** "the subject", "one sharp subject", "bokeh", "depth of field", "rim … separating the subject", "foreground/background" (new; Q9) | gate/report | **fires on the approved `staging` and `light`**, which compose into all 51 sketches including the 28 figureless (`storyboard-style-contract.ts:409`) |
| **S13** | S2, S3, S4 and S12 applied to **finish sentences** | gate/report | finish is shared across a group (Q9) |

**W · words that get drawn** (every composed surface, attributed to its segment)

| Code | Rule | Sev | Note |
|---|---|---|---|
| W1 | Lettering nouns (sign, signage, billboard, poster, label, menu, price, placard, banner, marquee, screen, monitor, display, newspaper, number plate, scoreboard, clock face, graffiti, lettering, logo); off when `allowLettering` | gate/report | "payphone" and "pumps" not listed |
| W2 | "key" as a noun, kicker, flag, gel, scrim, bounce, softbox, snoot, c-stand; tripod, dolly, crane, jib, boom, slider, gimbal, steadicam, rig, camera body. "low key/high key" REPORT only | gate/report | extends the existing equipment list |
| W3 | Camera and lens brands; quality tokens; film stocks only in a finish | gate/report | "shot on Arri Alexa 65" |
| W4 | Process words in medium, capture or finish | gate/report | – |
| W5 | Halo geometry within 40 chars of above/over/around + head or person | gate/report; block when religious imagery is forbidden | 22 rev 2; 42; revision-3 wording on 22 stays silent |
| W6 | Transformed copy *of a person* (in the `prompt-advisories.ts` owner) | gate/gate | 12 raw hits become 0 |
| W7 | Negation on composed text | gate/report | panel 29 "no inner detail" is an allowed exception |
| W8 | Colon label in picture or motion text | gate/gate | – |
| W9 | Hex | block/gate | – |
| W10 | Garment sentence continuing past its last garment noun | gate/gate | §8ab |
| **W11** | **Identity-naming image lines only** (`/Use Image \d+ for (?:subject \d+'s\|the subject's) identity/i`, the test's family) in any unattended accept (narrowed; R4). Place, composition and treatment lines are measured questions (H13b), not lint | block/report | §8k |
| W12 | A named influence or artist name not in a verified atom; **established lighting and technique terms are exempt** (Rembrandt lighting, chiaroscuro, sfumato…) (Q15) | gate/report | approved panel 05 stays silent |
| W13 | Hands on a surface or object; forbidden actions | report (gate if forbidden) | panel 18 fires; its hand is good |
| W14 | Relational destination in motion | gate/report | §8bo |
| W15 | Stillness request in the camera segment | gate/report | "He stands still" stays silent |
| W16 | Viewpoint words known to be ignored | report | 37, 47 |
| W17 | "silhouette" for a face-forward person | report | 19 raw hits become 2 |
| W18 | Forbidden moods in brain-written fields | gate/report | – |
| W19 | A second rendering statement | block/gate | – |
| W20 | Object shot type with no fill phrase | gate/report | – |
| W21 | Character name in motion text | report | – |
| **W22** | **Cast or library name in any sketch or still segment** (new; R3, Q14) | gate/report | fires on 23 of 51 approved prompts, recorded as the recipe's choice pending H20 |

**P · panel structure and presence**

| Code | Rule | Sev |
|---|---|---|
| P1 | Empty panel whose composed text contains any figure clause (incl. "The hands and the equipment", `storyboard-board-types.ts:1554`) | block/block |
| P2 | Cast name or cast wardrobe on a `castExcluded` panel | block/block (acknowledge allowed) |
| **P3** | **Only where a panel declared a non-frontal head or a placement:** structure or composed text contradicting the declaration (R15) | gate/report |
| P4 | Person panel with size, head or placement undeclared | report/report |
| P5 | Gaze target or destination not in the place furniture, facet or props; **gaze target outside the frame when `inFrameGazeShare` requires in-frame** | gate/report |
| P6 | Empty close, detail or fill without the fill phrase | gate/report |
| P7 | Back view whose wardrobe names the front | gate/gate |
| P8 | Wardrobe drift across panels | gate/report |
| P9 | Cast panel wider than `castSizeFloor` (existing `cast-staged-too-wide`) | gate/report |
| P10 | Profile pair (existing) | gate/report |
| P11 | Move refuted at that framing | gate/report |
| P12 | Destination template with no destination | gate/report |
| P13 | People per panel over `maxPeoplePerShot` | block/gate |
| P14 | Prose fighting the shot size (existing) | gate/report |
| **P15** | Cast wardrobe composed with origin `brain-proposal`, or unconfirmed `casting-source` (R2) | block/report |
| **P16** | Time, light or hue words in panel words that disagree with the place's `timeOfDay` or palette group (Q16) | gate/report |
| **P17** | A frame kind or phrasing whose status on the target engine is `fails` (the writer vocabulary never offers it in Director mode; typed text GATEs) (Q8) | gate/report |

**V · variety** (targets from `pieceRules`; REPORT unless the piece marks one hard)

| Code | Rule |
|---|---|
| V1 | Empty share outside range |
| V2 | 3+ consecutive panels with the same (size, placement, head, facet) → GATE |
| V3 | Own-words Jaccard ≥ 0.85 → GATE |
| V4 | Size mix TV > 0.3, or no close or detail at all |
| V5 | One place or facet on > N consecutive or > X% of panels |
| V6 | Same travel on 4+ consecutive panels, parsed from motion prose |
| V7 | One-point share over `onePointMaxShare`. The approved board holds about 9 of 51 at sheet scale, so this piece's limit is at least 18% |
| V8 | Declared prop or motif over `maxShare` or outside allowed places |
| **V9** | **Cast composition cluster:** share of cast panels with the same (size, placement side, head family, gaze out of frame) over `compositionClusterMaxShare` (Q2, Q12). The approved board has about 9 of 22 at sheet scale |
| **V10** | Undeclared content noun recurring across 4+ place paragraphs or 30% of panels (Q5) → GATE at design |

**T · timing and structure**

| Code | Rule | Sev |
|---|---|---|
| T1 | Every planned section has panels. **Before a section plan exists: no gaps in scene numbers 1..max** (F7) | block |
| T2 | Panel count per section equals the plan | gate |
| **T3** | \|Σ **stored** holds − song\| ≤ ½ frame | block (`decdcc9d` 214.755 passes; `e20174a7` 208.75 fails) |
| **T3b** | \|Σ holds **as the build uses them** − song\| ≤ ½ frame | report until Cut v2 plans from absolute times (`decdcc9d` 214.0: fires; F7) |
| T4 | Each section's panels sum to its bars ± ½ frame, **unless a panel declares `bridgesBoundary`** (Q2) | block |
| T5 | 1 s ≤ hold ≤ 16.04 s | block |
| T6 | Contiguous sections; boundaries within ½ beat of a bar | block/report |
| T7 | After cut planning: section cuts ≤ ½ frame, inner cuts ≤ ½ beat, end ≥ song − ½ frame | block at apply |
| T8 | Arcs and labels keyed by section index | gate |
| T9 | Partial source read: page it | gate |
| T10 | Tag-declared bars or BPM vs measured > 3% | report |
| T11 | Octave margin < 1.2 → decision row | gate |
| **T12** | Travel-move hold over its family cap while no end frame exists (Q8) | gate/report |

**B · brain-output hygiene:**
- B1 truncated → block;
- B2 self-contradiction → gate;
- B3 contradicts piece rules → gate;
- B4 exemplar leak → gate;
- B5 cross-pitch convergence → gate;
- B6 attractor or cliché rate → report;
- B7 seed-fixed medium, capture or character changed → block;
- B8 value outside its vocabulary → gate, retake;
- **B9 seed anchors missing from the pitch → gate.**

**R · stills and receipts:**
- R1 composition source is not the drawing while art exists;
- R2 contract `staging` or `world` verbatim in the still;
- R3 no finish for the group;
- R4 still lint on `artistAuthoredInstruction()` at preview (advisory);
- R5 drawing stale (the direction's drawing filename ≠ the panel art; `ytg5.py:103`);
- R6 after render, the receipt's bound instruction ends with its finish; the seed and **which critic re-rolled it** are read from the receipt.

**A · approval and state integrity:**

| Code | Rule |
|---|---|
| A1 | Approval bound to a content hash, cleared by any content-changing write; build refuses on mismatch |
| A2 | Approval refuses open BLOCKs unless a person acknowledges (recorded) |
| A3 | Approval refuses while an accepted upstream artifact is stale |
| A4 | Scene-number collision on append |
| A5 | Non-person presence proposed as a casting card |
| A6 | Choosing a direction whose `bibleSha256` is stale |
| **A7** | A legacy approval with no `contentSha256` stays valid until the board's first content edit (grandfathered; F7, R16) |

### 8.2 Image instruments (L4: CPU, calibrated before they gate)

| Code | Measures | Built from | Known answers first |
|---|---|---|---|
| I1 | Face count, yaw, centre | `face_census.py` | ≥90% on the 22 cast panels plus 02 (H7) |
| I2 | Posing: to-camera yaw + centred, only against a declared non-frontal intent | I1 | revision 1: 08, 28, 40, 42, 48 |
| I3 | Face height ÷ frame vs declared size | `face_box.py` / `composition.py` | 02 fails |
| I4 | Silhouette luminance | new | 02 fails, 29 passes (29 confirmed dark on the sheet) |
| I5 | Lettering (easyocr + low-confidence glyph marks) | `inspect_keyframe.py:51-66` | motel-sign panels |
| I6 | Came back wide (DINOv2 vs same-place wides) | `subject_identity.py` | 06 vs 07; 21 vs 07 |
| **I7** | **Board clustering on subject-masked style + layout features:** colour, tonal, edge and grain statistics with face boxes masked; a layout descriptor (face box position and size, horizon, vanishing-point estimate); Gram statistics of DINOv2 **patch** tokens, not CLS, which tracks content and framing width (`subject_identity.py:24-40`). Largest cluster share among all panels and **among cast panels** (Q12) | new | revision-1 roads (about 12); approved 08/22/48 (confirmed on `rev3.png`) |
| I8 | Paper-edge band | new | 07, 09, 16, 17, 36, 37, 45, 47 |
| I9 | Hue histogram vs palette group | new | the 2026-09-23 sunrise-leak panels |
| I10 | Still identity and extra faces | `face_identity.py` (read `dPitchDeg`/`dYawDeg` first), `face_census.py` | existing |
| I11 | World alive | masked `motion_rate.py` | H18 |
| I12 | Camera drift on world-only clips | phase correlation | H17 |
| **I13** | Face-pixel band on stills vs `facePixelBand` (floor and **ceiling**, §8ak) (Q8) | `face_box.py` | known pasted (288–295 px) vs placed (≈205 px) cells |
| **I14** | Subject lost at clip end: `face_census` + `move_grade.py` on the last frame of every cast travel clip (Q8) | existing | §8r strips that ended on a pillar or ceiling |
| **I15** | Hand-crop gallery at full resolution for every cast still (Q8). **Hand detector not found in `lib/qa`**; a local hand-landmark model is H23 | new | the three-hands still (2026-09-19) |

An instrument that misses its known answers prints `INSTRUMENT INVALID` and gives no verdict.

### 8.3 Where the checks run

1. **Planning passes.** Every validator runs `lintBoard` on its draft; retakes carry the findings.
2. **`planStoryboardShots`** merges findings into `warnings`. Build preview, build, refresh and the guided script already read it.
3. **Write routes** return findings on the submitted composed text.
4. **Approval** runs A1–A3 and A7. **Build preflight** checks BLOCK codes plus a content-hash match.
5. **Stills.** `previewStillDirection` returns R and W findings.
6. **Clips.** Admission records motion findings on the receipt.
7. **Timing.** T1–T7 run inside the cut planner.
8. **Tracers.** `board-sketch` and `board-keyframe` surfaces are added to `trace:controls`. Expected today: `castExcluded` changes nothing.

### 8.4 Proving each rule

- **Recall:** a fixture of the failing text fires; deleting the rule turns the test red.
- **Precision (F8, Q10).** A **local script** GETs the 51 composed `decdcc9d` texts from the Spark and records results in MEASURED_REFERENCE. It is never an `npm test` fixture, because the text derives from the owner's private bible.
  - A rule may fire on at most 2 panels that are not confirmed defects, after the flagged images are opened. Otherwise it ships as REPORT with its precision shown.
  - **P rules are measured on text-derived head, gaze and placement,** extracted from the approved words by a hand-labelled mapping. The approved board sets `subjectPosture` on none and `subjectPlacement` on 5, so structured-only P rules would fire on almost every cast panel.
- **A second, contrasting golden board** is hand-authored through Cockpit routes before Slice 7's acceptance: daylight, non-photographic, not at night, a non-person embodiment. The precision budgets and VLM labels are measured on both boards. One neon night piece is not a calibration set.

### 8.5 Hygiene fixes, each its own PR (F8)

- `validatePromptText` on panel `motion`, the scene setting and all six contract fields.
- `promptDescribesPerson` treats "zero" as a negator (`prompt.ts:466`).
- Style-candidate advisories should receive the board medium.
- The holistic keyframe critic is fed `composeShotPrompt` cut to 600 characters (`render-batch-server.ts:774`; `vlm-critic.ts:53`). Feed it the accepted still instruction.
- One-shot decisions persisted (§3.1).
- Queue label for planning jobs.

---

## 9. The critic and reviser loop

### 9.1 Order in each round (budgeted; F2, Q7)

1. **Instruments** I1–I10 and I13 on every panel.
2. **VLM, at most one call per panel, at one scale.**
   - **Skipped** on panels an L1 or L4 check has already failed.
   - Edge crops only for Q1 on `none` and `anonymous` panels.
   - The second scale only when a gate-grade answer is a fail.
   - Questions are combined in one JSON call **unless H6c shows priming**. Questions that name a defect (Q3 halo, Q7 impossible attachment) are then asked in isolated calls.
   - All calls go through the CPU scheduler. **Time one call on the Spark at `-t 6` before anything else in H6.**
3. **Board-level pixel clustering (I7)** plus VLM **comparison** questions on the largest clusters and on adjacent triples ("which of these three are the same picture?"). REPORT until calibrated (Q12).
4. **Film read** by the 35B over the section plan and per-panel `{slot, beat, planned presence, size, place, caption ≤40 words, findings, cluster id}`. At most 8 notes.
5. **The full contact sheet is for a person, with badges.** In one-shot, co-pilot stops here by default (D1).

Per board: about 51 + ≤30 VLM calls per round. Whole run: about 147 calls, ≈2.5 h (§3.5).

### 9.2 Question bank

| Code | Question | Expected | Backs up |
|---|---|---|---|
| Q1 | "How many people or parts of people are visible, including at the frame edges? A number." | 0 for empty; ≤ max | extra figures, P2 |
| Q2 | "Is the person looking directly at the viewer?" | no unless to-camera | posing |
| Q3 | "List every shape made of light within one head-height above or around the person's head." | none when halo is forbidden | W5 |
| Q4 | "Is any writing, lettering, digit or logo visible, and where?" | no unless allowed | W1, W9 |
| Q5 | "What single thing fills most of the frame?" | the fill subject | came back wide |
| Q6 | "Is the view looking straight down, straight up, or roughly level?" | matches frame | overhead |
| Q7 | "Is anything worn, held or attached somewhere impossible, or on the wrong side of the body?" | no | 42 chain; the key |
| Q8 | "Is the person's head bowed with eyes looking down or closed?" | per mood rule | 05, 24, 49 |
| Q9 | "Is this scene at night, at sunrise or sunset, or in daylight?" | the place's `timeOfDay` | sunrise leak |
| Q10 | "Are there droplets or a wet glaze on surfaces that are not water?" | no | wet leak |
| Q11 | "Is this image a {idiom} or a photograph?" | the idiom | medium drift |
| Q12 | "Is the person's face visible and lit, or a dark shape?" | matches intent | 02 |
| **Q13** | "How many hands are visible? For each, how many fingers?" | ≤ 2 per person; 5 each | hands (Q8) |
| **Q14** (comparison) | "Which of these images show the same composition?" | none, or as clustered | monotony (Q12) |

### 9.3 Calibration (before any question counts; Q7)

- **The 105 revision panels do not reach gate grade.** Counted from the revision comments and sheets: halo ~2, impossible attachment 2, overhead ~4, lit silhouette 2, bowed ~3 (05, 24, 49 at sheet scale), medium drift 2, lettering, time of day and wet ~0, came back wide ~6. Only posing (~11) clears 8 positives.
- **Planted-defect sets on the DGX** (rendering is for spending):
  - Deliberately prompt halos, signs, overhead framings, lit silhouettes, wet glaze, extra hands, a sunset in a night place and a downcast head.
  - At least 2 idioms × 2 seeds, reaching **≥20 positives per question**.
  - Every image is opened and labelled; the owner spot-checks 20%.
  - Stored as `critic_labels(imageSha256, code, answer, labelledBy, date, planted: bool)`.
- **Grades.** **Gate-grade:** precision ≥ 0.9, recall ≥ 0.6, at least 20 positives, **in the board's idiom**. Report-grade: better than the majority baseline. Otherwise unusable.
- **Stability.** Disagreement between scales is `unsure`, never a failure.
- **Drift.** Keyed to the VLM model file hash and the question text hash.
- **Inputs are bound** to the image, spec fields and receipt text. Never `composeShotPrompt`, never a 600-character cut.

### 9.4 Authority (R8, Q7)

- **One critic owner per still.** On Director projects, the `VLM_KEYFRAME_GATE` retake inside render-batch (`render-batch-server.ts:765-798`) is replaced by the question bank. It is uncalibrated, reads the wrong text and never blocks on an outage.
  - The switch is per project, `critic.stillsOwner: "question-bank"`. The env var stays the global default for hand projects.
  - Receipts record which critic re-rolled a seed (`retakeBy`).
- **VLM verdicts are advisory by default, as #168 decided** ("never admit, block or retry"). Autopilot halts on deterministic findings, and **stops at the board gate for a person (co-pilot)** until board-level questions are gate-grade in the board's idiom.
  - Whether gate-grade questions may then halt or trigger retakes in full autopilot is **D10**, an amendment of #168 for autopilot mode only.
- **An outage** is "L5 unavailable", never a pass. In autopilot it stops at the board gate.

### 9.5 Retake ladder, acceptance, budgets

1. **Classify.** Stochastic classes (posing, halo, lettering, extra figure, paper edge) get one seed re-roll first. If the failure reproduces, it is systematic.
2. **Words retake** (`revise-panel`): rewrites `words` and `gazeTarget` only, carrying the intent to keep.
3. **Structure retake**, among enumerated alternatives **drawn from the piece's own declared distributions**.
4. **Design escalation.** A finding attributed to a place, contract or finish segment on 3+ panels goes to the design gate. Autopilot may revise a place **only if it is neither locked nor imported** (R7), once per place, recorded.

**Acceptance (R9, Q17).** Let F be the failing set over counted checks: L1, calibrated L4, and gate-grade L5 once D10 allows. A new drawing is kept only if all three hold:
- (a) F′ ⊆ F;
- (b) no check newly fails beyond its **calibrated margin**; a borderline flip is re-measured once before it counts;
- (c) either F′ ⊊ F, or the targeted finding or note is confirmed resolved, by a gate-grade check or by a person.

Film-read notes and REPORT-level problems have no counted check. In artist mode a person confirms them; **autopilot cannot act on them and reports them**.

**Budgets** guarantee termination:

| Unit | Limit |
|---|---|
| Redraws per panel per round | ≤ 3 |
| Rounds | ≤ 2 |
| Redraws per round, board-wide | ≤ 30 |
| Reviser calls per round | ≤ 30 |

**When a budget is exhausted (R15),** autopilot **halts at the board gate with the retake gallery**. A fallback is applied only if the piece itself declares one: a value from its own `headAngles` or `sizeMix`, recorded as such. No code-chosen framing formula exists.

**Capability feedback.** When one class fails after budget on 2+ panels with 2+ phrasings, the loop proposes a capability entry. It is confirmed only by a two-seed probe that a person opens, and recorded in the existing owners: `camera-move-evidence.ts` for moves, the phrase-bank evidence and MEASURED_REFERENCE for framing. No parallel registry.

---

## 10. Autopilot and artist mode, gates, records

### 10.1 Modes

- **Artist mode.** Every gate is a card. **Every GPU stage is a labelled button:** "Draw the pitch proofs", "Draw the cast proof", "Sketch section 4", "Redraw the 7 flagged panels", "Shoot scene 1's stills", "Render the clips", "Probe this atom". CPU drafts start by themselves (#156 amendment, `docs/adr/2026-09-08-artist-direction.md:104-120`). (R5)
- **Co-pilot, the default one-shot policy.** Passes the CPU gates. Admits GPU stages up to the board only under D8. Stops at the board gate for a sheet read, and at pitch and export.
- **Autopilot.** Every gate passes by a versioned policy. Available only after D1, D8 and D10, and after board-level checks are gate-grade.
- **Run to a gate.**

### 10.2 Gates

| Gate | Artist | Autopilot policy | Autopilot stops if |
|---|---|---|---|
| song | confirm octave, boundaries | §5.6 | no decode; undecidable octave |
| brief | edit, accept | artist words if present, else per-pitch machine premises (labelled) | premise lint fails twice |
| pitch | choose, cross, vary | scored + softmax with the run seed among choosable pitches | none choosable |
| cast | talk, pick | library fit only when the artist's words or an album lock name a character; else, **under D9**, candidates drawn from the sampled `character` axis, **chosen by the seed among those passing** I1 = 1 face and I5 clean, never by face size or sharpness (Q6) | no candidate passes; D9 = no |
| design | per part | accept when zero BLOCK and zero GATE after ≤2 retakes; **never rewrites locked or imported parts** | anything remains |
| plan | edit | T rules clean | a T failure |
| board | approve (may acknowledge) | **co-pilot stops here by default.** Autopilot approves only with 0 BLOCK, 0 deterministic GATE and (under D10) 0 gate-grade VLM GATE after ≤2 rounds | otherwise, with a summary |
| stills | per shot or sheet (#162) | scene 1 first; **only after H13b**; no R/W GATE; R6, I13, I15 + Q13 hands | systematic scene-1 failure; H13b not run |
| clips | per clip | existing clip QA; seeds from receipts; I14 | clip QA failure |
| export | export | T7 clean | T7 failure |

### 10.3 What one-shot means, exactly

- **Start.** One labelled press, "Make it for me", with the policy visible: `{stopAt, pitchRule, casting, budgets, seed, boldness, explore}`. That press is the delegation for CPU gates. **GPU admission requires D8**, and without it each GPU stage stops with its button lit.
- **May:**
  - stand in for the artist's act at a gate, with a persisted reason;
  - under D8, admit GPU work **only by calling the existing labelled routes and batch routes** (for stills and clips, `render-batch {mode:"auto-produce"}`, which the one-shot route already names as the render path, `route.ts:30-35`), one job at a time through the worker and guardian.
- **The one-shot-gates-server comment** ("a pass that admitted renders on its own would be a second claim loop", `one-shot-gates-server.ts:152-154`), the ADR and `ONE_SHOT_GATES` are amended **together**, stating that admission through the existing routes is not a claim loop. (R5)
- **May never:**
  - acknowledge a BLOCK;
  - override a gate a person already decided;
  - change a locked axis, an imported or artist-edited artifact, or an accepted artist input;
  - compose unconfirmed wardrobe;
  - write identity-naming lines;
  - re-admit after a guardian refusal;
  - open a claim loop;
  - pass a gate fed by a truncated answer.
- **Stops, naming why,** on a BLOCK, a guardian refusal, an exhausted budget, a critic outage or an undecidable octave.
- **Produces** the film plus a Director's notes sheet listing every decision with its alternatives, scores and reason.

### 10.4 The approval record

```ts
approval?: { at: string; by: "artist" | "autopilot"; runId?: string; contentSha256: string;
             findingsSnapshotSha256: string;
             acknowledged: { code: string; panelId: string | null; note: string; by: string }[] };
```

- `contentSha256` covers composed panel texts, holds, cast, order, contract and design sources.
- It is cleared by any content-changing writer: panel update, contract, scene setting, scene cast, reorder, add, remove, section replace, design apply, recompose.
- **Legacy approvals (`approvedAt` with no `approval`) stay valid until the first content edit (A7; F7).** Reads never migrate a project, and the owner's `decdcc9d` builds as today.
- `e20174a7` is refused by its **named BLOCKs** (T1 gaps, T3 208.75 s, S1/S3/S4/S7/S11) the next time a build runs, and by A1 after any edit. No timestamp heuristic.
- The sidebar shows an autopilot approval differently. It is revocable.

### 10.5 The fence (R17)

- The ticker and policies live in `lib/projects/autopilot/` and never import `lib/director`.
- `tests/one-shot-is-not-director-authority.test.mjs` adds `lib/projects/autopilot` and `/autopilot` to the **Director-source** regexes (it scans `lib/director/*.ts` for `one-shot-gates-server|one-shot-decision` and `/one-shot`, `:26-50`), so a Director module reaching autopilot fails.
- **Decision pinned in a test:** `components/director/*` (the Planner) may start an autopilot run through the producer route, because it is producer-invoked. `lib/director/*` may not.
- The Director heartbeat remains a pure observer. #63 stays as it is.

### 10.6 Records

| Record | Where |
|---|---|
| Every brain or VLM call | `room_passes` (prompt, answer, reasoning, drops, model, role, `finish_reason`) + trace + one ledger row per pass (existing practice) |
| Every gate decision | `one_shot_decisions` via the extended `recordOneShotDecision`, plus one marker-free `producer-decision` ledger row (§3.1) |
| Every finding | `board_findings`, plus one marker-free `board-lint` ledger row per snapshot |
| Critic answers | `critic_verdicts(runId, panelId, code, answer, expected, grade, calibrationId, model, ms)` |
| Autopilot | `autopilot_runs` + start/stop decision rows; seed stored |
| Reward | on artist-actor decision rows only; feeds taste memory |

---

## 11. The evaluation harness

`npm run eval:director -- --tier X`.
- **Hermetic fixtures** (synthetic boards and texts) live in `tests/fixtures/director-eval/` and run in `npm test`.
- **Anything derived from the owner's bible, songbook or private songs runs from local paths as a script**, reports to MEASURED_REFERENCE, and is never committed or gated in CI (R13).

### 11.1 Golden set

| Item | Tests |
|---|---|
| *Yours to Give* | hand board as reference; measured sections; tag vs file |
| A drifting-tempo shelf track | octave, beat lists |
| *Golden Thread* (tag "Oops") | the no-words path |
| Slowest and most energetic shelf tracks | after H15 |
| A tag-stripped copy of a golden song | the reader without a tag |
| **Local only:** Not Done Yet with the owner's bible | places followed verbatim; B4 proves no leak elsewhere |
| **The contrasting hand-authored golden board** (§8.4) | calibration outside neon night |
| Negative goldens | `e20174a7` REJECT (S1, S3, S4, S7, S11, T1, T3). `decdcc9d` revision 1 flags the 12 roads (S8, V5, I7), the key (W2), the halo (W5), the posing (P3 against declared intent, I2) |
| Non-owner genres | 3+ licence-clean or synthetic tracks |
| Artist inputs | none; terse; a detailed bible |

### 11.2 Tiers (F9, Q1)

| Tier | Runs on | When | Measures |
|---|---|---|---|
| A | CPU, no brain | every commit | reader selftest; lint recall and break-tests; hermetic segment identity; composer branch fixtures; timing arithmetic; fence; `trace:controls` board surfaces; **simulated 100 fresh installs** (sampler cell shares) |
| B | CPU brain replay | on a prompt, vocabulary or model change: **only the changed pass**, replayed 3× on stored upstream artifacts of 2 goldens; **full replay weekly** | schema pass rate, B1, findings per 100 panels, divergence, attractor rate, leak, time per pass; baseline variance over 3 runs |
| C | Spark GPU | **weekly, 1 song, to the board** | L4, calibrated L5, scorecard, diversity |
| **C′ cold-start cohort** | Spark, taste memory off (β=0), a fresh `installId` per run | **release gate**, over 2–3 nights (≈30 h: 20 songs × (pitches ≈12–17 min + proofs ≈28 min) plus 4 boards to sketch) | G-C metrics (§11.4) on 20+ songs: 10 same-genre from the owner's shelf (local) and 10 licence-clean or synthetic others |
| D | monthly, 1 song | – | stills and clips: R6 audit, identity with angle flags, I11, I14, cut audit (worst ≤ 1 frame), **medium on first, middle and last clip frames** |
| E | the owner | release, brain swap (#28), prompt change | blind pairwise + rubric, **with fixed anchors in every session**: the hand board, a known-bland board (the 4B's or `e20174a7`'s), a past accepted Director board. Track absolute scores over time (Q18) |

### 11.3 Rubric

- **Per board, scored 1–5:** R1 the world is alive and varied; R2 it looks expensive; R3 artist flexing; R4 follows the song; R5 the piece's rules are obeyed; R6 keep / fix / reject.
- **Per panel:** keep, fix or reject, with failure tags.
- Machine proxies are shown beside the rubric, never in place of it.

### 11.4 Metrics

**Quality:**
- harness recall against the owner (≥ 0.9 on lexical, structural, timing and pixel classes);
- intent conformance;
- first-pass cleanliness;
- craft failure rate per 100 panels.

**Diversity, measured cold** (β=0), on proofs **and on clip frames** (mid and last), never only on genomes:
- **Genome cell share:** no (medium, dominant hue pair, world family) cell holds more than 20% of chosen genomes across the cohort. The limit is a hypothesis to recalibrate.
- **Style spread:** the between-project distance of **subject-masked style centroids** (colour, tonal, edge and grain statistics; DINOv2 patch-token Gram) against the within-project spread of frames. Target ratio ≥ 1 (hypothesis). This replaces the drafted "cookie-cutter index", which passes when every project looks alike, because near-duplicate panels in one place inflate the within-project term (Q1).
- **Project identifiability:** a linear classifier on subject-masked style features predicts the project of held-out frames well above chance.
- **Protagonist spread:** mean pairwise InsightFace similarity of autopilot protagonists across the cohort, with an alarm threshold to calibrate; the DINOv2 ranker for faceless ones (Q6).
- **Medium entropy** ≥ log₂ 5; photographic ≤ 40%.
- **Genre–look mutual information:** low, and any rise is a regression.
- **Mode-collapse test:** same song, 10 seeds, no words, no open axis with a single value.
- **Same-song divergence** ≥ the floor.
- **Piece-rule variety:** the spread of empty share, head-angle mix and pacing grammars across projects.
- **Verified atom count per engine.**

### 11.5 Regression policy

A prompt, vocabulary or brain change ships when:
- Tier A is green;
- the changed pass's Tier B metrics are within measured noise;
- the next Tier C shows no worse craft rate;
- Tier E is a win or a tie against the anchors.

### 11.6 Harness hygiene

- Seeds and packages are read from receipts, and arms paired from receipts.
- Keyframe filenames must have changed before arms are compared.
- Eval projects go through routes.
- Every runner is executed end to end with the network stubbed, **down both branches of every gate**. Stubs write to a sandbox directory; real fetchers discard implausibly small files; every exit path writes its completion row.
- No `pgrep` coordination: wait only on `/api/queue`. Never `--sync` during a run.

---

## 12. Build order

**Before any `lib/` edit:** confirm the GPU ledger is idle via `/api/system`. `git add` new routes and modules before `--sync`. Never sync while a batch or autopilot run is active; check `/api/queue` first.

**Issues to open, with the owner's go:** Song Reader; Cut v2; One-shot as a product; Look Genome and atoms; Planning runtime.

| # | Slice | Acceptance | Must be seen on renders |
|---|---|---|---|
| **0** | **Approval integrity** (F7): reset on edit; content hash on new approvals; legacy grandfathered (A7); acknowledgement plumbing in the same slice; T1 as no gaps; T3 on stored holds (BLOCK) and T3b on build holds (REPORT); P2 | Approve → edit → build refused; a mutation removing the reset turns the test red. `e20174a7` refused by T1 (scenes 3–4) and T3 (208.75 s). `decdcc9d` still builds, reporting P2 on 02 and T3b 214.0 s. **Rehearsed on a board rebuilt through routes by the recipe runner, not the live project** (no project-duplicate route found). No content hash moves | 02 opened at full size; label recorded |
| **FS** | **First slice** (see the end): the vertical cut through 1b, 2, 4, 5, 6 and 7 at minimum depth | see "First slice" | see "First slice" |
| **1a** | Segment composers + hermetic byte-identity + local all-boards script | no hash moves | – |
| **1b** | The rules that map to today's failures: S1, S3, S4, S5, S6, S7, S11, S12, W1, W2, W5, W6, W9, W11, W22, P1, P2, P3, P15, T1–T5; `board_findings`; findings in `planStoryboardShots`; `GET …/findings` | fixture recall 100%, a break-test per rule; local precision script run and recorded | every flagged `decdcc9d` panel opened; true or false positive recorded |
| **1c** | Remaining rules as REPORT; §8.5 hygiene, one PR each; `trace:controls` board surfaces | each ships at its measured precision | – |
| **2** | Song Reader v1 + section strip UI + descriptors + `beatSource` (legacy default) | selftest; *Yours to Give* 12/12 within ±1 bar (or 11/12 + override); octave 175; tags on 24 of 25; overrides survive re-measurement; H15 | spectrogram overlays opened; owner checks two by ear |
| **3** | **Cut v2 + plan-owned duration and motion** (R6) | the nine tests + "cut, refresh, zero stale" | export `decdcc9d`; `cut_times.py` worst ≤ 1 frame; watch the 142.81 s drop land |
| **4** | 35B as a product service + brain client (roles, `finish_reason`, reasoning, per-endpoint context) + CPU scheduler + **4B Tier-B baseline** (D12) + H1/H2/H16b | stubbed `length` → truncated; `thinking` filled; model id recorded; Advisor first-token latency during a planner pass meets its target (proposed ≤ 10 s, confirm with the owner) | – |
| **5** | Planning runtime: tables, trigger, `planning_jobs` runner, staleness, two-way projection, `/api/queue` label | kill Next mid-pass → resumed; identical inputs → no duplicate; a Bible edit stales downstream; a character edit **succeeds during a pass**; a trigger rejects content UPDATE | – |
| **M** | Measurement track from week 1: H0, H3, H4/H4b, H5, H9, H10, H11, H12, H13/H13b, H14 (reduced), H17, H19, H20, H21, H22, H23; planted-defect VLM sets | verdicts at two seeds with run ids and seeds from receipts; ≥ 20 atoms `lands` before Slice 9 | every image opened; hands and edges at full size |
| **6** | Design import on the owner's own bible | `treatment5.md` imports with 0 unquoted strings, locked; S8 flags the coast paragraph without rewriting | – |
| **7** | Shot writer full: phrase-bank variants (measured ones only), `figurelessFraming` opt-in (after H11), generative pacing; **the contrasting golden board** | Tier B on *Yours to Give*: T1–T5 exact; V1 met; P clean after revise-text; V9 within the declared share; B4 leak 0; a declared grammar reproduces the approved bar mix | blind contact-sheet read against the hand board |
| **8** | Instruments incl. I7, I13, I14, I15; VLM bank calibrated on planted sets; reviser loop; question-bank ownership of Director stills | INSTRUMENT INVALID discipline; grades published per question per idiom; the acceptance-rule fixtures (a regression keeps old art; a note-only revision needs confirmation); budgets terminate; ≥ 80% of labelled revision-1 failures caught with ≤ 5% false positives | round sheets and retake galleries opened |
| **9** | Genome (16 axes), sampler (mode avoidance, anchors, install seed), pitch engine, reduced proofs, fingerprint gate, taste memory (artist rows), character axis, Director-written design, contract derivation | 3 goldens × 2 seeds ≥ floor; "liquid" and "As the chord shifts" caught; derived contract S1–S13 clean; H9 before switching; **Tier C′ cold-start cohort passes G-C** | every proof sheet opened; the owner names all three pitches distinct |
| **10** | Directed stills (`exactInstruction`, the guard extended) | R1–R6 on scene 1 from receipts; H3 and H13b before autopilot accepts; D5 decided | scene-1 stills at full size, hands and edges; the owner reviews |
| **11** | Motion and lanes (plan-owned), end framing → bridge | H12, H17 settled; W14, W15, P11, P12, T12 clean | clip strips opened; `move_grade` and I14 against the request |
| **12** | Autopilot (after D1, D8, D9, D10) | stubbed end-to-end run down both branches; kill and resume; a planted BLOCK halts; every gate has a decision row; fence extended both ways | scene-1 preview and the Director's notes |
| **13** | Eval tiers B–E, regression gate, diversity dashboard, G-B | baselines with variance; a deliberate regression caught | Tier C and D sheets and films reviewed |

**Why this order:**
- Slice 0 fixes a live defect.
- The First slice proves, early, that the Director can make the approved board's kind of board. That is the owner's "these sketches and artist design is what needs to be captured".
- The horizontal slices then harden each layer.
- Diversity (Slice 9) arrives with atoms already measured by track M and is gated by the cold-start cohort, not by the owner's install alone.

---

## 13. Risks, hypotheses, decisions

### 13.1 Risks

| Risk | Mitigation |
|---|---|
| Divergent in words, identical in pixels | landing-axis distance; fingerprint gate; subject-masked style metrics on clips |
| Diversity looks fine on the owner's install and collapses for new users | Tier C′ cold-start cohort with β=0; install-random seed; shipped centroid with mode avoidance |
| The brain writes default content in any costume | anchors; attractor lexicon per model; V10; specificity |
| The recipe becomes the house style | Piece Law distributions; several measured phrasings chosen by seed; piece-rule variety metric; V9 |
| Lint noise | precision budgets; segment scoping; precision shown |
| Calibration on one piece | contrasting golden board; planted-defect VLM sets across idioms |
| **Time:** ≈9–12 h wall clock; the 35B at `-np 1` | phase residency; thinking off where allowed; H0; honest UI |
| CPU oversubscription (30 threads on 20 cores) | one CPU scheduler; thread budget; H16b |
| Staleness cascades | "N panels will redraw; M hand-edited left alone"; locks |
| Dual writers and field ping-pong | plan owns motion and duration; hand-edit detection |
| Findings silently resolved | own store; marker-free ledger pointers; regression test |
| Hash migrations | segments byte-identical; `plan` outside the CAS; `figurelessFraming` a required, defaulted-by-caller argument |
| House text in the 5090 Qwen composers | excluded; pre-release debt |
| Stale docs | fix during the slices (as drafted), plus the ADR, the one-shot-gates-server comment and `ONE_SHOT_GATES` together under D8 |

### 13.2 Hypotheses, in the order they block work

| H | Hypothesis | Cheapest experiment | Cost | Blocks |
|---|---|---|---|---|
| **H0** | The 35B with partial GPU offload during pre-production speeds generation severalfold with no guardian refusal during sketches | 2 passes offloaded vs CPU, one sketch batch alongside | ~1 h | D6; the overnight claim |
| H1 | `reasoning_content`; thinking counts against `max_tokens`; `json_object` with thinking; `enable_thinking:false` honoured; disconnect cancels | 4 raw calls + 1 killed client while polling `/slots` | 15 min | Slice 4 |
| H2 | Prefix KV reuse at `-np 1`; thinking helps pitches, not shot specs | timings; 2 sections × 2 arms × 2 runs | ~2 h | budgets |
| **H2b** | One call for three pitches + retake is as divergent as three calls, at half the time | 2 songs × 2 arms × 2 runs, validator scored | ~2 h | S6 |
| H3 | Capture words change klein-base stills | 6 terms × 2 seeds vs control | 30 min | finish |
| H4 / **H4b** | Z-Image atoms land on klein base; they survive 5 s of LTX **with vs without the medium phrase in motion text** | 30 atoms × 2 seeds; then 5 clips × 2 arms, first, middle and last frame | 2–3 h | Slice 9 per atom |
| H5 | A photoreal reference translates into 4 media | 4 × 2 seeds | 30 min | non-photo cast pitches |
| H6 / **H6c** | Closed VLM questions on sketches; **seconds per call at `-t 6` on the Spark; combined vs isolated calls (priming)** | 1 timed call; planted sets × 2 arms | 3–5 h | critic authority |
| H7 | `face_census` finds faces in graphite-spot sketches; easyocr sees garbled lettering | 51 panels | minutes | I1, I2, I5 |
| H8 | DINOv2 **patch-Gram** and subject-masked statistics separate media and projects | 74 style examples; nearest-neighbour accuracy | 30 min | metrics |
| H9 | Derived vs approved contract | 6 × 2 × 2, side by side | 15 min | Slice 9 switch |
| H10 | Fill, overhead, silhouette phrasings on klein base | as drafted | ~40 min | phrase bank |
| H11 | `emptyClause` helps figureless panels | 6 × 2 seeds | 10 min | opt-in |
| H12 | Motion text with vs without place and wardrobe | 4 × 2 × 2 | 25 min | motion composer |
| H13 / **H13b** | Wardrobe with a bound reference; plate as an extra image; **drawing as Image 1, words + finish, with vs without the composition line, solo and two-identity, two seeds** | 4 shots × 2 arms × 2 seeds × 2 cast sizes | ~1.5 h | D5; autopilot stills |
| H14 | "Low key" draws a key; seeded pitches beat unconstrained | the 51 approved panels opened; **5 + 5 pitch sets without cast stills** (budgeted: ≈2 h CPU + ≈2.5 h GPU; the full 10 + 10 would be 7–8 h CPU + 9–12 h GPU) | ~4.5 h | W2 scope; sampler value |
| H15 | The Song Reader generalises | 5 songs, 2 by ear | 1 h | auto-run |
| H16 / **H16b** | 35B during a sketch batch triggers no refusal; **throughput by thread split; Advisor latency during a pass** | one batch; 3 splits × 2 passes | 2 h | D6; scheduler |
| H17 | Cinemagraph holds the camera on world-only shots | 5 × 2, I12 | 45 min | lane |
| H18 | Environment words produce visible world motion | I11 on 5 clips | 30 min | beat map |
| H19 | Facets end the drag on a second song | with/without, I7 | 1 h | S8/V5 |
| **H20** | Cast name vs form and pronoun in **sketch** text (drawn names, logotypes, identity at the still) | 6 panels × 2 arms × 2 seeds; the stills from each | 45 min | W22 severity |
| **H21** | Profile, three-quarter, gaze-in-frame and placement wordings, **each alone**, and 2 alternatives each | 4 slots × 3 wordings × 2 seeds, sketch and still | ~1.5 h | phrase bank |
| **H22** | A distant cast (the lead small in a landscape) keeps identity by wardrobe and silhouette | 4 shots × 2 seeds; `face_census`; the owner reads | 30 min | `cast-distant` |
| **H23** | A local hand-landmark model runs in the Spark venv and counts fingers on stills | install check; 20 known stills | 1 h | I15 |

### 13.3 Decisions for the owner

1. **D1. One-shot authority.**
   - The default policy is co-pilot: it plans, sketches (under D8) and **stops at the board gate** for your sheet read.
   - Full autopilot may choose the pitch (seeded score) and approve the board once board-level checks are gate-grade. The approval is stamped `autopilot`, bound to content and revocable, never over a BLOCK.
   - *Recommended: yes, co-pilot by default.*
2. **D2. Approval discipline for every board.** Approval refuses open BLOCKs unless you acknowledge them, and resets on edit. **Your current approvals stay valid until their first edit.** *Recommended: yes.*
3. **D3. Song Reader.** Runs automatically on attach; counts as an instrument under #18; no Whisper. *Recommended: yes / yes / no.*
4. **D4. Cut contract.** Render the next length above the slot, trim at export, never stretch, master = song. *Recommended: yes.*
5. **D5. The words that describe a person.**
   - (a) Is a still with a bound reference allowed wardrobe sentences? Decide after H13.
   - (b) Wardrobe in sketches comes only from your words or text you confirmed against the reference.
   - (c) On Director projects, the official description is the confirmed `form` sentence; hand projects keep today's behaviour.
   - *Recommended: (a) after H13, (b) yes, (c) yes.*
6. **D6. The 35B as a service.**
   - Residency by phase: resident through the board gate, released for stills and clips.
   - Whether it may use partial GPU offload during pre-production (H0).
   - Chat stays on the 4B.
   - *Recommended: phase residency; decide offload after H0.*
7. **D7. Piece Law confirmation.** The recipe's rules are *Yours to Give*'s Piece Law, never defaults: at least half the panels empty, waist-up, profile or three-quarter, in-frame gaze, 2–4-bar pacing, the Ektachrome finish, one-point share, the composition cluster share. Also: which axes the NEON STEELWAVE album locks (#113).
8. **D8. May a one-shot run admit renders**, only through the existing routes and `render-batch`, one job at a time under the guardian? This amends the #156 ADR amendment, the one-shot-gates-server comment and `ONE_SHOT_GATES` together. *Recommended: yes, for sketches, proofs, stills and clips; each GPU stage is visible in the run's log.*
9. **D9. May autopilot choose a face?** It would sample a `character` axis for a new cast member and pick among passing candidates by seed, never "most photogenic". *Recommended: yes; the library character wins whenever your words or an album lock name one.*
10. **D10. VLM authority in autopilot** (#168 amendment). May gate-grade questions halt or retake in full autopilot? #168 as decided keeps verdicts advisory. *Recommended: keep advisory until planted-defect calibration reaches gate grade in the board's idiom; then decide.*
11. **D11. Influence (#81).** None, or verified format+name atoms as an optional layer (never personas). *Recommended: verified atoms only, rendered at two seeds first.*
12. **D12. Brain swap order (#28).** The 35B becomes the planner as you chose on 2026-09-24, with a 4B Tier-B baseline captured first and kept as the fallback. *Recommended: yes.*
13. **D13. Planning runner.** A new CPU job table and in-process runner, outside `cockpit_jobs`: not a GPU claim loop, visible in `/api/queue`. *Recommended: yes.*

**Settled, no decision needed:**
- figureless framing as a per-board opt-in;
- finish per palette group, with depth of field per shot;
- Director boards sized from the song;
- taste memory local, artist rows only, with a reset;
- a synthetic public exemplar in place of your bible;
- the Bible reads artist words only, and machine premises live in pitches;
- 5090 composers untouched;
- names never in Director render text (H20 measures the sketch lane).

---

## Appendix A. Merge record: conflicts and resolutions

| # | Conflict | Winner | Why |
|---|---|---|---|
| 1 | Artifact store: table vs fields | `planning_artifacts` + **two-way** projection (R7) | versions and staleness need a store; legacy writes must be seen |
| 2 | Run state: CPU job kind in `cockpit_jobs` vs runs table | **`planning_jobs` (own table) + `autopilot_runs`** (changed after review; F5) | `cockpit_jobs` rows trip the library and project source-mutation fences for hours (`destructive-admission.ts:76-86,354-386`) |
| 3 | Run table name | `autopilot_runs` | outside the Director fence |
| 4 | Style schema | Look Genome, now 16 axes with `character` | – |
| 5 | Source of divergence | sampler with **mode avoidance**, anchors, install seed; fingerprint as a gate (changed; Q4, Q5) | max-min from a centroid forms a new shared attractor |
| 6 | Influence names | **owner decision D11** (changed; R11) | #81 recorded the owner asking for it |
| 7 | Proof engine | klein base, **reduced compiler** (F4) | design parts do not exist at the pitch gate |
| 8 | Autopilot pitch choice | scored + softmax sampled (D1) | – |
| 9 | Surviving VLM GATEs | **advisory by default per #168; co-pilot stop; D10 for more** (changed; R8, Q7) | too few positives to be gate-grade; #168 is decided |
| 10 | Reviser acceptance | subset + no new failures beyond margin + confirmation for note-driven revisions; **halt instead of code fallbacks** (changed; R9, R15, Q17) | strict subset made note revisions impossible; fallbacks were compulsory framing |
| 11 | Cast name on a castExcluded panel | P2 BLOCK, acknowledgeable | – |
| 12 | Empty-panel root fix | opt-in field, a required snapshot argument (R16) | no legacy hash moves |
| 13 | Shot-writer place input | furniture, lights, **timeOfDay, group colour names** (Q16) | – |
| 14 | Motion text | **plan-owned composition in `planStoryboardShots`**, not a PATCH (changed; R6) | two writers make refresh flip-flop |
| 15 | Bible source | Bible = artist words only; **premise per pitch** (changed; R10, Q3) | resolves the contradiction; the brain default no longer scores as fit |
| 16 | Contract `tags` | format tags | never reach the sketch |
| 17 | Rule codes | unified families, **implemented by extending existing advisory owners** (R12) | one owner per rule |
| 18 | Build order | Slice 0 → **First slice** → horizontal slices, track M from week 1 | reproduce the bar early |
| 19 | Qwen house text | untouched | the owner's 2026-09-22 rule |
| 20 | Advisor routing | chat on the 4B, with a latency acceptance test (F3) | – |
| 21 | Findings and decisions store | **own tables + marker-free ledger pointers** (R1) | the Director review auto-resolves marked findings every ~30 s |
| 22 | Director still composer | **`exactInstruction` via a pure function; no image lines; guard extended** (R4) | the measured success bound no composer line |
| 23 | Wardrobe source | **artist or quote or confirmed only** (R2) | a blind brain describing a reference is the §AGENTS failure |
| 24 | Critic volume vs isolation | budgeted single call; isolation where H6c shows priming (F2 vs Q7) | cost measured before choosing |

## Appendix B. Failure → rules index

| Failure | Earliest catch | Backstop |
|---|---|---|
| Sunrise-horizon `filmLook` in night panels | S5, S6 | I9, Q9 |
| Piece-wide "purple and cyan" over dawn and white groups | S6 (intersection) | I9 |
| "one sharp subject … bokeh", "rim … separating the subject" composed into figureless sketches | S12 | I1, Q1 |
| Framing clause in staging | S4 | I3 |
| Blocking in staging | S1, S2 | I1, I7 |
| "where a figure is present" | S3 | I1, Q1 |
| wet, glaze, bloom | S7 | Q10 |
| sign → lettering; price → digits | W1 | I5, Q4 |
| key → door key; tripod | W2 | Q7 |
| reflection → second person | W6 | I1, Q1 |
| arc or circling → halo | W5 | Q3 |
| Frontal or centred where another head was declared | P3 | I2, Q2 |
| Downcast faces (05, 24, 49) | W18 mood; Q8 | owner read |
| **One posing fix → one composition (08/22/48; ~9 of 22)** | V9 | I7, Q14 |
| Extreme close-up came back wide | W20, P6 | I6, Q5 |
| Overhead ignored | P17 (not offered), W16 | Q6 |
| One-point drag | S8, V5, V7 | I7 |
| Silhouette lit (02) | W17 | I3, I4, Q12 |
| Cast panel too wide / pasted-on close-up | P9 / facePixelBand | I3, I13 |
| castExcluded panel that draws Zero | P2 | I1 |
| Chain on his back | P7 | Q7 |
| **Name in sketch or still text** | W22 | H20 |
| **Brain-written wardrobe describing unseen art** | P15 | owner confirm |
| Treatment card read partially | T9 | – |
| Pure green palette | named-colour vocabulary | I9 |
| Arc labels shifted | T8 | – |
| Beat-cut drift | T7, T3b | `cut_times.py` |
| Generator dropped scenes | T1, T2, `replaceStoryboardSection` | – |
| 415 s of holds | T3, T4 | – |
| Names in the contract | S1 | I1 |
| No lens or grain in any receipt | R3, R6 | – |
| 54 near-identical shots | V2, V3 | I7 |
| Approval unconditional (`e20174a7`) | A1, A2, T1, T3 | – |
| 4B truncation, melancholy, contradiction, negations | B1, W18, B2, W7 | Q8 |
| 35B brand, "liquid" everywhere, boots, droplets, valve | W3, V10, P8, S7, W13 | – |
| Pitches converged | B5, attractor lexicon | fingerprint gate |
| Empty panel composes "The figure is…" | P1 | I1 |
| Songbook bars wrong; tag unread | T10, Song Reader | – |
| Revisions regressed or changed nothing | acceptance rule (§9.5) | – |
| Critic reads 600 characters of the wrong text | §8.5; question bank owns Director stills | – |
| **Findings auto-resolved by the Director review** | own store (§3.1) | regression test |
| **motionPrompt/duration flip-flop on refresh** | plan ownership | "cut, refresh, zero stale" test |
| Paper edges; near-photographic panels | – | I8, Q11 |
| Stale still directions | R5 | – |
| "female voice" as a person | A5 | – |
| Stillness, tripod, relational destination | W15, W2, W14 | I12, I14 |
| **Subject lost at the end of a travel clip** | T12 | I14 |
| Hex; identity lines; wardrobe steals modifier; hands on surfaces | W9, W11, W10, W13 | I5, Q7, **Q13, I15** |
| QA seed silently re-rolled | R6 (seed and critic from receipt) | – |

---

## Review disposition

Every applied row is applied in full unless its entry names a part rejected or deferred.

| ID | Sev | Issue | Disposition |
|---|---|---|---|
| R1 | blocker | Findings and decisions in `director_ledger` would be auto-resolved and read as Director evidence | **Applied.** Verified `service.ts:1219-1240`, `:893-896`; `heartbeat.ts:94`. `board_findings` + `one_shot_decisions`; marker-free pointer rows via `lib/projects/producer-ledger.ts`; taste reads artist rows only; regression test (§3.1, §4.10, §10.6) |
| R2 | major | Brain-written wardrobe for references it never sees | **Applied.** Wardrobe provenance, confirmation, P15, D5 (§6.2, §8.1) |
| R3 | major | Director stills would weave the cast name | **Applied.** Verified `still-direction-bulk-server.ts:83-86` and 23 of 51 prompts named. Form and pronoun in the composer; W22; H20 (§7.4) |
| R4 | major | W11 contradicts the unattended composer; the new composer is unguarded; one-shot evidence | **Applied, one part rejected.** W11 narrowed to the identity family; guard test extended to every unattended accept server; H13b before autopilot. **Rejected:** building on `composeUnattendedStillInstruction`, which emits "Use Image 1 for the composition…" for a `drawing` source (`artist-still-direction.ts:151-156,241-243`). The measured success bound no composer line; the Director uses `exactInstruction` (§7.6) |
| R5 | major | GPU stages between gates; autopilot renders and face choice outside decided boundaries | **Applied.** Labelled buttons in artist mode; D8 and D9; ADR, comment and `ONE_SHOT_GATES` amended together (§10.1, §10.3). Verified `one-shot-gates-server.ts:147-154`; ADR `:118-119` |
| R6 | major | Dual writers for `motionPrompt` and `durationSeconds` | **Applied.** Plan-owned; stored cut plan; test (§5.8, §7.7). Verified `storyboard-shot-plan.ts:884-910`, `storyboard-build-server.ts:472-473` |
| R7 | major | One-way projection; recompose overwrites hand edits; §6.6 vs §9.5 | **Applied.** Hand-edit detection via `composedSha256`; `artist-edit` versions from legacy writes; imported and edited artifacts locked; escalation never touches them (§3.1, §7.4, §9.5) |
| R8 | major | The VLM keyframe gate conflicts; #168 not put to the owner | **Applied.** Question bank owns Director stills (per-project switch); receipts record `retakeBy`; advisory by default; D10. Verified `render-batch-server.ts:765-798`, #168 (§9.4) |
| R9 | major | Strict subset makes note-driven revisions impossible | **Applied.** New acceptance rule; autopilot cannot act on notes (§9.5) |
| R10 | major | Bible source contradiction; premise location | **Applied.** Bible = artist words only; premise per pitch, origin `brain`, never in `bible` or `brief`; directions gate by origin (§3.4, §4.6, §5.5) |
| R11 | major | Settled items that belong to the owner | **Applied.** D11 influence; D12 4B baseline; descriptions only on the Director path (D5c); D9 face (§13.3) |
| R12 | minor | Parallel policies | **Applied.** Extends `prompt-advisories` and contract advisories; `ONE_SHOT_GATES` and schema extended; reservation extended into the CPU scheduler; capability results in `camera-move-evidence` and MEASURED_REFERENCE; planning is a stated new CPU queue (D13); queue label (§3.1, §8.0). *(2026-11-23: the CPU scheduler part was never built; see the note under "CPU scheduler" in §3.1.)* |
| R13 | minor | Tests that cannot run; circular byte identity; PlaceV1 bounds; 02 | **Applied, one part rejected.** Hermetic vs local split; bounds as targets. **Rejected:** a new presence kind for 02; it is a defect (P2), recorded as a known exception (§7.4, §7.5, §11) |
| R14 | minor | Phrase-bank entries measured with confounds | **Applied.** H21 (§7.3) |
| R15 | minor | Code fallbacks; P3 on undeclared | **Applied.** Halt with gallery or piece-declared fallback; P3 declared-only, P4 REPORT (§8.1, §9.5) |
| R16 | minor | Hashed and legacy readers unmapped | **Applied.** `figurelessFraming` required argument; `hex` kept; `beatSource` legacy default; media ids kept; A7 legacy approvals (§3.1, §4.11, §5.4, §7.5, §10.4) |
| R17 | minor | Fence tested in the wrong direction | **Applied.** Director-source regexes extended; Planner decision pinned (§10.5) |
| F1 | major | Budgets wrong | **Applied.** Recomputed from telemetry (verified: clips 136.5 min for 214.6 s; keyframes 139 s mean with an engine-label caveat; panels 26.3 s); ≈9–12 h wall; H0; `--sync` statement (§3.5) |
| F2 | major | Critic call count | **Applied.** Budgeted calls; timing before H6 (§9.1) |
| F3 | major | CPU contention | **Applied.** CPU scheduler over all llama servers and VLM callers; thread budget; H16b; Advisor latency test (§3.1, §12). Verified 6 and 8 threads (`vlm-server.sh:21`, `brain-server.sh:19`). *(2026-11-23: the scheduler and thread budget were never built; only VLM calls are serialised, by `vlm-gate.ts`. See the note under "CPU scheduler" in §3.1 and MEASURED_REFERENCE §8dr.)* |
| F4 | major | Proofs depend on later stages | **Applied.** Reduced compiler; S11b cast proof; overlap with next pitch (§3.3, §4.8) |
| F5 | major | Planning rows in `cockpit_jobs` trip fences | **Applied.** `planning_jobs` table. Verified `destructive-admission.ts:76-86,354-386` (§3.1) |
| F6 | major | 35B not part of the product; residency | **Applied.** Service entry, scripts, unit, manifest; phase residency; D6. Verified nothing on 8092 in `services.ts` (§3.6) |
| F7 | major | Slice 0 on the live board; T3 rounding; legacy approvals | **Applied.** Verified the build-rounded sum 214.0. T3/T3b split; A7 grandfathering; acknowledgement in the same slice; T1 as no gaps; rehearsal off the live project (no duplicate route found) (§8.1, §12) |
| F8 | major | Slice 1 too big; precision on private text | **Applied.** 1a/1b/1c; hygiene PRs; local precision script (§8.4, §12) |
| F9 | major | Eval tiers infeasible | **Applied.** Per-pass Tier B; weekly C; H14 reduced and budgeted (§11.2, §13.2) |
| F10 | minor | Heartbeat under `-np 1` | **Applied** (§3.1) |
| F11 | minor | Global context and reservation | **Applied.** Per endpoint (§3.1, §3.6) |
| F12 | minor | No atomic section write | **Applied.** `replaceStoryboardSection` (§7.4) |
| F13 | minor | Validator bounds reject the approved board | **Applied.** Targets; second acceptance path (§6.2, §7.4) |
| F14 | minor | Three pitch calls double cost | **Applied.** One call + retake; H2b (§4.6) |
| Q1 | blocker | Cross-user sameness unmeasured | **Applied.** Tier C′ cold-start cohort with β=0; subject-masked style metrics; identifiability; clip-frame diversity; cookie-cutter index replaced; G-C (§1.5, §11) |
| Q2 | blocker | Recipe filed as Model Law | **Applied.** Re-sorted: distributions, several wordings, place kinds, bounds dropped, `cast-distant` behind H22, bridging and off-bar pacing. Verified the 08/22/48 collapse on `rev3.png` (§2, §6.2, §7.3, §8.1) |
| Q3 | major | MP3-only adds little; brain default upstream; seed source | **Applied.** Install-random seed; per-pitch premise with δ=0; measured descriptors; UI statement (§4.4, §4.5, §5.3) |
| Q4 | major | Centroid undefined; max-min to extremes | **Applied.** Constrained-choice centroid on a public corpus, shipped; mode avoidance; 100-install simulation; fingerprint gate (§4.5, §4.8) |
| Q5 | major | Tasteful default inside slots | **Applied.** Attractor lexicon per model; anchors (licence check required); V10; specificity (§4.5, §4.7) |
| Q6 | major | Protagonist sameness | **Applied.** `character` axis; seeded choice; protagonist spread metric; D9 (§4.2, §10.2, §11.4) |
| Q7 | major | Calibration too thin; runtime; priming | **Applied.** Planted-defect sets ≥20 positives per question per idiom; H6c; co-pilot until gate-grade (§9.3, §9.4) |
| Q8 | major | Hands, pasted band, subject lost, ignored framings | **Applied.** Q13, I15 (no hand detector found, H23); I13 face band; I14 + T12; P17 vocabulary gate (§8.1, §8.2) |
| Q9 | major | Contract derivation contradictions | **Applied.** Capture never in `filmLook`; S6 as intersection; S12, S13; depth and rim per shot. Verified filmLook composes into colour sketches (`storyboard-board-types.ts:3106-3116`) and staging and light into all (`storyboard-style-contract.ts:409`) (§4.9, §6.4) |
| Q10 | major | P-rule precision on missing fields; circular byte identity; one piece | **Applied.** Text-derived precision; branch fixtures + re-rendered sample; contrasting golden board. Verified placement set on 5 panels and posture on 0 (§7.4, §8.4) |
| Q11 | major | Pacing rows cannot reproduce the rhythm | **Applied.** Generative pacing; acceptance on the approved bar mix (computed from `panels5.py`) (§5.7) |
| Q12 | major | Film read never sees pixels | **Applied.** I7 subject-masked clustering; V9; comparison questions; co-pilot default (§9.1) |
| Q13 | major | Look homogenises in clips | **Applied.** H4b gates Slice 9 per atom; optional `endFraming` → bridge (§4.9, §7.2) |
| Q14 | minor | Noun-names get drawn | **Applied**, with R3 |
| Q15 | minor | W12 fires on "Rembrandt style" | **Applied.** Technique exemption (§8.1) |
| Q16 | minor | Writer can contradict place time and hue | **Applied.** P16; timeOfDay and colours passed in (§7.2) |
| Q17 | minor | Near-threshold flips reject good redraws | **Applied.** Margins and re-measure (§9.5) |
| Q18 | minor | Tier E cannot see drift | **Applied.** Fixed anchors; absolute scores (§11.2) |
| Q19 | minor | Composition axis vs `pieceRules` ownership | **Applied.** Code-derived from the genome; brain proposes diffs (§6.2) |

---

## First slice

**Goal.** In artist mode, the Director makes a board for *Yours to Give* that has the approved board's **properties**, from the MP3 and the owner's songbook, through stored passes, code composition and lint. It then sketches that board for the owner to read against the hand board. This is the owner's "these sketches and artist design is what needs to be captured", turned into product code.

It stops at a sketched, approvable board. Stills, motion, the cut, the sampler and autopilot come later.

### What is built, at minimum depth

1. **Slice 0 first** (approval integrity), because this slice ends in an approval.
2. **Song Reader v1** (`lib/qa/song_reader.py`) with the reading and overrides route and a read-only section list.
   - The artist confirms the 13 sections and the 175 BPM octave, or fixes a boundary by override. The prototype found 11 of 12.
   - Descriptors are recorded, not yet used.
3. **Brain client planner role** for the 35B on `:8092`: truncation raised, reasoning captured, per-endpoint context, a `services.ts` entry. The CPU scheduler is only the "one of 35B or VLM at a time" rule; no VLM is used in this slice.
4. **Planning runtime:** `planning_artifacts` with the append-only trigger, `planning_jobs` with the in-process sequential runner, staleness as a pure function, and one-way projection to board and panels. The two-way path is needed only for planned-field edits, and a hand edit in this slice simply marks the panel artist-edited.
5. **Passes:**
   - `song-notes` (tag phases and lyrics; songbook quotes verbatim).
   - **One look card.** A single pitch written by the 35B from the song notes and songbook, which the artist accepts or edits. It carries the medium and sketch idiom, named palette groups, world sentence, light law and proposed `pieceRules`. This is the owner's lock; the sampler comes in Slice 9.
   - `design-presence`. Wardrobe is **typed or confirmed by the artist** (the owner's Zero wardrobe).
   - `design-place` ×N with facets and kinds.
   - `design-props`.
   - `section-plan` with generative pacing.
   - `shots` per section.
   - `revise-panel`.
6. **Code:**
   - contract derivation (§6.4);
   - composer with form and pronoun, no names;
   - `replaceStoryboardSection`;
   - the lint subset from 1b: S1, S3, S4, S5, S6, S7, S11, S12, W1, W2, W5, W6, W9, W22, P1, P2, P3, P5, P15, P16, T1–T5, V2, V3, V5, V9 (text-derived);
   - `board_findings`; `GET …/findings`.
7. **Sketch** through the existing route, with a labelled "Sketch the board" button. Sketch settings are those the look card chose; for this song the owner may lock graphite-spot-colour, drawn, people, flux2-klein-base.
8. **Minimal Planning card** in the Director sidebar: each stage's artifact, its findings, Accept, Edit and Run.

**Not in this slice:** pitches ×3, genome, sampler, proofs, VLM critic, image instruments other than `face_census`, stills, motion, Cut v2, autopilot, design import.

### Acceptance test

**Hermetic (`npm test`, zero failures or skips; `tsc`, five scanners, hashes, `git diff --check`):**
- **Approval:** an edit clears it, and a mutation that removes the reset turns the test red. A legacy approval survives until its first edit.
- **Lint:** every rule in the subset fires on its fixture: the `e20174a7` contract text; the revision-1 key, halo, one-point and posing texts; "Zero is a man…" in a sketch segment; a sunrise hue at piece scope. Each has a break-test.
- **Composer:** synthetic Shot Specs over every branch compose to expected text, contain no cast name, and put the place paragraph verbatim.
- **Timing:** section bars × bar length sum to the song within ½ frame.
- **Brain client:** a stubbed `finish_reason: "length"` raises truncated.
- **Planning store:** the trigger refuses a content UPDATE, and identical inputs create no duplicate draft.
- **Director fence:** `runDirectorReview` leaves a board finding open.

**On the Spark, through routes. Two Director runs on *Yours to Give*, at two run seeds.** Each run must show:
- **Timing (T1–T5):** every section ends on its measured boundary within ½ frame; stored holds sum to 214.75 s within ½ frame; no hold outside 1–16.04 s.
- **Lint:** 0 BLOCK and 0 GATE from the subset after at most 2 `revise-panel` rounds. 0 truncated brain answers used.
- **Presence and place:**
  - the empty-panel share falls inside the confirmed Piece Law range;
  - P1 and P2 are clean;
  - every cast panel declares a head and placement;
  - the gaze target is furniture from its place.
- **Variety:**
  - at least 5 places used;
  - no place or facet on more than 25% of panels (the approved board has road 12/51 = 24%);
  - the largest own-words near-duplicate cluster is at most 3;
  - the text-derived cast composition cluster (V9) is at most the confirmed share;
  - no 3 consecutive panels share (size, placement, head, facet).
- **Records:** every pass's wall time and token counts. These are the first real budget data, replacing §3.5's estimates for these stages.
- **4B baseline:** one run of the same passes on the 4B, linted, not rendered, recorded for #28.

**The owner's blind read, which is the gate.**
- Both Director boards and the hand board are shown as contact sheets, with labels stripped and order randomised.
- The owner scores R1–R4 per section and keep / fix / reject per panel.
- **Pass:** at least one Director board ties or beats the hand board on R1–R4 in at least half the sections, **and** its count of fix or reject panels, confirmed at full size, is no worse than the hand board's labelled defects: 02, 06, 21, 37, 42, 47, 49, plus the collapse of 08, 22 and 48.

### What must be looked at on renders

- **Both contact sheets in full, read as films, in order,** before any number is quoted.
- **Every cast panel at full size:**
  - frontal, centred or staring where a turn was declared;
  - whether the declared head direction and third are what was drawn;
  - whether the gaze target is in the frame;
  - halos, rings and light shapes around the head;
  - front-of-body wardrobe on back views;
  - hands and finger counts;
  - a door key or other drawn jargon noun;
  - garbled lettering or digits;
  - a drawn "Zero" or "0" anywhere (the name is gone, so any appearance means leakage from elsewhere).
- **Every figureless panel at full size, frame edges first:** any figure or partial figure (legs, hands, heads at the borders), and any "subject" drawn because a shared phrase implied one.
- **Counts, by eye, written down against the hand board's numbers:**
  - one-point central-vanishing compositions (hand board about 9);
  - cast panels sharing one composition (hand board about 9 of 22);
  - night panels with an orange or sunrise horizon;
  - droplets or glaze on dry surfaces;
  - paper-edge vignettes (hand board about 9);
  - near-photographic panels.
- **Object close-ups and fills:** did each come back as the object filling the frame, or as a wide?
- **The two Director runs side by side:** are they two different films on the same song? This is a first, informal look at G-B, recorded as an observation, not a pass or fail.
- **Every panel a lint rule flagged:** opened, and marked a true or false positive. These become the first precision labels for Slice 1b.