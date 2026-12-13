/**
 * Recovery authority is intentionally compile-time and fail-closed. These
 * legacy managed routes add prompt/graph policy that has not yet earned a place
 * in the clean workflow contract. Source uploads and read-only inventory remain
 * available while generation is rebuilt on sovereign workflows + receipts.
 */
export const MANAGED_CHARACTER_RENDERING_ENABLED = false;

/*
 * CHARACTER_TEXT_BOOTSTRAP_ENABLED and its paused message were RETIRED on
 * 2026-08-18, together with the route they gated.
 *
 * The flag existed to let a text-only z-image render through so the studio could
 * escape a deadlock: generating a view demanded a confirmed Source Artifact, and
 * the only way to obtain one was to generate a view. Its own note said the real
 * landing was "promoting this lane to a sovereign Workflow Package with declared
 * slots and a Generation Receipt". That landed: `character-reference@1` admits
 * through the pinned z-image package, writes a receipt, claims per view by
 * compare-and-swap, and binds the first headshot as the identity source on
 * adoption — which is what keeps the deadlock closed without a flag.
 *
 * `app/api/characters/[id]/render/route.ts` is deleted. Nothing narrows WHICH
 * character request may run any more, because the one that runs is receipted.
 */


export const MANAGED_CHARACTER_RENDERING_PAUSED_MESSAGE =
  "Legacy managed character generation is retired from the public-alpha surface. Uploads and existing references remain available. Any returning operation must be promoted as an explicit sovereign Recipe with declared inputs and a complete Generation Receipt; this compatibility route does not render.";

/**
 * These remaining direct tools and project-keyframe paths still compile graphs
 * through legacy pipeline builders. They may not cross durable admission, the
 * shared GPU guardian, model residency, or ComfyUI submission until each path
 * is represented by a sovereign Workflow Package and Generation Receipt.
 */
export const UNPACKAGED_GENERATION_ENABLED = false;

export const UNPACKAGED_GENERATION_PAUSED_MESSAGE =
  "This generation path is paused during baseline recovery because it still uses an unpackaged managed graph. Existing results remain readable; new generation returns after this path uses a sovereign Workflow Package and emits a complete Generation Receipt.";

/**
 * Public alpha intentionally has no batch production authority.
 *
 * This comment named two reasons and ONE OF THEM IS NO LONGER TRUE, so read it
 * before quoting it as the state of the world:
 *
 *  1. "recovery-fenced keyframes" -- FIXED 2026-08-26. The batch admitted
 *     keyframes through `enqueueRenderStageJob`, which refuses
 *     `stage === "keyframe"` while `UNPACKAGED_GENERATION_ENABLED` is false, so
 *     flipping this flag alone would have produced a batch that 409'd on every
 *     shot. `admitBatchKeyframe` now takes the same sovereign Workflow Package
 *     lane the Shot panel uses, choosing between the conditioned and plain
 *     Recipes with the same two policies the panel consults.
 *
 *  2. "unpromoted motion lanes" -- STILL TRUE, and the reason this stays false.
 *     A clip child is a render-stage job carrying a template-parity receipt and
 *     an LTX reference preparation receipt, not a Workflow Package emitting a
 *     Generation Receipt. Promoting it is a hashed-surface change (declared
 *     slots, source snapshot, package digest), not a flag flip.
 *
 * Worth stating plainly for whoever weighs that work: reason 2 is equally true
 * of the MANUAL Animate button, which is unfenced and is how every clip on this
 * rig has been rendered. So this flag currently holds the batch to a standard
 * the per-shot path does not meet. That is a defensible place to draw the line
 * -- a batch runs unattended over many shots and a parent Run promising
 * sovereign children should mean it -- but it is a product decision, not a
 * technical blocker, and it belongs to the owner.
 *
 * Existing batch history and stop controls stay readable while new admission
 * remains closed.
 */
/*
 * ENABLED 2026-09-17, on the owner's explicit decision, after auditing the
 * condition this flag itself stated: "every keyframe and clip child is a
 * sovereign Workflow Package with a complete Generation Receipt." Both are.
 *
 *   KEYFRAME  `admitBatchKeyframe` admits the CONDITIONED Qwen Workflow Package
 *             when the Shot carries hash-bound cast, and the plain z-image
 *             package otherwise. Both are sovereign packages that write
 *             receipts. The note below recorded that this branch was "the whole
 *             reason batch production was structurally impossible rather than
 *             merely switched off" -- that branch now exists.
 *   CLIP      `enqueueRenderStageJob` converges through `decideRecoveryRenderLane`
 *             onto the guarded reference lane, which that comment calls UNFENCED
 *             and which has rendered every clip on this rig, receipts included.
 *
 * The author of the pause argued its other half themselves: it "holds the batch
 * to a standard the per-shot path does not meet", and called it "a product
 * decision, not a technical blocker" belonging to the owner. The owner made it.
 *
 * `tests/render-batch-public-alpha-gate.test.mjs` pins the facts this rests on,
 * so re-pausing stays a deliberate act and the reasoning cannot rot in silence.
 */
/*
 * PAUSED AGAIN 2026-11-23, for reasons the 2026-09-17 audit did not weigh
 * (security review, decision C: no unadvertised route may make a creative
 * decision the normal workflow requires a person to approve). The receipt
 * condition above is still met; these are why the batch is off:
 *
 *   1. It drew stills for shots with NO accepted still direction. A shot with
 *      one goes to the artist lane, but one without falls back to the plain or
 *      conditioned Recipe and is drawn from its words (`admitBatchKeyframe`),
 *      which skips exactly the review the still contract requires.
 *   2. Its QA gates retake a still or a clip with a FRESH RANDOM SEED and keep
 *      the retake, silently (§8bl): the seed a shot carries is not what renders.
 *   3. Its clip gate is not a film check: on take 7 it caught 2 of 10 real
 *      defects and fired on 5 of 28 fine clips (§8dj).
 *   4. Nothing calls it. No UI, script, Director command or Spark tooling
 *      starts or resumes a batch; the producer's durable verbs are Generate all
 *      stills (which draws only from accepted still directions,
 *      `stillQueueReady`) and Animate all (`shots/render-all`).
 *
 * The route's POST and PATCH refuse before reading the body, the project or
 * the ledger; `startRenderBatch` and `resumeRenderBatch` keep their own check
 * first. GET, DELETE (stop) and `POST /api/queue {action: "sweep"}` stay, so a
 * batch left from before can still be read, stopped and settled.
 * `tests/review-bypass-routes-retired.test.mjs` holds the refusal and the
 * stop. Turning this back on is the owner's call, and must answer 1 and 2.
 */
export const PUBLIC_ALPHA_RENDER_BATCH_ENABLED = false;

export const PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE =
  "Render batches are paused (2026-11-23): a batch drew stills for shots with no accepted still direction and retook stills and clips with fresh random seeds, so it could render what nobody reviewed. Draw stills with Generate all stills, which draws only from accepted still directions, then Animate all; or render one shot from its panel. A batch started before the pause can still be read and stopped.";

/**
 * WAN TI2V and WAN S2V remain preserved legacy implementations, not public
 * alpha production authority. New clip admission is LTX-only until each WAN
 * graph is promoted into an exact Workflow Package with a complete receipt.
 */
export const PUBLIC_ALPHA_LEGACY_MOTION_ENABLED = false;

/*
 * REWRITTEN BY HAND 2026-08-30. The old text was wrong in three ways at once and
 * it is the string a producer with a stored WAN shot actually reads, both in the
 * panel and as the body of the 409 that refuses the render.
 *
 * It said the lanes were "paused for public alpha because they still queue
 * managed graphs without complete Generation Receipts". They are DELETED, not
 * paused (AGENTS.md section 10): both templates, both lanes, the segment-chain
 * worker and every WAN weight went in ab87ed5. Receipts had nothing to do with
 * it. And it told the producer to "use manual per-shot sovereign LTX animation",
 * naming a control -- the Animate-with select -- that was deleted on 2026-08-21
 * for offering one reachable option, so the instruction could not be followed.
 *
 * The name keeps the word PAUSED because it is the admission constant threaded
 * through six UI sites, three server call sites and five test files; renaming it
 * is a bigger change than this one and would bury the copy fix inside it.
 */
export const PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE =
  "This shot is pinned to WAN motion or WAN S2V lip-sync, and both lanes were deleted along with their templates and weights. There is nothing left to render them with, so the shot is refused rather than quietly rendered as something else. Saving this shot moves it to the LTX lane, which is the one clip engine the Cockpit has. Its prompts, takes and history stay readable either way.";

/**
 * Character Studio exposes safe record/inventory commands while every legacy
 * render command remains fail-closed. Keep these capabilities explicit so the
 * client cannot mistake an available upload or metadata editor for an available
 * generation lane.
 */
export const CHARACTER_STUDIO_CAPABILITIES = {
  inventory: {
    createRecord: true,
    uploadManagedReference: true,
    selectSourceArtifact: true,
    restoreManagedReference: true,
    editMetadata: true,
    linkProjectSnapshot: true,
  },
  planning: {
    poses: true,
    looks: true,
  },
  generation: {
    managedReferences: MANAGED_CHARACTER_RENDERING_ENABLED,
    regionEdits: MANAGED_CHARACTER_RENDERING_ENABLED,
    lookPreviews: MANAGED_CHARACTER_RENDERING_ENABLED,
    characterShots: MANAGED_CHARACTER_RENDERING_ENABLED,
    poseGuidance: MANAGED_CHARACTER_RENDERING_ENABLED,
    projectReferences: UNPACKAGED_GENERATION_ENABLED,
  },
} as const;

/**
 * One direct-heavy lease owns one exact Comfy prompt. Legacy fan-out routes
 * queue several independent prompts without a durable parent cursor, so a
 * crash or lost response can orphan part of the batch. Reads/cancellation stay
 * available; new fan-out waits for durable batch ownership.
 */
export const MULTI_PROMPT_RENDERING_ENABLED = false;

export const MULTI_PROMPT_RENDERING_PAUSED_MESSAGE =
  "Multi-prompt generation is paused during baseline recovery. Existing results remain readable and cancellable; new batches return after every child prompt has durable batch ownership and a complete receipt.";

/*
 * ADAPTIVE_CONTINUITY_REGROUND_ENABLED and its paused message were removed on
 * 2026-08-21 together with the code they fenced.
 *
 * The flag was false from the day it shipped, so the only reachable outcome was
 * a warn-level activity line telling the producer a re-ground had been "held by
 * recovery safety" - about a branch that could not run, triggered by a blur
 * threshold calibrated on a WAN eight-hop chain.
 *
 * It also hid a real hazard. `regroundFrame` called `queuePrompt` and
 * `prepareEngine("z-image")`, so `lib/continuity/handoff-server.ts` appeared in
 * `scripts/scan-comfy-submitters.mjs` and was classified SUB_ORCHESTRATOR on the
 * stated grounds that "the render-stage lease is already held by its caller".
 * That was false: the caller is the HTTP admission handler, 158 lines before
 * `createRenderStageJob`. Flipping this flag would have entered the GPU from a
 * request handler with no job row and no lease.
 */

/**
 * Canvas Ingredients currently builds graphs through legacy pipeline builders
 * that silently rewrite workflow structure. Keep existing artifacts readable,
 * but fail closed for generation and destructive gallery mutation until the
 * lane uses a sovereign workflow runner and emits a complete receipt.
 */
export const INGREDIENTS_RENDERING_ENABLED = false;

export const INGREDIENTS_RENDERING_PAUSED_MESSAGE =
  "Legacy Ingredients generation is paused during baseline recovery. Existing renders remain available, but new composes and re-renders return after this path is wired through a sovereign workflow and complete receipt.";

export const INGREDIENTS_PENDING_HELD_MESSAGE =
  "Cockpit reconciliation is paused for this legacy Ingredients run. The stored record is unchanged; inspect ComfyUI history for the underlying job. No read request will launch another stage, settle the record, release a lock, or alter model residency.";

/*
 * CANONICAL_WORKFLOW_MUTATION_ENABLED and its paused message went on 2026-08-23
 * with the four legacy /api/templates routes they fenced - their only consumers.
 *
 * Those routes could edit, delete and restore canonical workflow artifacts. The
 * flag held them shut while edits moved to content-addressed fork revisions.
 * With the routes gone the guarantee is stronger than a flag: `lib/comfy/
 * templates.ts` exports no saveTemplate, importTemplate, deleteTemplate or
 * restoreVersion at all, which `tests/workflow-catalog-authority.test.mjs` still
 * asserts. `getTemplate` stays - the render lanes read through it.
 */

/*
 * TRAINING_MUTATION_ENABLED and TRAINING_MUTATION_PAUSED_MESSAGE were removed
 * on 2026-08-21, with nothing left for them to fence.
 *
 * The flag outlived its subsystem. The LoRA identity-training stack (lib/training,
 * six API routes, the playground page, the pipeline's LoRA splice and the six
 * SQLite tables) was deleted on 2026-08-18, and the flag's stated job was to keep
 * eval-runner - which the submitter guard recorded as calling neither prepareEngine
 * nor a lease - off the 5090. That module no longer exists, so the flag guarded a
 * door with no room behind it and read as a paused feature that might return.
 *
 * It would not. Training existed to fix MOTION identity: a z-image LoRA locked the
 * keyframe and WAN then animated without it, so the face drifted mid-take. On
 * LTX 2.5 identity is the start frame or the reference sheet, and there is no
 * chain to drift across.
 */
