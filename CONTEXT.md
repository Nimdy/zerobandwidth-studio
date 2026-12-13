# ZeroBandwidth Studio — domain language

The glossary was written in September 2026 and is extended as terms are added; a term's meaning is what the code
does today. For what is active, bounded or unavailable, read the [feature matrix](docs/FEATURE_MATRIX.md); for the map
of every maintained document, [docs/README.md](docs/README.md). Riemann Lab's vocabulary (the `.zre` container,
export profiles, frozen protocols, custom research) is defined in its own package, [docs/riemann/](docs/riemann/README.md).

## Purpose and boundary

ZeroBandwidth is an evidence-first generative-media cockpit. Music video is the
first complete producer lane, not the product boundary. ComfyUI remains the
visual graph editor, execution engine, and laboratory. The Cockpit organizes
projects and assets, exposes declared controls, submits guarded runs, teaches
what happened, and preserves evidence.

The product must help a user make strong work **and understand why a result
exists**. It must never improve apparent convenience by hiding a graph change,
rewriting intent, or presenting an inference as a measurement.

## Core language

### Sovereign Workflow

An exact, versioned graph artifact whose bytes own every value within its role.
For Cockpit execution, the queueable API Workflow owns every execution value
except its Declared Slots. For ComfyUI publication/editing, the Visual Workflow
owns exact editor state. Runtime code cannot silently “help” either artifact or
claim equivalence between them.

### Visual Workflow

A ComfyUI UI-format graph, including node placement, groups, links, widgets, and
other editor state. This is the artifact a person opens and edits in ComfyUI.

### API Workflow

A ComfyUI API-format prompt graph that can be sent to `/prompt`. It is an
execution artifact. A Visual Workflow and an API Workflow may be related, but
they are distinct artifacts with distinct hashes. Conversion is not proof of
equivalence.

### Workflow Package

A catalog entry that names a workflow, its purpose, provenance, engine family,
artifact roles, exact-byte SHA-256 hashes, canonical structural graph hashes
where applicable, Declared Slots, and publication state. A package may pair a
Visual Workflow with an API Workflow without pretending they are the same file.

### Canonical and Fork

A **Canonical** artifact revision is immutable. Editing it starts a **Fork
lineage** with a provenance link. Every save in that lineage creates another
immutable, content-addressed revision and moves the lineage’s current pointer;
it never overwrites the revision cited by an earlier Run. Canonical revisions
cannot be edited or deleted through the Cockpit.

### Declared Slot

One exact typed path in one queueable API artifact revision that a Recipe may
bind at run time. A slot has a stable name, JSON path, value type, validation
rule, and plain-language effect. A slot is not a fuzzy node search and is not
permission to change neighboring values.

### Recipe

The explicit intent for one class of run: a Workflow Package version plus its
Declared Slot bindings and execution requirements. A Recipe cannot contain an
undeclared structural mutation. A structural variant is a separate hashed Fork,
not a runtime patch hidden in a builder.

### Run

One durable job identity with receipt-bound inputs and outputs. A worker may
reclaim the same Run across leases; a claim count is not an execution count.
An accepted prompt is observed or recovered before any resubmission decision.
An explicit new generation has a new Run; earlier receipts remain readable.

### Generation Receipt

The append-only evidence chain for a Run:

```text
intent
  → workflow package + source artifact hashes
  → declared slot bindings
  → submitted graph hash + exact graph
  → executed graph hash + exact graph
  → output artifact hashes
  → instrument measurements
  → human verdict
```

Every link has an explicit state: present, missing, not applicable, failed, or
not run. Missing evidence is **unknown**, never a pass and never permission to
infer a cause.

### Director Reorder Proposal

A server-issued, persisted preview for moving one explicitly selected Shot one
position earlier or later. It records the complete before/after cut, timing,
scene assignments, original-order restoration state and source revision.
Free-form chat and legacy findings cannot become executable proposals.

The producer explicitly accepts or refuses the proposal ID. A pending accept
uses the existing project mutation guard, compares the frozen source under
the store lock and applies the shared reorder rule. The decision and reorder
commit atomically in the project JSON store. Replaying a recorded decision
never reapplies it over later edits; refusal changes no Shot. The Director
ledger and trace are repairable history projections, separate from the
canonical decision. This action queues no generation Run.

### Panel Revision Proposal

What the DP pass or the hue reviser would change on each Board Panel, returned
by `{ "mode": "preview" }` with nothing written. Each change carries the panel's
values as the pass read them. The artist accepts panels one by one; the apply
routes write only those, judging each under the store lock against the stored
panel: an edit since the read refuses it as stale, and a value the pass's own
parse would refuse is refused too. A refusal writes nothing to that panel. The
accept is a planning write with no execution authority (#156).

### Artifact

An input, intermediate, workflow, or output file bound to a role and a full
SHA-256. A filename is a locator, not identity. Source uploads are distinct from
generated derivatives.

### Source Artifact

The one explicitly selected, content-addressed character image that identity
consumers may use. Explicit selection changes an existing authority. The
character creation bootstrap is the narrow exception: the first generated
headshot is selected when no Source Artifact exists (`character-store.ts`).
Later managed-reference generation does not move an existing selection.
Before heavy work, consumers
rehash the current bytes and fail closed when the locator is missing or its hash
has drifted.

### Managed Reference

A named character view generated through a closed Recipe and its guarded
Candidate/Run/adoption lifecycle. The active recipe registry contains
Headshot, Full Body, Side, Back, ¾ Left and ¾ Right. Front uploads and old
view records remain readable; a historical slot list does not define what the
current registry offers. See `lib/projects/character-managed-reference-recipe.ts`.

### Managed Reference Recipe

An immutable definition of a target view, source rule, prompt composition,
seed policy, canvas, Workflow Package, evidence and adoption contract. The
source may be the selected headshot/front or an adopted Full Body where the
recipe permits it. A generated view does not change the library's selected
Source Artifact implicitly. Retired definitions remain available to their
own stored candidates and Runs.

### Preserved Reference

An archived reference or old version retained as evidence. A trustworthy
content hash and an applicable current restore/adoption contract determine
whether it can be reused. This term does not fence Full Body or three-quarter
views: those now have active recipes.

### Project Character Snapshot

The character description, selected Source Artifact, and verified adopted view
artifacts copied into a project's `castDescriptors` when a Shot is explicitly
cast (or recast). It is
frozen evidence: later library edits or source selection do not propagate
automatically. Recast is the explicit refresh operation, and a library
character cannot be deleted while a snapshot still links it. A conditioned
Shot can explicitly choose its frozen adopted Full Body with
`conditionedReferenceView: "body"`; that recipe binds the body's own hash as
Image 1 and leaves the library selection alone. An absent/source choice keeps
the existing selected-source contract.

**Cast has one owner (2026-09-01, #58): `Shot.castMemberIds`.** The
project-level lead and the per-scene cast map were deleted with the resolution
chain that ran shot → scene → project. A Shot's cast is written by Build, from
the storyboard band's declared cast united with the names in a panel's own
words, and by the cast strip; both freeze the descriptor snapshot. Nothing is
inherited.

## Production-planning language

### Project Bible

The artist's whole manifest, read (#166). The treatment is split into **sections** at its markdown headings, and a long section is split at line ends. The split is lossless: the sections joined are the treatment byte for byte. Each section is keyed by its sha256. The local brain reads one section per call and indexes what it states: characters and their forms, places, rules, look, timing and music. Every item quotes the artist, and a quote or name not found in its section is dropped with the reason. Markdown table rows are kept verbatim by code, not by the brain. An edit to one section makes only that section unread. The Bible is a planning record: it is never hashed by a snapshot and grants no execution authority. The Director's context pack and, per #167 to #172, every later pass and the critic read the Bible instead of a cut head of the treatment.
_Avoid_: digest, summary (it indexes and quotes; it does not summarize the piece away).

### Direction

One of three whole designs for a piece, Direction A, B or C (#167), written by the Director from the Project Bible before anything else is generated. Each has:
- a title and logline;
- a structure, meaning how the piece is told over its length, and the three differ in it;
- the cast, in the forms the Bible gives;
- a world, which is the look contract it would lock;
- a palette with a role for every colour;
- an emotion arc timed to the piece;
- four key frames drawn as mood images on the concept lane.

Writing a set is refused until every section of the manifest is read. Choosing a Direction is the artist's act: it writes the look contract and the treatment card together. A look locked by hand still counts as decided. Casting, proofs, the board writer and panel sketches refuse until a Direction is decided.
_Avoid_: style option, look option (a Direction is the whole design, of which the look is one part).

### Casting Candidate

One of three proof pictures of a casting card (#169), drawn side by side on their own seeds in the chosen Direction's look. The candidates are drawn from the card's words after the artist has talked the design through with the Director. A person is drawn portrait (768x1344), the whole figure; a place is drawn landscape. The name never reaches the words the model reads: it is said as the card's subject or form. The artist's pick becomes the official record.
- A picked person becomes a character whose **front** is the pick, selected as its source. The Full Body is re-drawn from it, then a Headshot the artist confirms as the identity, then the Side and the Back.
- A picked place becomes a location with the pick as its establishing view.

A card placed from the library has no candidates: it carries the Director's fit note, and the artist may design a new one instead.
_Avoid_: proof (a proof is the one picture made official; candidates are the three it is picked from).

### Storyboard Plan

The project-level visual plan: concept, motifs, color arc, and the ordered
Scenes, Shots, Shot Beats, and Board Panels used to reason about the edit. A
Storyboard Plan is intent. It is not automatically a model input.

### Film Source Scene and Planned Dialogue

A **Film Source Scene** is an exact span of a no-song visual project's treatment
or brief, with quoted dialogue, optional literal duration evidence and explicit
unresolved interpretations. It is planning evidence, separate from the derived
Scene grouping of built Shots. Film stages use distinct `film.*` artifacts;
they never fabricate a song, BPM or music section index. Raw-word and project
clock/target digests are separate, so changing timing does not rewrite the words.

**Planned Dialogue** preserves a source line and its speaker cue byte for byte,
with an explicitly separate artist identity binding. It remains unvoiced and
creates no VoiceLine or audio. Film shot proposals record integer-frame timing,
ordered cast and exact instruction drafts. Accepting a board or building Shots
does not accept future image bytes; Still retains its own preview/accept step.
See [Film planning](docs/FILM_PLANNING.md) for source, projection and historical
reader boundaries.

### Scene, Shot, and Shot Beat

A **Scene** is a derived grouping of Shots that share story, location, cast, or
lighting context; it is not a separately stored array. A **Shot** is one edit
and render unit. A **Shot Beat** is one ordered moment inside a Shot, with
relative timing, action direction, camera direction, mood, and an optional
Board Panel.

A Shot has two seeds (2026-12-01): the **still seed** (`seed`), which draws its
still, and the **clip seed** (`motionSeed`, read through `motionSeedOf`), which
animates its clip. A new still variation changes only the first and a new clip
variation only the second. A Shot recorded before then has no clip seed, and its
clip seed is its still seed until the still seed first changes.

### Workflow Hosts

`lib/system/hardware/workflow-hosts.json` declares which first-party machine runs
each workflow package; a package it does not list runs on every machine. It is
the one source for every hardware gate (saving a choice, admission, the
worker's last check before the GPU), every picker's offer, every default and
Doctor's model check. The DGX Spark setup and the RTX 5090 setup are therefore
two declared sets, held by `tests/hardware-workflow-conformance.test.mjs`,
which also pins the 5090's own set. Spark model weights are pinned by hash in
`scripts/spark/models.tsv` and pulled by `scripts/spark/fetch-models.sh`.

### Clip Effect

A **Clip Effect** is one LTX 2.5 Creative Lab IC-LoRA (Deblur, Remove
compression, Colorize, Day to night, Clean plate, Add water, Upscale x2) run on
a Shot's current clip, DGX Spark only. The clip is the guide for the whole
denoise, so what is in it and how it moves stay while one quality changes. The
artist chooses the effect, a size from that effect's own list and a strength,
and accepts an exact instruction drafted from the model card's trained
convention with the Shot's words; a draft blank the artist must fill is refused
until it is. The Run is project and Shot scoped at the clip stage
(`ltx-clip-candidate`), binds the clip by its bytes, and produces a **clip
candidate**. The Shot changes only when the artist uses a finished candidate
whose Run recorded exactly that clip; the replaced clip moves into past takes.

A clip longer than one pass has been measured to hold at the chosen size is
made in **Clip Effect Windows**. The clip is cut, frame-exact and lossless,
into overlapping windows of the longest length that fits. Each window is its
own receipted Run on its own cut (recipe version 2), and all of them share the
candidate as their ledger resource, so only one is active at a time. The
candidate record is the orchestrator's durable cursor: a window gets its Run
only after every earlier window finished and while no stop is asked. The
finished windows are joined with a crossfade across each overlap and the
source clip's audio. A windowed result is used only when every window's Run
recorded its clip and the joined bytes are unchanged, and the Shot then names
no single Run for that clip. If nothing is driving an unfinished windowed
candidate after a restart, it shows as stalled until Resume.

### Board Panel

A planned picture with beat, composition, motion, camera, hold and optional
hash-bound sketch art. Quick sketches use z-image; reference sketches use Qwen
with a declared anchor. On the DGX Spark only, three comparison engines
(FLUX.2 klein 4B distilled and base, Z-Image Base) draw the quick sketch's
exact words on their own pinned packages (#165). The board's engine is inside
every sketch's source sha, so switching engines restales drawn panels. The
board also carries a sketch style (graphite, pencil storyboard, ink and marker,
blue-line rough, charcoal thumbnail, filament and colour media) and how figures
are drawn (as the words describe them, as silhouettes, or as wisps). Both are
per-piece choices inside the composed prompt, never a house default. The from-sketch still recipe binds current panel art
as Image 1 when a producer generates a still. Its snapshot and Run record that
input role. A Board Panel is not itself the adopted video start frame.

### Set Piece, Derived Landing, and Event Edit

A **Set Piece** is one event that happens TO a thing already in a place, planned
as three parts: an opening still, a Derived Landing, and an 8 s bridge clip
between them whose words describe the event and name no camera. The pitch names
three to five; the section plan gives a section at most one (headline at the
song's peaks, small elsewhere), and code reserves its two slots and its time.
A set piece is the only way the Director plans a bridge: a bridge between two
separately drawn pictures cuts or dissolves (MEASURED_REFERENCE §8bw).

A **Derived Landing** is the set piece's second slot, written by code from the
opening's event and never sketched: the same place, facet, frame and presence
as the opening, with `landing: {change, keeps}`. Its still is bound as an Event
Edit of the opening shot's accepted still, never drawn from words or a drawing
of its own. Whoever edits the opening (the shot writer, the text revision, the
artist) edits its landing: it is derived again from the opening's event.

An **Event Edit** is that still's one instruction: the change ("<thing> is now
<state>", adding something, never removing) followed by "<the opening's other
things> stay exactly as they are." (`composeLandingInstruction`), bound with the
opening's still as its only image and nothing about images in the words. The
planning card shows these exact bytes before any GPU work.

### Direction Intent and Direction Realization

**Direction Intent** is what the filmmaker wants to happen. **Direction
Realization** states how a selected Recipe can actually submit that intent:

- **planning-only:** recorded and visible, but not sent to the model;
- **prompt-guided:** compiled into one exact, visible prompt binding;
- **native-conditioned:** bound to an explicit graph-native control.

Prompt guidance and native conditioning are both stochastic. Neither is a
guarantee that the output obeyed the direction.

### Direction Binding and Capability Claims

A **Direction Binding** is a Recipe-owned mapping from one Direction Intent
field to an exact Declared Slot and execution stage. A **Model Capability
Claim** is a sourced assertion about behavior the model was designed or
evaluated to support, such as spatial reasoning or camera-aware motion. A
**Recipe Capability Claim** is a versioned assertion about what one exact
Workflow Package can submit and the evidence state supporting it.

Model capability does not imply Recipe access, and Recipe access does not prove
the output followed the direction. The Glass Box keeps the chain explicit:

```text
model claim → Recipe support → Direction Binding → Run evidence → verdict
```

Unsupported direction remains visibly unbound; runtime code may not infer a
binding from marketing language, model family, filename, or prompt prose.

### Execution Plan

The explicit decision to realize ordered beats as one continuous take or as
multiple Shots and cuts. Beat density alone cannot silently split a Shot or
select another workflow.

### Prompt Authorship, Recipe Qualification, and Run Discipline

**Prompt Authorship** records how the exact prompt text came to exist:

- **Exact:** producer-supplied text with no Cockpit compiler or assistant
  transformation;
- **Guided:** a versioned, Recipe-aware profile produced a visible candidate
  that the producer explicitly accepted as exact text.

**Recipe Qualification** records whether an immutable Qualification Record
covers this exact Recipe revision and scope: **Proven**, **Candidate**, or
**Unqualified**. Missing artifact hashes or evidence remain unknown and cannot
qualify a Recipe.

**Run Discipline** records why and how the Run is being made:

- **Production:** production media made under a policy that requires a Proven
  Recipe or labels/refuses the attempt as non-production;
- **Experiment:** a named baseline, hypothesis, and declared controlled
  variable; and
- **Chaos:** intentionally uncontrolled creative exploration with no causal
  claim.

These are independent facts. Exact prompts can be tested experimentally; an
Experiment or Chaos Run can use a Proven Recipe; and a Proven Recipe can accept
Exact or Guided prompts unless its scope says otherwise. AI authorship does not
qualify a Recipe. A promising Chaos result must be reproduced as an Experiment
before it can support a Qualification Record.

### Forensic Case and Evidence

A **Forensic Case** is the independent R&D workspace for acquired media,
bounded inspection and forensic findings. An **Evidence Item** is a distinct
acquisition of opaque original bytes, with exact byte count and SHA-256; two
acquisitions remain distinct even when their content is identical. An
**ExperimentSpec** freezes inputs, registered analyzer, parameters and resource
limits. An **ExperimentAttempt** records one governed execution without
silently retrying an uncertain launch.

A forensic **ArtifactRef** distinguishes encoded original, native decoded data
and display proxy. **Finding** distinguishes observation, measurement,
inference, hypothesis and unknown; these do not collapse into an authenticity
score. A **ForensicReceipt** seals the exact specification, execution, outputs,
findings and limitations. Export verification establishes package integrity,
not truthful acquisition or trusted time. These contracts are separate from
Generation Lab Runs and their receipt schema. See [Forensics Lab](docs/FORENSICS_LAB.md).

### Prompt Authoring Profile and Prompt Candidate

A **Prompt Authoring Profile** is a versioned, Recipe-specific set of applicable
fields, deterministic checks, advisory guidance, and assembly rules. A **Prompt
Candidate** is immutable proposed text plus the Shot revision, current-prompt,
source-field, and keyframe hashes, compiler or assistant identity, and
explanation. It has no render authority until the producer previews it and
executes **Use this exact prompt**. The LTX profile writes the motion text;
historical unseparated Shots retain their original read rules. A later Run
binds the accepted value to its Declared Slot. Queue-time code never enhances text.

### Panel Arrows at Build

A Board Panel's **red arrows** say something inside the frame moves, from where
to where; its **camera move** draws the blue ones. Build turns the red arrows
into frame-literal words: one name-free sentence in the Shot's motion prompt,
after the panel's motion line and before the camera phrase ("Movement in the
frame runs from the lower left toward the upper right."), and, for a single
arrow on a cast panel, where that figure stands in the first frame of the
keyframe prompt ("At this first moment Zero is at the lower left of the frame,
turned toward the upper right"). An arrow's note stays caption-only. The sketch
prompt never sees an arrow, and a panel with no arrows builds the same text as
before. The camera move still never reaches `Shot.cameraMove`. The guided
motion panel on a Shot built from a panel opens on the same words: the action
as the panel's words, motion line and arrows, and the camera as the board
move's sentence (the static marker for a locked-off panel), so accepting a
guided prompt keeps Build's motion words instead of replacing the camera with
"The camera remains static."

### Artist Still Direction

An **Artist Still Direction** is an accepted exact instruction and an ordered
list of image inputs, each with an explicit composition or identity role and
frozen file identity. Composition, subject and treatment draft fields help
author the instruction; they are never appended at queue time. The artist can
keep a named reference's appearance, copy a project look into the visible draft,
or write a custom treatment. Changing project look does not rewrite acceptance.

`Shot.stillDirection` owns new still generation. Its source selects an existing
Z-Image package when there are no inputs, or the existing one/two-image Qwen
package. On the DGX Spark only, `Shot.stillEngine` may name a FLUX.2 klein 4B
model instead (#165). The same accepted instruction and the same ordered image
bytes then bind to klein's package for that image count. The model is inside
the still's source snapshot (version 2), never inside the accepted direction. All public still render URLs and bulk generation require this same
acceptance. Selected character references come from frozen project descriptors;
no missing view is silently replaced. A drawing requires explicit selection.
An accepted plate remains selected when its generated result lands; using that
new result as the next plate is another explicit choice.

Historical `Shot.prompt` and from-sketch `instruction` records retain their
original versioned meaning. Existing art and motion survive direction
acceptance. The current artifact's Run is distinct from the accepted plan for
its replacement. See [the September 8 decision](docs/adr/2026-09-08-artist-direction.md).

### Training Set, Training Run, Recipe and Trainer Backend

Subject training (issue #181). A **Training Set** is the artist's pick of
LTX-drawn material of one library character: Lab take frames, clips or
pictures, each bound to the SHA-256 of the bytes its take's receipt names,
each with the artist's caption and a role (train, held out, or dropped with a
reason), and the set's **trigger**, stored exactly as the artist typed it. A
train caption that lacks the trigger is refused; nothing ever adds it. The
set's digest (the dataset hash) is computed from its rows. A **Training
Recipe** is every number a run trains with, versioned and digested. A
**Trainer Backend** is an installed trainer the Cockpit runs as its own
process, never imports (ai-toolkit is built; ltx-trainer is not). A
**Training Run** freezes one set snapshot and one recipe; each GPU attempt at
it (the start, each resume) is a `training` job on the one ledger, and its
record holds the dataset digest, recipe digest, base SHA, trainer commit, venv
lock, every checkpoint's SHA-256 and key check, the memory series and the log.
Only a labelled button starts or resumes one.

### Measurement and Verdict

A **Measurement** is an instrument result bound to an instrument version, an
artifact, and its visibility limits. A **Verdict** is the producer’s or a
validated gate’s decision about a Run. A metric does not become a verdict by
crossing an uncalibrated threshold, and an unmeasurable frame is not a failure.

### Evidence Epoch

A named boundary within which evidence contracts are comparable. Historical
rows remain available, but cannot silently qualify as current findings,
recommendations, gates, or training proof.

### Publication

The placement of one exact Visual Workflow revision at one ComfyUI library
target/path. One revision may have multiple targets. Each target’s state is one
of: exact, drifted, missing, or library unavailable; a package without a Visual
Workflow reports no visual artifact. Publishing copies exact bytes; it does not
convert formats.

### Glass Box

The read-only projection that lets a user inspect Recipes, Runs, workflow
diffs, traces, artifacts, measurements, and verdicts. Opening the Glass Box
must not reconcile, migrate, queue, train, settle, or otherwise alter durable
state.

### Legacy Managed Path

Code that builds or mutates graphs outside the Sovereign Workflow contract.
Legacy managed paths remain available only when explicitly labeled and fenced;
they cannot define the baseline. Re-entry requires a Workflow Package, declared
controls, a graph-diff guard, and a Generation Receipt.

## Catalog axes

Catalog fields do not overload unrelated concepts:

- **provenance class:** canonical, fork, or reference;
- **artifact format:** API, UI, wrapper, or invalid;
- **operational status:** sovereign, unverified, quarantined, or retired;
- **artifact role:** execution, visual/editor, training wrapper, or supporting
  evidence.

For example, an API-format fork can be a cataloged execution artifact without
being an offered producer lane. Catalog presence and active admission are
separate facts. The old training-wrapper example was deleted with training;
it is not an available package.

## Relationships

```text
Workflow Package
├── Visual Workflow ──publish exact──▶ ComfyUI workflow library
├── API Workflow ─────guarded compile▶ submitted graph
├── Declared Slots ───bound by───────▶ Recipe
└── provenance ───────canonical/fork▶ source history

Recipe ──creates──▶ Run ──records──▶ Generation Receipt
                                      ├── graphs
                                      ├── artifacts
                                      ├── measurements
                                      └── verdict

Glass Box ──reads────────────────────▶ catalog + receipts + trace
Director  ──advises from─────────────▶ explicit current evidence only
Producer  ──confirms reorder proposal▶ shared reorder owner + atomic decision

Storyboard Plan ──contains───────────▶ Shot ──orders──▶ Shot Beat
                                                       ├── Board Panel
                                                       └── Direction Intent
Recipe ──declares Direction Binding───────────────────▶ Declared Slot

Prompt Authoring Profile ──proposes──▶ Prompt Candidate
Producer ──accepts still direction───▶ Shot.stillDirection
Producer ──accepts motion text───────▶ Shot.motionPrompt
Recipe ──binds accepted exact text───▶ prompt Declared Slot
Run ──records────────────────────────▶ Recipe Qualification + Run Discipline
```

## Invariants

1. An artifact revision’s bytes never change in place.
2. In a conforming Sovereign Workflow lane, runtime graph deltas are limited to
   exact Declared Slots and checked again at the final queue boundary.
3. In a conforming lane, submitted and executed graphs are separate evidence.
   Where ComfyUI history exposes the executed graph, adoption requires the
   expected parity contract.
4. Prompt text is a declared input. Translation, sanitization, stability prose,
   camera language, and negatives are changes—not free preprocessing.
5. Visual and API workflows are paired only through explicit provenance; one is
   never destructively converted into the other.
6. Read routes are durable reads. Any reconcile, resume, migrate, settle, train,
   or queue operation needs an explicit mutation command.
7. Every heavy-model command uses the shared residency guardian and matching
   lock. A workflow contract never bypasses GPU safety.
8. Filenames, “latest” rows, and UI badges are not provenance. Hashes and Run
   identities are.
9. A source upload, generated derivative, instrument score, and human approval
   are different evidence roles and remain distinguishable.
10. The Director can explain and recommend from current receipts; it cannot
    invent missing evidence or silently execute advice. It may draft planning
    proposals on its own on the CPU brain (setup, treatment card, looks,
    casting cards, board words); a draft changes no accepted field. Accepting a
    displayed card, by its button or by a typed plain "yes" when exactly one
    CPU card is on screen, is the artist's action and runs the existing route
    with that card's payload. GPU work starts only from a labelled button; no
    typed text reaches a render. Generic finding execution and autonomy remain
    fenced.
11. An existing character Source Artifact changes through explicit selection.
    Later reference upload, generation, replacement and restore do not move it.
    Initial headshot creation may bootstrap an absent source; the actual store
    command owns this narrow exception.
12. Project Character Snapshots are immutable with respect to library edits.
    Refresh requires an explicit recast and records the exact source hash. A
    Shot's cast is its own list and nothing else; no project or scene level
    exists to inherit from.
13. Storyboard direction is planning-only until a selected Recipe declares a
    visible Direction Binding. Persisting a Shot Beat cannot alter a prompt,
    workflow graph, or engine selection.
14. A Board Panel cannot become a generative input by naming convention,
    proximity, or fallback. Promotion is explicit and receipted.
15. Prompt Authorship, Recipe Qualification, and Run Discipline are separate
    evidence. A compiler, assistant, lint rule, Director suggestion, or
    Storyboard field cannot alter `shot.prompt` until the producer accepts the
    complete exact text; only a later Run binds it to a Declared Slot.
16. Proven status belongs to a pinned, scope-qualified Recipe revision, not to
    a checkpoint name, a set of weights, an AI-written prompt, or a successful
    uncontrolled Run.

## How we speak in product and code

- Name who actually owns the value, per lane. The dead engine's workflow declared
  its own frame count; on `ltx25-i2v` it inverts — the app declares the seconds
  and the graph derives the frames — so say **“the app submitted a 6-second take;
  the graph derived 145 frames.”**
  The rule is never “the workflow owns it”; it is “say who owns it here.”
- Say **“the prompt slot received this exact text”**, not “the prompt was
  enhanced.”
- Say **“identity was not measurable at this face size”**, not “identity failed.”
- Say **“submitted graph differs at these declared paths”**, not “same workflow.”
- Say **“no human verdict recorded”**, not “unreviewed means passed.”
- Say **“legacy run, recovery-held”**, not “still rendering” when no owner is
  advancing it.
- Say **“fork this canonical workflow”**, not “save over the template.”
- Say **“select this Source Artifact”**, not “make this the primary image.”
- Say **“relink/recast to refresh the frozen snapshot”**, not “sync the project
  to the character library.”
- Say **“prompt-guided camera direction”**, not “camera control,” when the only
  submitted mechanism is prose.
- Say **“planning-only; not submitted”**, not “the model will use this later.”
- Say **“the model claims spatial intelligence; this Recipe realizes it through
  these bindings”**, not “spatial intelligence is enabled.”
- Say **“Guided candidate; exact text accepted by the producer”**, not “the AI
  optimized the prompt.”
- Say **“this Recipe revision is Proven for this scope”**, not “proven weights”
  or “this Run is Proven.”
- Say **“Chaos candidate; rerun as an Experiment”**, not “this change worked.”

## Current implementation

The code owns the runtime lane map: `lib/system/hardware/workflow-hosts.json` declares which package runs on which
machine, and `lib/comfy/ltx-package-selection.ts` owns the offered clip packages and defaults. The
[feature matrix](docs/FEATURE_MATRIX.md) owns the release-facing active/paused/deleted classification. In the private
repository, `docs/COMPLETION_MATRIX.md` holds each capability's status with its evidence and the current served build.
The September current-state record (`docs/archive/2026-09-19/CURRENT_STATE.md`, private) and the old July recovery
posture are history.

Read the actual resource adapter before inferring adoption behavior. Project
stills—including conditioned Qwen—adopt verified outputs automatically.
Optional Human Review is separate evidence. Managed character views follow
their own explicit adoption lifecycle; one lane's gate does not govern another.
