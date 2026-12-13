# The Director: capabilities

What the Director can do in a conversation, what it cannot, and how each operation is confirmed. Read from the code:
the operation catalogue (`lib/director/operation-catalogue.ts`), the semantic reading's operation lists
(`lib/director/semantic-shot-intent.ts`), the direct kinds (`lib/director/semantic-basis.ts`), the capability adapters
(`lib/director/semantic-studio.ts`) and the typed-authority record (`lib/director/typed-authority.ts`). When this page
and those files disagree, the files are right. How the pieces fit is in
[DIRECTOR_ARCHITECTURE.md](DIRECTOR_ARCHITECTURE.md).

A capability listed here is wired: its owner, its validation and its confirmation are covered by the test suite.
Whether the Director *understands* a given phrasing well on your models and hardware is a separate question that only
your own evaluations answer (see [Evaluating it yourself](DIRECTOR_ARCHITECTURE.md#evaluating-it-yourself)).

## How an operation is reached

| Reach | How it runs | Which operations |
|---|---|---|
| **Records answer** | Answered from the project's records by server code, with no model. | Questions about what was requested, proposed, accepted, rendered, running or failed, and recall of earlier decisions. |
| **Direct** | Runs on the reading or the typed words, because it saves and renders nothing. | Reads, previews and unadopted drafts: `inspect-character-references`, `review-board-production`, `preview-still-direction`, `review-cut`, `review-project-quality`, `propose-story` (`DIRECTOR_SEMANTIC_DIRECT_KINDS`). |
| **Card** | Offered as a card that states what it will do, its GPU cost and what it leaves alone; runs only when the artist presses it, after the command is rebuilt from the current records and re-checked by hash. | Every other operation the Director can start. |
| **Typed confirmation on a review on screen** | Typed words bound to the exact proposal the artist is looking at (its hash) run directly. Listed so the exception stays visible. | `DIRECTOR_TYPED_BOUND`: enable, export or trim the shown cut; save the shown still instruction; the shown character-reference steps; the shown take proposal's clip authorization; the artist's own clip and image verdicts; applying the shown Editor proposal. |
| **Pointed at its own button** | Typed words run nothing and point at the control that does it. | Saving a revised motion instruction (`DIRECTOR_TYPED_POINTED`). |
| **Human only** | Never offered by the Director. | Clip and image verdicts (outside a typed verdict on the clip shown), release approval, marking a Film complete. |

The semantic reading and its cards are on with `ZB_DIRECTOR_SEMANTIC=on`. With it off, the Director reads only its
typed grammar (exact phrases each family's parser accepts) and offers no cards.

## Shot operations

On a Film with Shots, the reading can name one Shot operation (`DIRECTOR_SEMANTIC_SHOT_OPERATIONS`). The Shot is
resolved from the records (its number, an earlier turn's resolved Shot, or a question when the words do not establish
it); a description alone does not establish a Shot.

| Operation | What it leads to |
|---|---|
| `inspect-shot` | The Shot's saved motion instruction and its recorded takes (seeds, status, how many). |
| `reproduce-take` | A proposal to render the same take again, identical inputs and seed; the clip runs only on its card. |
| `variation-take` | A proposal for another take from the Shot's opening still and its current saved motion, with a new seed; the clip runs only on its card. |
| `revise-motion` | The motion specialist drafts a revised motion instruction; the artist saves it with its own Save. |
| `revise-still` | A previewed revision of the Shot's opening still instruction; saving it is a card. |
| `compare-takes` | A discussion of the Shot's takes from what is recorded (the Studio does not watch video). |

A take proposal (`reproduce-take`, `variation-take`) binds every input its clip will use by hash, and is offered on the
motion lanes whose inputs it binds in full: the two-stage lane, and the trained-adapter lane, where it also binds the
Shot's recorded adapter (its bytes, LoRA, strength and trigger) and admission is held to that same adapter
(`DIRECTOR_MOTION_PROPOSAL_LANES`, `lib/director/motion-render-proposal.ts`). On any other lane the reply says why
(a bridge's end frame, multi-subject reference images, a reference sheet or audio that a proposal does not bind yet),
nothing is rendered on another lane, and the Shot's own Motion controls render it.

The other outcomes of a reading are conversational: `preserve` (keep what is there), `confirm`, `discuss`, `clarify`
(one question), `human-only` (a decision only the artist makes) and `studio` (one of the Studio operations below).

## Studio operations, by family

Each Studio operation is a catalogue kind with one owner. "Card" means it runs only on the artist's press; "GPU"
means its card states a bound on new GPU runs and the owner's admission checks apply when it runs.

### Film intake and story

| Kind | Reach | What it does |
|---|---|---|
| `configure-film-intake` | card | Sets the Film's length and cast counts. |
| `create-film` | card | Creates a new Film project. |
| `propose-story` | direct (card when a draft is already waiting) | Drafts a story; nothing is adopted. |
| `revise-story` | card | Replaces the draft under review with a revision. |
| `adopt-story` | card | Adopts the story shown. |
| `start-film-planning` | card | Starts planning from the adopted story. |

### Planning questions

In the planning phase the reading may name the waiting question's own decisions (`DIRECTOR_PLANNING_STUDIO_KINDS`),
each a card bound to that question, and the Board's card operations below when their adapters say they are available
(`DIRECTOR_PLANNING_BOARD_KINDS`).

| Kind | Reach | What it does |
|---|---|---|
| `accept-notes`, `accept-planning`, `choose-pitch` | card | Accepts the Film Notes (then one picture is drawn of each look: GPU), a planning proposal, or one pitch with the visual style written from it. |
| `request-correction` | card | Sends a correction to the question waiting. |
| `continue-text-planning` | card | Continues planning from accepted notes. |
| `select-location`, `create-location` | card | Reuses a library location or creates a new one for the question. |
| `authorize-proofs` | card, GPU | Authorizes concept proof images within the stated budget. |
| `cancel-proofs` | displayed control | Cancels the active proof group. |
| `continue-from-look` | displayed control | Approves the visual style of the chosen look, writing it first when needed, then writes the cast for review. |
| `new-looks` | displayed control, GPU | Writes three new looks and draws up to four pictures of each (twelve new images at most). |

### Characters and assets

| Kind | Reach | What it does |
|---|---|---|
| `inspect-character-references` | direct | Shows which characters have usable references. |
| `prepare-character-reference` | card | Prepares one reference view for a character; nothing renders. |
| `reuse-character-source-full-body` | card | Reuses the character's reviewed source; no new image. |
| `authorize-character-reference` | card, GPU | Renders the one reference image previewed. |
| `review-character-reference`, `adopt-character-reference` | the artist's own decision | Never proposed by a reading. |
| `prepare-assets` | card | Prepares the asset phase. |
| `authorize-asset-candidates`, `authorize-asset-batch` | card, GPU | Draws asset candidates (one to three each) within the stated budget. |
| `pick-asset-candidate`, `carry-forward-asset-cast` | card | Picks a reviewed candidate; carries an existing cast forward. |
| `make-asset-official` | card | Makes a picked, reviewed candidate official; the card says this is irreversible. |
| `cancel-asset-candidates`, asset variants (`draw-`, `animate-`, `pick-`, `make-asset-variant-official`) | displayed controls | Not reached by the reading. |

### Board

| Kind | Reach | What it does |
|---|---|---|
| `review-board-production` | direct | Reviews the Board. |
| `edit-board-panel-words` | card (exact quoted words only) | Changes one panel's picture words to the artist's exact words. |
| `authorize-board-panel-sketch` | card, GPU | Draws one panel's sketch. |
| `accept-board-picture-edit` | card | Accepts a previewed picture change. |
| `approve-build-board-production` | card | Approves the Board and builds its Shots. |

### Stills, motion and production

| Kind | Reach | What it does |
|---|---|---|
| `preview-still-direction` | direct (exact words: card) | Shows a Shot's opening still instruction, the artist's exact words, or the Director's proposed words, each labelled with its author. |
| `save-still-direction` | card | Saves the previewed instruction. |
| `preview-literal-motion` | typed form only | Previews motion from the artist's literal words; a reading's paraphrase never stands in for them. |
| `save-motion-candidate` | its own Save button | Saves a revised motion instruction. |
| `authorize-production-clip` | the take proposal's card, GPU | Renders one clip. |
| `authorize-production-stills` | card, GPU | Records an allowance for the named Shots' stills. |
| `render-authorized-still` | card, GPU | Renders one still under a recorded allowance. |
| `extend-generation-budget` | card, GPU | Raises a used-up allowance by the stated number. |
| `record-image-verdict`, `record-clip-verdict`, `correct-clip-review-attribution` | the artist's own decision | Never proposed by a reading. |
| `shoot-shots-as-one-take` | typed words only; shows the Editor's own card, whose press is GPU | "Shoot shots 1 and 2 as one take" (numbers as the Editor shows them; also "this shot and the next"): 2-4 consecutive shots of one Film scene. The reply plans the take as the Editor does and mounts the Editor's "Shoot shots N–M as one take" card under it, opened on those shots (each shot's own words joined by the cut sentence, editable; each still and its frame; length; cost). The turn itself saves and queues nothing; only the card's press queues the take, on the Spark. A plan that cannot be made is answered in the planner's own words, naming the shot. |

### Cut, Editor and quality

| Kind | Reach | What it does |
|---|---|---|
| `review-cut` | direct | Shows the cut. |
| `enable-exact-cut` | card | Puts the shown cut in use. |
| `trim-exact-take` | card | Trims one take in the shown cut by a stated amount. |
| `export-exact-cut` | card | Exports the shown cut (a CPU export job). |
| `apply-edit-sequence-review` | the Editor proposal's own card | The Editor drafts an edit proposal from the artist's words; only its card applies it. |
| `review-project-quality` | direct | A read-only quality review of the Film. |

## What the Director does not do

- **Operations it cannot start.** The catalogue's unsupported list (`UNSUPPORTED` in `operation-catalogue.ts`) covers
  requests such as lip-sync, inpainting, pose transfer, adapter training, music generation, 4K export, and the Lab's
  retake and extend. An explicit request for one is answered by the server, without a model, with what the Studio does
  offer instead and where (for example, adapter training and 4K upscaling live in the Lab), read from the owners on
  this machine.
- **Never offered:** verdicts on clips and images, release approval, marking a Film complete, stopping, deleting or
  restoring a take, and reordering Shots (a reorder has its own proposal card outside the conversation).
- **Never composed:** exact words the artist did not write, a typed phrase the artist did not type, hidden prompt text
  in the artist's instruction, or an acceptance on the artist's behalf.

## Known limits

- The semantic reading needs the planner model. When it is not available, a turn that needs a reading says so and
  changes nothing.
- Reach depends on the project's phase. While a Film is in its planning phase the reading offers only the waiting
  question's decisions and the Board's cards; the asset and character-reference operations are then reached through
  their displayed controls, or typed words, which are offered as their cards.
- Understanding is probabilistic. A reading can choose the wrong operation or miss part of a message; the cards, the
  re-check at the press and the artist's consent are what keep a wrong reading from changing anything. Inspect any turn
  in the Director Brain to see what was read, decided and run.
