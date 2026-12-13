# Artist direction owns the next image

The September 8 redesign is explicitly authorized by the owner and addresses
#49, #108, #118, #136 and #137. The engineering checkpoint at `748d930` preserved
working controls but did not solve competing creative instructions. This
decision supersedes automatic drawing-first versus character-first selection
for **new** still generation. Historical Runs retain their original recipes.

## Problem

The old general drawing-to-still composer injected Zero-specific anatomy and
scenery, forced palette into light, and bound a different instruction from the
one displayed in Workshop. Brain planning also imposed portrait framing,
camera variety, depth layers and human anatomy across unrelated projects.
Those are artistic decisions, not required slots in Z-Image, Qwen or LTX.

The approved Ocean of Rings still demonstrates one successful combination of
reference bytes and authored text. It is a regression control, not the default
appearance for photography, cinema, illustration, abstraction or other beings.

## Decision

One project workspace contains Brief, Look, References, Board, Still, Motion
and Edit. The existing project, board, library, timeline, ledger and resource
guardian remain the state and execution owners. Advanced controls live inside
their relevant stage. The former Guided/Workshop switch is retired.

The Still editor separates three draft concerns:

- **Composition:** words, the selected panel drawing, or an explicitly selected plate.
- **Identity:** explicitly chosen, frozen project character references. A drawing
  and one identity use two image slots; two identities without a drawing also
  use two. Text-only work has no image input. Missing views never fall back silently.
- **Treatment:** preserve the appearance of a named image input, or author a
  custom treatment. Copying the project look is a visible draft action.

These draft fields help the artist write an instruction. The final editable
instruction is authoritative. Preview shows its exact text and the ordered
input images; acceptance records that material. Queue time never appends a
descriptor, medium, anatomy, scenery, palette, camera direction or style clause.
Changing draft choices requires the artist to update or deliberately retain
their exact wording before review. The interface must not suggest an ignored
draft field has already affected the executable instruction.

`Shot.stillDirection` v1 records exact instruction, ordered inputs with origin,
file locator, SHA-256 and length, treatment/draft provenance, content revision
and acceptance time. The content revision excludes acceptance time. The
`project-keyframe-artist-intent@1` recipe uses the existing project-keyframe
resource and existing pinned Z-Image/Qwen graph variants. The workflow graphs,
model packages and guardian do not acquire a second implementation.

Selected-reference replacement requires another review; unrelated motion or
project-look edits do not rewrite an accepted still. An accepted plate remains
its own frozen input when a new result is adopted. The current image and its
Run are displayed separately from direction for the next render.

All public still render URLs and the bulk verb use this accepted contract.
The artist editor sends the accepted revision it displays when rendering;
admission refuses if another tab has accepted different direction. Compatibility
URLs and the bulk verb use the current saved direction, while retaining the same
accepted-input and admission checks.
Legacy projects keep their existing media but require review before generating
a new still. Reads never migrate a project. Old recipe/source parsers and
receipt verification remain available; obsolete admission-only wrappers are
removed. Motion acceptance writes motion only after a Shot has its own still
direction, and still acceptance first preserves any legacy motion fallback.

Planning and casting proofs use the artist's chosen material without compulsory
human anatomy, portrait/high-vantage framing, depth layers, tilt prohibitions
or camera variation. Explicit choices in a managed-view recipe retain their
separate versioned meaning.

## Capability selection

The Motion stage offers opening-image animation, two subject references, and
the advanced reference-sheet method. Output size and temporal upsampling are
separate choices. One shared mapping resolves supported combinations to the six
existing package IDs. Changing size preserves the chosen method and temporal
setting; unsupported combinations refuse explicitly. Unknown historical pins
require an explicit replacement in the editor.

The catalog groups Qwen and LTX by engine, with exact graph variants inside a
technical disclosure. The five verified Qwen graphs share one model manifest;
image cardinality, canvas handling and historical consumers explain the
variants. They remain immutable and inspectable. Package byte verification is
not a visual-quality verdict. Ingredients and Licon MSR remain distinct adapters;
the local inputs differ and their visual comparison has not been established.

## Verification boundary

Contract tests must prove exact text and image bytes reach compilation and
receipts, stale review cannot commit, current media survives acceptance, and
every public render entrance respects the same direction. UI tests execute the
mounted controls and preserve working approvals, links, settings and editing.
Changed guards require failing mutations while the GPU is idle.

Technical visual acceptance uses isolated projects through Cockpit HTTP routes,
one job at a time. Text tests establish authorship and routing; they cannot
qualify a visual style or guarantee the model will reproduce pose or anatomy.
No failed experiment may replace an artist's displayed still.

## Amendment 2026-09-14: Director drafts and accepted cards (#156)

The owner asked for one Director sidebar that moves through the steps and
drafts each one, asking "this or that". The planning assistant toggle is
retired; its actions have one owner (`usePlanningActions`) shared by the
sidebar step card, the proposals shown on the Look, References and Board
stages, and the legacy Guided face.

- The Director may start CPU planning drafts by itself when a step opens and
  the brain is online: the setup from a treatment, the treatment card, three
  looks, casting cards. Each draft is a proposal; no accepted field changes.
  A step the artist skips is not drafted again in that browser, and a draft
  is attempted once per session.
- Accepting a card is the artist's action: its button, or a typed plain "yes"
  when exactly one CPU card is on screen. Hedged or negated words are notes.
  The accept runs the existing route with the displayed payload.
- Drawing looks, casting proofs and character views use the GPU and remain
  labelled buttons. No typed text reaches a render route.
- The DP and hue passes move to preview then per-panel acceptance instead of
  rewriting panels directly.

## Amendment 2026-09-14: the model that draws a still (#165)

The owner asked whether FLUX.2 [klein] 4B can make the official keyframe in
place of Qwen-Image-Edit. Comparing the two needs the same accepted direction
drawn by each model, with nothing else changed.

- The model is a per-Shot choice, `Shot.stillEngine`, outside the accepted
  direction. The direction revision and its preview never name a model.
  Changing the model does not ask for a new review.
- With no model chosen, admission writes exactly the version 1 source
  snapshot and payload it wrote before. Every existing Run reads unchanged.
- A klein model writes a version 2 snapshot that names it, under recipe
  version 2. It binds the same slot ids and values (instruction, ordered image
  selectors, seed, raster, prefix) on klein's package for the image count:
  text-to-image, one-image edit or two-image edit. Only the package differs.
- The klein packages are Spark-only. They are refused when chosen, before
  admission compiles or stages anything, and before the worker prepares the
  GPU. The shot editor offers them only where the still-direction read lists
  them.
- No visual verdict exists. Promotion to either machine's default waits for
  the owner's comparison and a 5090 fit check.
