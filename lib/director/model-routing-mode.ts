/**
 * THE DIRECTOR'S MODEL ROUTING, OFF OR ON, AND FOR WHICH LANES: THE STAGING BOUNDARY (wave 2 U6; owner, 2026-11-24:
 * "Production routing changes only after integrated validation").
 *
 *   off  The default. Every Director turn is answered exactly as it was before the routing existed: by the 4B, with the
 *        selection rule `chat-brain-only`, and nothing is read about the planner.
 *   on   On the DGX Spark only (`directorPlannerRoutingAllowed`), and only in the lanes listed below, a turn finds the
 *        35B planner already up and idle and is answered by it; otherwise, or when it gives way or stops mid-answer,
 *        by the 4B (`model-routing.ts`). A lane not listed runs exactly as with the routing off.
 *
 * THE LANES (review, 2026-11-24). The general answer and the first conversation are what the evaluation graded on the
 * 35B (phases A and B). The story writer's 35B answers are not graded yet, so the story stays on the 4B until they are.
 *
 * THE EDITOR'S PROPOSAL (unit C2E, 2026-11-25; the one measured change for its 4B timeouts). On the 4B (CPU) the proposal
 * reads the WHOLE timeline, about 13,400 tokens on a 40-Shot Film, and timed out at its 180 s bound on 6 of 18 development
 * calls (milestone 1, sets A and C). Measured on the same development cells (private development evidence, 2026-11-25):
 * the 35B, sent exactly what this routing sends it (planner role, thinking off, the proposal's own schema, 1,400-token
 * limit, temperature 0.1 and 180 s bound), read that whole timeline at 1,400 to 2,000 tokens a second and answered all 28
 * cells, 1 to 19 s each, none cut (longest 779 tokens); the 4B with the timeline cut to an Editor selection (option b,
 * prototype only) still took 18 to 79 s on four cells and could serve only requests with a selection. So the Editor's
 * lane is listed: the 35B proposes when it is already loaded and idle, from the same complete timeline, through the same
 * compile, whole-sequence validation and artist review; otherwise, or when it gives way or stops, the 4B proposes once,
 * inside what remains of the same 180 s, exactly as before. Its acceptance is protocol 2 section 4 (C2E).
 *
 * Activation is a separate, reviewed commit that sets the mode to "on" and lists its lanes, made after a live
 * blind-graded run and deployed through the slot process; the rollback is the slot rollback. No env var, settings file
 * or route changes either; tests pass theirs through `setDirectorModelRoutingForTests`, as the planner guard's tests
 * pass its mode (the guard's shadow/active constant in lib/projects/planner-residency.ts, the precedent this follows).
 *
 * Kept apart from `model-routing.ts`, with no imports, so the service registry can say which brain answers the
 * Director (`lib/system/services.ts`) without importing the residency owner that imports it.
 */
export type DirectorModelRoutingMode = "off" | "on";
export const DIRECTOR_MODEL_ROUTING: DirectorModelRoutingMode = "on";

/** The Director's model-path lanes the routing can serve. */
export type DirectorModelRoutingLane = "general" | "first-conversation" | "story" | "editor";
export const DIRECTOR_MODEL_ROUTING_LANE_NAMES: readonly DirectorModelRoutingLane[] = Object.freeze(["general", "first-conversation", "story", "editor"]);
/**
 * The lanes the routing serves: the general answer and the first conversation (graded on the 35B, deploy 203), and the
 * Editor's edit proposal (C2E candidate, 2026-11-25, above); the story writer stays on the 4B until its lane is graded.
 */
export const DIRECTOR_MODEL_ROUTING_LANES: readonly DirectorModelRoutingLane[] = Object.freeze(["general", "first-conversation", "editor"]);

/** The provenance's selection rule while the routing is on: the answer's `model.selection.rule`. */
export const DIRECTOR_MODEL_ROUTING_RULE = "director-model-routing";
