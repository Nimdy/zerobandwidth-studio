# The Director: architecture

The Director is the Studio's conversational collaborator. An artist talks to it about a project; it answers from the
project's records, proposes changes through the Studio's own tools, and records what every turn did. This document
describes how it is built, from the code. What it can do, operation by operation, is in
[DIRECTOR_CAPABILITIES.md](DIRECTOR_CAPABILITIES.md); how to watch and inspect a turn is under
[Observability](#observability) below.

The Director is an evolving system and can be wrong. Nothing here is a claim about how well it answers; that is
something you measure on your own installation (see [Evaluating it yourself](#evaluating-it-yourself)).

## Principles

1. **The records are the truth.** A statement that something was requested, proposed, accepted, queued, running,
   completed, failed or cancelled, or is current or superseded, is written by server code from the canonical records
   and the owners' results. Model text is shown as model-written discussion and never carries an operational statement.
2. **A model proposes; the application decides; the artist consents.** A model may read the artist's words into a
   proposed operation. The application resolves every target from the records and validates the arguments with the
   owning family's own parser. Anything that writes is offered as a card and runs only on the artist's press. The
   interpretation is never its own authorization.
3. **Existing owners do the work.** The Director has no execution path of its own. Every operation reaches the same
   owner function the Studio's controls use, with the same checks: bindings, hashes, versions, admission and budgets.
4. **Human judgment stays human.** Verdicts on clips and images, release approval and marking a Film complete are never
   offered by the Director.
5. **Observable by construction.** Every turn writes a bounded trace of what the code did, and the reply says which
   part the server wrote and which part a model wrote.

## A turn, end to end

The project conversation route (`app/api/projects/[projectId]/director/route.ts`) handles a turn in this order. The
header chat (`app/api/director/chat/route.ts`) is a smaller surface over the same pieces. The stages match the subsystems
the turn trace records (`DIRECTOR_TRACE_NODES` in `lib/director/turn-trace.ts`).

| Stage | Modules | What happens |
|---|---|---|
| Intake and the request ledger | `lib/projects/director.ts` (`beginDirectorRequest`, `finishDirectorRequest`) | The request is claimed once. The same request id again replays the stored answer; a retry never runs twice. The ledger is the only writer of Director messages. |
| Understanding | `request-head.ts`, `stated-version.ts`, `message-intent.ts`, `correction-target.ts` | Fixed rules read the scope phrase and the record it names, any stated version (match, conflict, unresolved), and whether a message is a question, a request, a correction or a statement. |
| Routing | `question-route.ts`, `operation-catalogue.ts` | Decides which owner answers: the records, a fixed server reply, a typed command, a card press, the semantic reading, or the conversation model. Deterministic owners get the turn first. |
| Records and awareness | `awareness.ts`, `awareness-store-server.ts`, `records-answer.ts`, `project-facts.ts`, `decision-recall.ts`, `evidence-view.ts` | A snapshot of the project for this turn: requests, proposals, accepted and superseded records, running work, failures, capabilities. A records question is answered straight from them with no model. |
| Semantic reading | `semantic-shot-intent.ts`, `semantic-intent.ts`, `semantic-shot-server.ts`, `semantic-planning.ts` | When enabled, the planner model reads the message into a schema-constrained record: the message's acts first (prefers, accepts, corrects, keeps, conditions, defers, asks to run, asks, agrees), then one operation. The application's decision checks it against the records. |
| Capability adapters | `semantic-studio.ts`, `semantic-basis.ts` | One adapter per Studio operation: whether it is available now, how to build the exact command from the records, how to rebuild it at the press, and what its card says. |
| Conversation model | `context-pack.ts`, `model-routing.ts`, `conversation-server.ts`, `lib/brain/room-pass.ts` | For a discussion turn: the authoritative context the model is given, which model answers, and the call itself, recorded in a Room Pass. |
| Checks | `fact-claims.ts`, `plain-names.ts`, `conversation-server.ts` (`settleDirectorAnswer`) | Sentences the records do not support are removed; internal names are replaced with the artist's names; and if the records changed while the model wrote, the answer is re-read or withheld. |
| Proposal, consent and execution | `project-conversation-server.ts`, `command-outcome-server.ts`, the family owners | A card waits for the artist's press. The press is bound to the exact card and command hash, rebuilt from the records as they are now, and run by the owner. |
| Outcome and delivery | `turn-outcome.ts`, `answer-provenance.ts`, `room-pass-delivery.ts` | What the turn actually did, said by the server and checked against the post-command records, and which portions of the reply the server or a model wrote. No model text is shown before the turn's checks finish. |

### The semantic reading

The reading turns natural words into at most one proposed operation from a bounded set
(`DIRECTOR_SEMANTIC_OPERATIONS`): Shot operations (inspect a Shot, reproduce a take, a variation take, revise the
motion, revise the still, compare takes), the conversational outcomes (preserve, confirm, discuss, clarify, human-only),
and `studio`, which names one Studio operation by its catalogue kind with a few typed arguments. The model is told the
operations available in the current state and, separately, the ones that are not possible now with the reason, so a
request for an unavailable operation gets that reason back instead of being squeezed into the nearest available one.

The model is never trusted for: whether a Shot exists, whether a number the artist typed was typed, whether an earlier
turn resolved what it carries forward, whether a still or a motion instruction exists, whether anything was approved, or
whether anything may render. The application reads each of those from the records.

**Intent before operation.** The reading records the message's acts, each with the artist's own words, before it names
an operation, and the application holds every card to them (`directorIntentGate`): a deciding card (accept, choose,
adopt, approve, select, save, apply) needs the artist to accept, prefer or agree, and is never offered while the same
message asks for a change, sets a condition or puts the decision off; a running card (GPU work, spending, export) needs
the artist to ask for it to run or to agree.

**Where it applies.** The reading runs on Films with Shots, on Films still being set up, and, in the planning phase,
only for the waiting planning question's own decisions, and only for a turn that would otherwise go to the conversation
model: deterministic owners (records answers, operational server replies, typed commands) always get the turn first.
When the planner model is not available the turn says so plainly and changes nothing.

### Cards and the press

A capability adapter (`semantic-studio.ts`) builds the exact command from the records: every id, hash and binding comes
from what the artist has on screen (the displayed question, story draft, Board review, still preview or cut review), and
only the artist's own values (a length, a note, exact quoted words) come from the reading, validated by the family's
own parse function. The result is the command, one question, or a plain sentence saying the Studio cannot do it here.

- `mode: "direct"` is allowed only for reads, previews and unadopted drafts (`DIRECTOR_SEMANTIC_DIRECT_KINDS` in
  `semantic-basis.ts`).
- Everything else is a card. The card states what the press will do, its cost in GPU runs, what stays and what it does
  not do.
- The press (`POST /api/projects/[projectId]/director` with `command` and `semanticPress`) is refused before any owner
  runs when the card is not a server-written proposal in this conversation, the command or its hash differs, a newer
  card of that kind exists, the card was already pressed, or the command no longer rebuilds to the same hash from the
  current records.
- The shared semantic basis (`bindDirectorSemanticAdmission` in `lib/projects/director.ts`) binds the admission on the
  request ledger to the artist's message, the command hash, its kind and mode, the reading's Room Pass and the resolved
  targets. A card is spent once, inside the same ledger transaction that admits it, so two presses cannot both run.
- A typed "yes" re-presents a waiting card; it never runs one.

### Typed words

Before the semantic reading existed, closed parsers read exact typed phrases into commands; they still run first
(`DIRECTOR_TYPED_PARSERS` in `typed-authority.ts`). With the semantic Director on, a write a typed parser reads is
offered as its card and runs only on the press, except a short, listed set of confirmations bound to an exact proposal
on screen and the artist's own recorded verdicts (`DIRECTOR_TYPED_BOUND`). A typed motion save runs nothing and points
at the revised instruction's own Save button (`DIRECTOR_TYPED_POINTED`). The Director Brain's routing view reads the same
module, so what it shows and what the route enforces cannot disagree.

### Models

- **The planner model** (the 35B in `brain/`) reads requests for the semantic reading and can answer conversation turns.
- **The chat model** (a 4B) answers conversation turns when the planner is not loaded and idle.
- `model-routing.ts` chooses once per turn from the residency owner's read-only state, on the hardware profiles that
  allow planner routing (`DIRECTOR_PLANNER_ROUTING_PROFILES` in `lib/system/hardware/profiles.ts`). Records answers are
  written before any of this, and the context, validators, allowed operations and records are built before a model is
  chosen and are the same for either model. The choice changes the endpoint, nothing else, and is recorded on the turn.
- Every model call is recorded in a Room Pass (`lib/brain/room-pass.ts`); its raw answer is readable only when the turn
  delivered it as written.

### Evidence

The Studio evidence contract (`lib/studio/kernel/evidence.ts`) is pure and domain-neutral: a versioned `EvidenceItem`
(scope, entity and version, kind, standing, origin, source binding, derivation), strict decoding, a scope guard, and a
rule table naming the evidence each claim class requires (`evidenceSupports`). Missing, unread, stale, superseded and
conflicting are distinct standings, and a missing scope never means "all". The Director's adapter
(`lib/director/evidence-view.ts`) projects an owner's result and the post-command re-read into evidence items; the turn
outcome (`turn-outcome.ts`) states only what that evidence supports. A successful HTTP response alone proves nothing.

The claim checker (`validateDirectorFactClaims` in `fact-claims.ts`) is a best-effort filter, not a proof: no finite rule
list can prove arbitrary prose true. The guarantee is narrower and exact: every operational statement the Studio
presents as recorded is bound to owner evidence, no model text is shown before the checks finish, and model prose is
labelled as model-written.

## Switches

| Setting | Where | Effect |
|---|---|---|
| `ZB_DIRECTOR_SEMANTIC=on` | `.env.local` | Turns on the semantic reading and cards. Off (the default), there are no cards and the typed grammar runs as it always has. |
| `ZB_DIRECTOR_SEMANTIC_PLANNING=off` | `.env.local` | Keeps the reading out of planning-phase turns while leaving it on elsewhere. |
| `ZB_DIRECTOR_TURN_TRACE=off` | `.env.local` | Records no turn traces (for measuring the recorder's overhead). |
| `ZB_DIRECTOR_TRACE_ORIGIN` / header `x-zb-trace-origin` | process or request | Labels turns as `evaluation` or `experiment` so they are kept apart from the artist's own. |
| `DIRECTOR_MODEL_ROUTING` | `lib/director/model-routing-mode.ts` | Whether turns may be routed to the planner model on the profiles that allow it. |

## Observability

Each interaction writes one `director-turn-trace-v1` record (`lib/director/turn-trace.ts`, recorded by
`turn-trace-server.ts`): ordered events on the subsystems above, each marked `observed` (recorded live at the owner
that did the work), `recorded` (read off what the turn stored) or `derived` (computed from recorded fields). A trace
never holds the artist's or the model's words, credentials, or anything a route uses to decide, and a failure to record
is swallowed. Traces are bounded (events per turn, string length, keys) and pruned by age and count.

The Director Brain (`/director`) draws the architecture as eight regions round the request
(`BRAIN_ARCH_GROUPS` in `lib/director/brain-architecture.ts`): semantic understanding, context and memory, knowledge and
evidence, capability routing, models and specialists, validation and authority, execution, and outcomes and response.
A turn's recorded path runs across them with replay by step; its developer tools hold the trace inspector, the
architecture map, capabilities and routing, runtime health and the Maturity view. The read-only API is
`GET /api/director/turns`, `GET /api/director/turns/[turnId]` and `GET /api/director/turns/events`.

## Extending the Director

To add an operation the Director can reach:

1. Add the command kind to the conversation command union (`conversation-types.ts`) and its entry to the operation
   catalogue (`operation-catalogue.ts`); the catalogue `satisfies` the union, and
   `tests/director-operation-catalogue.test.mjs` derives the kind list independently.
2. Reuse the owning family's parse and execute functions. Do not write a second execution path or a second checker.
3. Add a semantic adapter in `semantic-studio.ts` (`available`, `build`, `rebuild`, `card`) and list the kind in
   `DIRECTOR_STUDIO_KINDS`. It is a card unless it only reads, previews or drafts.
4. If an owner re-parsed the artist's words, have it accept `typed match OR directorSemanticBasisHolds(...)` and keep
   every other check.
5. Record its trace events at the owner boundary, and keep `typed-authority.ts` accurate if typed words reach it.
6. Test it end to end: the card is offered, nothing runs before the press, a stale press is refused, and the owner's
   record reads back. A new authority guard needs a test that fails without it.

## Evaluating it yourself

A public installation carries no evaluation history. To learn how the Director behaves on your machine and your
models: work on your own projects, label evaluation traffic (`ZB_DIRECTOR_TRACE_ORIGIN=evaluation`), write your
evaluation set before you run it and keep it unread by whoever changes the code, run it on isolated data, and inspect
the turns in the Director Brain. Grade what was delivered against the records, separate a first run from a rerun on a
set the code was changed against, and say which build, models and hardware profile produced each figure.
