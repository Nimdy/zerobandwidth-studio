<!-- The contributor instructions of a public installation. A public release publishes this file at the repository
     root as AGENTS.md (docs/public-release-tree-policy.json, publicReplacements), so its links are relative to the root. -->

# Working in this repository

Instructions for contributors and for the coding agents they work with. `CLAUDE.md` imports this file; other agents
read it directly. When this file and the code disagree, the code is right: fix the file in the same change.

ZeroBandwidth Studio is a local creative and AI research workshop. Its producer flow is
**project → board → still → motion → edit → export**, with an AI Director you talk to, a Lab for controlled
experiments and Forensics for inspecting media. Everything runs on your own machine: a Next.js application, a local
ComfyUI server for image and video models, and local language models for the Director. Help the artist finish that
flow, and help researchers see what the system actually did.

Start with [README.md](README.md) (install and run), [CONTEXT.md](CONTEXT.md) (the domain language the code, the UI
and the documents share) and the [documentation map](docs/README.md).

## A workshop: what a public installation holds

A public installation ships the application, its architecture and documentation, its observability tools, its
evaluation methodology and its development frameworks. It does **not** ship anyone's development data: no evaluation
Films, conversation histories, traces, internal reports, generated media or machine-specific credentials. You
generate your own evidence, on your own machine, with your own projects, models and experiments (see
[Generating your own evidence](#generating-your-own-evidence)).

A fresh installation has no historical evidence, and that is normal, not a fault. The Director Brain's Maturity view
says once that the development records are not on this installation and works without them. Keep it that way: never
make a feature depend on evidence a fresh installation cannot have, and never commit runtime data, media, databases,
traces, `.env` files or credentials.

## Architecture

| Part | Where | What it owns |
|---|---|---|
| Pages and routes | `app/` (App Router), `app/api/**/route.ts` | The UI and every HTTP route. Each route delegates to an owner in `lib/`. |
| Owners | `lib/` | One module owns each piece of state and each decision: `lib/projects/` (projects, Shots, Runs, the GPU worker), `lib/director/` (the Director), `lib/comfy/` (workflow packages and the ComfyUI client), `lib/receipts/` (Runs, receipts, artifacts), `lib/lab/` (the Lab), `lib/forensics/` (Forensics), `lib/system/` (hardware, health, services), `lib/trace/` (pipeline traces), `lib/studio/kernel/` (shared evidence and capability contracts). |
| Components | `components/` | React components; client code calls routes, never owners. |
| Workflow templates | `templates/*.json` | ComfyUI API graphs, each bound to a versioned Workflow Package. |
| Runtime data | `data/` (and the paths in `.env.example`) | The SQLite database `cockpit.db`, projects, media, receipts and traces. Outside Git and outside any release. |
| Local services | `ComfyUI/`, `brain/`, `voice-server/`, `forensics-server/`, `comfy-nodes/` | Setup scripts for the model server, the local language models, voice, the Forensics service and custom ComfyUI nodes. |

**The browser-origin rule.** Every route and page runs behind `proxy.ts`, which applies `lib/server/browser-origin.ts`.
A request must name a loopback host (or one listed in `ZB_ALLOWED_HOSTS`). A script sends no `Origin` or
`Sec-Fetch-Site` and passes; a browser's write must be same-origin with a body type the route accepts. A new route that
takes an upload, a raw stream or a non-JSON body goes in `UNPROXIED_BODY_ROUTES` and calls `refuseBrowserRequest` as its
first statement; `tests/browser-origin-proxy.test.mjs` fails until it does. This is a cross-site protection, not a
login: the Studio is a single-user local application.

**Workflow packages are hashed.** A Workflow Package binds a template's raw bytes, its parsed graph and its model
manifest by SHA-256 (`lib/comfy/workflow-catalog.ts`). Formatting is identity: re-indenting a template changes its hash.
Compute and check the hashes with `node scripts/hash-workflow-package.mjs` (`verify`, or `generate`, which prints and
never writes). A package whose bytes drift stops being routable instead of rendering something unrecorded. A new video
lane must be registered everywhere a Run is admitted and receipted; `tests/run-evidence.test.mjs` checks those
registries against the package list, because a missing string key is not a type error.

**The GPU worker.** Renders are jobs in the `cockpit_jobs` ledger, run one at a time by the worker
(`lib/projects/render-job-server.ts`, `lib/projects/gpu-worker-host.ts`). Before a model loads, the residency guardian
(`lib/projects/model-residency.ts`) checks memory against the hardware profile's floors, and the heavy-work lock
(`lib/comfy/ltx-lock.ts`) admits one heavy render at a time. `GET /api/queue` and `GET /api/system` show what is
running. Never submit to ComfyUI directly, never start a second claim loop, and when the guardian refuses, stop: do not
re-admit, switch engines, clear its hold or restart services to free memory.

**Hardware profiles.** `lib/system/hardware/profiles.ts` turns measured facts about the machine into runtime policy for
three first-party profiles: `rtx5090` (a 32 GB discrete card), `dgx-spark` (GB10 unified memory) and `generic-nvidia`,
which stays conservative until a machine is qualified. `lib/system/hardware/workflow-hosts.json` declares which
packages run on which profile; `tests/hardware-workflow-conformance.test.mjs` checks the declaration. The catalog, the
model requirements, the pickers, admission and the worker enforce compatibility. Never silently substitute a model or a
quality setting to make an unsupported workflow appear to work: refuse with the reason.

**The Director.** The Director is a conversation over the project's records. Its architecture and capability surface
are in [docs/DIRECTOR_ARCHITECTURE.md](docs/DIRECTOR_ARCHITECTURE.md) and
[docs/DIRECTOR_CAPABILITIES.md](docs/DIRECTOR_CAPABILITIES.md). In short: a local model reads the artist's words into
one proposed operation; the application resolves every target from the records and validates the arguments with the
owning family's own parser; a read or a preview runs directly, and anything that saves, creates, adopts, authorizes or
applies is offered as a card that runs only when the artist presses it. Every turn is recorded as a turn trace
(`lib/director/turn-trace.ts`) that the Director Brain shows.

## Repository conventions

- **Runtime data is written only through the HTTP routes.** Never write scripts against `data/` or `cockpit.db`, never
  submit work to ComfyUI around the worker, and never substitute an external image or video engine for a missing local
  one.
- **Tests use isolated data.** `tests/setup.mjs` gives every test process its own temporary project, ingredient and
  ComfyUI folders and fences the CPU suite off the GPU. Tests never touch real runtime data, and a test that needs a
  fixture writes it under its own temporary directory.
- **Registries keep their retired versions.** Recipes, packages, prompt composers and receipt readers keep every
  retired version beside the current one so old Runs and receipts still parse. Before quoting a versioned constant as
  current behaviour, resolve the active entry (the live recipe set, the package catalog); a text search usually lands
  on a retired one. Never delete a historical package id, snapshot or reader to simplify a menu.
- **Accepted inputs are never rewritten.** An accepted instruction, image or record is bound by hash. A change creates
  a new version and keeps the old one readable; never silently migrate an accepted input or an old record.
- **Domain language.** Use the words in [CONTEXT.md](CONTEXT.md) (Workflow Package, Declared Slot, Recipe, Run,
  Generation Receipt, Source Artifact, Board Panel, Shot, still direction). Add a term there when you introduce one.
- **The API reference is generated.** After changing a route, run `node scripts/generate-api-reference.mjs write`;
  `tests/api-reference-current.test.mjs` fails when [docs/API.md](docs/API.md) falls behind.
- **Keep secrets and machines out of the tree.** No home-folder paths, host names, LAN addresses, logins, tokens or
  personal contact details in source, tests or documents. Configuration goes in `.env.local` (see `.env.example`).

## Development workflow

Use Node and npm at the versions `package.json` pins (`engines`). `npm run doctor` checks a machine; `npm run dev`
starts the application with ComfyUI.

Before claiming a change works, run the gates that apply and report their counts:

```sh
npm test                      # the supported product, on any machine: zero failures and zero skips
npm run test:spark            # on a DGX Spark: the tests that need the pinned geometry interpreter
npm run test:research         # the frozen research lane, compared with tests/research/EXPECTED_FAILURES.json
npx tsc --noEmit              # the whole tree, not one file
node scripts/scan-ui-controls.mjs
node scripts/scan-module-reachability.mjs
node scripts/scan-comfy-submitters.mjs
node scripts/scan-test-skips.mjs
node scripts/scan-ui-api-calls.mjs
node scripts/scan-tailwind-tokens.mjs
node scripts/hash-workflow-package.mjs verify
git diff --check
```

- `npm run test:spark` is the Spark qualification lane (`tests/spark/`, declared by `tests/spark/manifest.json`): the
  Forensics science tests that need pycolmap 3.13.0 from `forensics-server/geometry-tool-lock.json`, which is pinned
  for linux-aarch64. Public CI (x86_64) runs `npm test` only; a release is qualified on a DGX Spark with both. The lane
  refuses to start without the pinned interpreter (`FORENSICS_TEST_PYTHON`, else the installed geometry environment)
  and never skips. A new test that needs that interpreter goes in `tests/spark/` and its manifest;
  `tests/spark-lane-manifest.test.mjs` fails when one sits in neither suite.
- `npm run test:research` runs the experimental research lane described in
  [tests/research/README.md](tests/research/README.md). It exits non-zero on any drift from the recorded expected
  failures. A recorded failure is still a failure: report it by name, and never add, remove or re-pin an entry to make
  a run green.
- After touching a producer control, a resource kind or a prompt compose function, run `npm run trace:controls`. It
  varies each control across its own values, calls the real compose functions and diffs the text that would be bound,
  so it shows whether a control a producer can see reaches a render at all.
- After touching a workflow package, a template, a Declared Slot or a selection registry, run `npm run trace:slots`. It
  compiles every package twice per slot and diffs the submitted graphs, reporting dead or mis-routed slots and which
  entry points can select each package. It needs no GPU. It is a diagnostic: read its UNCLASSIFIED list rather than
  treating it as pass or fail.
- Heavy suites and GPU work belong on a machine that can run them; a laptop can still run single test files.
- **A new safety or authority guard needs a regression test that reaches it and fails without it.** Prove it with a
  deliberate mutation: remove the guard, watch the test fail, restore it.
- **Test behaviour, not prose.** A test that asserts a sentence in a document locks in whatever was true the day it was
  typed, and can protect the very bug it describes. Assert against the value: read the flag, diff the artifact,
  perturb the input.
- Distinguish a type error in your source from a race with Next's generated types.

## Research methodology

The Studio is a research instrument as much as a tool. These rules are what make a finding worth keeping.

- **Open the images.** A render is a picture, not a row in a database. Look at the frames, at full size and at the
  edges, before believing any score about them; partial figures hide at the frame edge, where a downscaled contact
  sheet has the least resolution. Check the hands. A similarity number that has never been checked against the thing
  it measures is a hypothesis.
- **There are three failure classes, and only two are testable.** *Wiring*: does the control reach the graph
  (`trace:controls`, `trace:slots`). *Claims*: does the documentation match the code (assert the value, not the prose).
  *Craft*: does the result look right, which no test can decide. Most bad calls are craft errors wearing a wiring
  costume.
- **Perturb one variable.** Change one word, one setting or one input at a time, with everything else pinned. Two
  changes at once tell you nothing about either.
- **Reproduce before you vary.** Reproduce a cell exactly, at the same size, seed and inputs, before changing it; a
  defect can vanish at a different resolution.
- **Run two seeds before trusting a finding,** and before a finding becomes a UI control. An effect measured on one
  seed can be that seed.
- **Read the seed from the receipt.** The seed you set is not always the seed that rendered: a quality gate can retake
  with a fresh seed. Pair your cells from the receipts (`GET /api/receipts/<runId>`), never from intent, and check that
  output files actually changed before comparing two arms.
- **Measure before you claim, not after.** Use the instruments (`lib/qa/`) before shipping a theory. Know what each
  instrument cannot see. There are no face or likeness instruments: open the images to judge
  likeness, and let the picture reader count people.
- **Diagnose from the Run, not the story.** Read the Run's bound instruction, its actual input bytes and its recorded
  telemetry. Identify the writer and the field before declaring evidence absent, and diff an executing template
  against its vendor blueprint before blaming a model.
- **A recorded limitation is one configuration on one date.** Before declining to try something because a note says
  it fails, name the cause the note gives and check that the cause still exists. One cheap run beats citing a note.
  When a note turns out stale, correct it where it lives.
- **The words you bind are rendered.** Image and video models add rather than transform: a negation can inject the
  word it negates, a named tool or substrate can appear as an object, and a description that disagrees with a
  reference image wins over the image. Write what you want to see, positively, and say only what the references cannot
  carry.
- **Silence is not success.** A monitor that only reports completions cannot tell "working" from "wedged". Every exit
  path of an unattended runner writes its completion line, and a dry run executes every line with the network stubbed
  and leaves no artefacts where the real run looks for them.

## Model configuration

- Models are installed and verified through the setup scripts and documents ([COMFYUI_SETUP.md](COMFYUI_SETUP.md),
  [docs/CLEAN_INSTALL_AND_RECOVERY.md](docs/CLEAN_INSTALL_AND_RECOVERY.md)). Each package's model manifest names the
  exact files it needs; the catalog refuses a package whose files are missing or differ.
- The hardware profile decides memory floors, launch flags and which packages are offered. It is detected from the
  GPU, or pinned with `COCKPIT_HARDWARE_PROFILE` in `.env.local`; anything not recognised, or a failed probe, is
  `generic-nvidia`. Profiles are policy, not qualification: a profile marks generation qualified only where measured
  receipts exist. Flags differ between profiles on purpose; never copy one profile's pin or flags to another machine.
- Changing a profile's floors, flags or package set is a hardware-policy change: it needs measurements on that
  hardware and the conformance tests updated with them, never a guess.
- Never download, replace or substitute a model without the owner of the installation asking for it. A missing model is
  reported, not worked around.
- The Director's language models are configured in `.env.local` (see `.env.example` and `brain/`). Its model routing
  (`lib/director/model-routing.ts`) records which model answered each turn, and the turn trace shows it.

## Execution authority

The artist owns subject, composition, treatment and motion. The system proposes; the artist decides.

- **Every write the Director proposes is a card the artist presses.** A read, a preview or an unadopted draft may run
  directly; anything that saves, creates, records a decision, adopts, authorizes or applies is offered as a card,
  rebuilt from the records and re-checked by hash at the press. A few typed confirmations bound to a review on screen,
  and the artist's own recorded verdicts, still run from typed words; `lib/director/typed-authority.ts` lists every one
  of them so the exceptions stay visible.
- **GPU work needs explicit consent.** A render is admitted only through its owner's authorization, card or control,
  with its stated budget. Story text accepted by the artist is not a render authorization.
- **Nothing unattended composes, chooses or accepts on the artist's behalf.** No background job, batch, script or
  experiment may write, approve or accept a still direction, a Board, a take or a verdict for the artist.
- **Never put hidden text into the artist's instruction.** The bound instruction is the artist's words. Do not prepend,
  append or "explain the references" into it, and never add a universal anatomy, setting, medium or cinematic formula
  in hidden prompt text. The artist previews and accepts the exact instruction and the ordered images; queue time adds
  nothing.
- **Human-only decisions stay human.** Clip and image verdicts, release approval and marking a Film complete are never
  offered by the Director.
- **Respect a refusal.** A guardian refusal, a stale card, a hash mismatch or a hardware refusal stops the work. Report
  it; never bypass the guard.

## Observability

- **Director Brain** (`/director`, Tools → Director): the Director's architecture as eight regions round the request,
  and each recorded turn on it, step by step, with replay. **Developer tools** inside it hold the trace inspector
  (every event with its owner, rule, data and cited records; comparison of two turns), the architecture map,
  capabilities and routing (including the typed-authority exceptions), runtime health (serving build, switches, models,
  queue) and the Maturity view. How a trace is recorded and read is in
  [docs/DIRECTOR_ARCHITECTURE.md](docs/DIRECTOR_ARCHITECTURE.md#observability).
- **Turn traces** (`director-turn-trace-v1`, `lib/director/turn-trace.ts`): one per Director interaction, stored
  locally with bounded size and retention, read-only through `GET /api/director/turns`,
  `GET /api/director/turns/[turnId]` and the live stream `GET /api/director/turns/events`. A trace holds no words and
  writes nothing a route reads.
- **Runs and receipts**: every render is a Run with a Generation Receipt (`lib/receipts/`, `GET /api/receipts/[runId]`)
  naming the package, the exact inputs by hash, the seed that actually rendered and the outputs.
- **Pipeline Glass Box** (`/logs`) and the **Operations Glass Box** (the header ◈): the render pipeline's trace
  events and jobs, and the Studio's own wiring and coverage checks.
- **Runtime health**: `GET /api/health`, `GET /api/system`, `GET /api/queue`.

## Generating your own evidence

- **Projects**: make a project and work through the flow. Every Run writes a receipt; every Director turn writes a
  trace.
- **The Lab** (`/rnd`): controlled experiments on the installed lanes, one variable at a time, with its own Runs and
  receipts. Use it to test a wording, a setting or a model before relying on it in a project.
- **Label evaluation traffic.** Set `ZB_DIRECTOR_TRACE_ORIGIN=evaluation` (or `experiment`) on an evaluation instance,
  or send the header `x-zb-trace-origin`, so the Director Brain keeps those turns apart from the artist's own.
- **Keep evaluations isolated and tidy.** Run them on isolated data, delete per-cell evaluation projects when a run is
  finished, and keep the results on your machine. Your traces, receipts and media are yours; nothing in the release
  process collects them.
- **Write down the configuration.** A finding is one configuration on one date: record the build, the package and its
  hashes, the seeds read from receipts and the hardware profile next to it, and say what you looked at.

## Contributing changes

- **External code contributions are not accepted yet.** They open when the Contributor License Agreement
  ([CLA.md](CLA.md), a draft that is not in force) is final; until then a pull request containing code is not merged.
  Issues, discussions and bug reports are welcome now.
- Work from an issue or an agreed task, on a branch. Keep changes scoped; unrelated clean-ups go in their own change.
- Report what you validated exactly: the commands, their counts, and what remains unverified (especially anything only
  a person looking at a render can judge).
- Do not merge, publish, deploy or message others without the authority to do so.
- Preserve other people's uncommitted work, accepted media and old Runs.
