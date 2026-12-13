/**
 * LTX 2.5 take timing — the take ceiling, the default, and the frame derivation.
 *
 * ## Why this file is new and its predecessor is gone
 *
 * This was the bottom third of `lib/comfy/s2v-timing.ts`, a module whose name
 * described WAN 2.2 Sound-to-Video while its live content was the LTX 2.5 take
 * ceiling that ten modules import. A file called `s2v-timing` holding
 * `LTX25_MAX_SECONDS` is exactly the shape of drift this project keeps paying
 * for, so the LTX half moved here and the WAN half was deleted rather than
 * renamed around.
 *
 * ## What was deleted with it (2026-08-19)
 *
 * The WAN S2V chunk planner (`S2V_SEGMENTS`, `S2V_SEG_OVERHEAD`,
 * `S2V_PERSEG_QUANTUM`, `S2V_MIN_PERSEG`, `S2V_MAX_PERSEG`, `S2V_MAX_LATENT`,
 * `s2vTotalFrames`, `s2vSegmentFrames`, `s2vClipSeconds`, `s2vFrames`,
 * `s2vSingleGraphPlan`, `s2vMaxSeconds`, `s2vAchievableClips`, `S2vGraphPlan`),
 * the WAN TI2V motion chain (`TI2V_SEG_FRAMES`, `TI2V_MIN_TAIL_FRAMES`,
 * `MOTION_MAX_CHAIN_SEGMENTS`, `MotionChainSegment`, `planMotionChainSegments`)
 * and the generic chain planner (`S2V_MAX_CHAIN_SEGMENTS`, `ChainSegment`,
 * `planChainSegments`).
 *
 * EVERY caller of that machinery was a TEST. `planChainSegments`,
 * `planMotionChainSegments`, `s2vMaxSeconds`, `s2vAchievableClips`,
 * `s2vSingleGraphPlan` and the perseg constants had zero production references —
 * they were kept alive only by `tests/chain-plan.test.mjs` and
 * `tests/s2v-timing.test.mjs`, which is how a subsystem can look maintained
 * while reaching nothing. Both test files went with it.
 *
 * It also earned its deletion under the design rule. Chunk planning, segment
 * chains and boundary handoffs are the shape of a FIXED take budget — WAN's
 * quantised ~0.75s steps, the 2.3 engine's fixed frame count. LTX 2.5 declares duration as a real
 * slot and reaches its horizon in one take, so there is no chain to plan. The
 * one durable finding from that work — do not retry global colour math, per-frame
 * matching couples background tone to subject motion — lives in
 * `lib/comfy/pipeline-controls.ts:45-52`, not here.
 *
 * WAN itself is DELETED, not paused — corrected 2026-08-23. Both templates, both
 * lanes, the segment-chain worker and every writer of `method: "lipsync"` went on
 * 2026-08-18, and no WAN weight is in the model set.
 *
 * `resolveMotionEngine` DOES still return an explicit "wan" pin as stored, and
 * that is easy to misread as the lane surviving. It is the opposite: the pin is
 * carried through so the Shot reaches the REFUSAL that fails it closed, instead
 * of collapsing to "ltx" and silently rendering as something the producer never
 * chose. Collapsing it was tried on 2026-08-19 and reverted for exactly that
 * reason.
 *
 * What is also gone is the machinery for splitting a take, which nothing pinned
 * or unpinned needs any more.
 */

import type { MotionEngine } from "@/lib/projects/types";

/* ─── LTX timing ─────────────────────────────────────────────────────────── */

/** LTX renders at a fixed 24fps; frame counts must be 8n+1. */
export const LTX_FPS = 24;

/*
 * The 2.3 half of this module is gone: `ltxFrames`, `LTX_MAX_FRAMES`,
 * `LTX_MIN_FRAMES`, `LTX_DEFAULT_MAX_SECONDS` (the dead engine's fixed-take ceiling),
 * `LTX_MAX_CHAIN_SEGMENTS` and `LtxChainSegment`. They snapped a duration to
 * the 2.3 engine's fixed-length take and planned the chain that anything longer had to
 * be cut into. 2.5 declares duration as a real slot and derives its own 8n+1
 * count in-graph, so the app never sends a frame count at all.
 *
 * `LTX_FPS` above stays — it is the rate the 2.5 graph runs at, not a 2.3 fact.
 * Deleting this file wholesale would have taken LTX 2.5 down with it, which is
 * why the constants were moved out one at a time rather than by filename.
 */

/**
 * Default take for an unset 2.5 shot.
 *
 * The official blueprints ship 5s (9 of the 11 LTX 2.5 blueprints on disk that
 * own a duration control; only Ingredients differs, at 10s). 6 is chosen over
 * that deliberately: `1 + floor(24*6/8)*8` = 145 frames = 6.04s, which is
 * exactly the take this rig has actually rendered and measured. A default that
 * reproduces our own datapoint beats one copied from a demo graph, and the
 * owner named 6s independently.
 */
export const LTX25_DEFAULT_SECONDS = 6;

/**
 * The longest 2.5 take with a real VRAM measurement on the reference rig.
 *
 * RE-BASED 2026-08-23 on FIVE measured takes at 960x544 on a 32 GiB card, all
 * first attempt, no retries, no OOM (docs/VALIDATION_RUN_2026-08-23.md):
 *
 *    6.04s / 145f -> 24,941 MiB
 *    6.04s / 145f -> 25,431 MiB
 *    6.04s / 145f -> 25,614 MiB
 *   10.04s / 241f -> 24,873 MiB
 *   16.04s / 385f -> 26,014 MiB
 *
 * VRAM DOES NOT SCALE WITH DURATION, and this is not a soft reading of the data:
 * the 16.04s take peaked LOWER than two of the 6.04s takes. Three renders at an
 * IDENTICAL 6.04s span 673 MiB between them, which is 59% of the 1,141 MiB total
 * spread across the whole 2.7x frame range. Run-to-run variance at fixed duration
 * is the same order as the entire duration effect, so there is no separable slope
 * to fit. The peak is dominated by the weights and the text encoder, which are a
 * fixed cost.
 *
 * WHAT THIS REPLACES, and why it mattered. This block previously reasoned from
 * two points at the old 960x512 geometry -- 6.04s -> 25.57 GiB and 10.04s ->
 * 28.76 GiB -- to "0.80 GiB per additional second" and a projected wall "near
 * 14s". Straight-lined, that slope puts a 16s take near 33 GiB on a 32 GiB card.
 * The rig then rendered 16.04s at 25.4 GiB on the first attempt. The projection
 * was not merely imprecise, it was pointing the wrong way, and it was driving a
 * warning that told the producer this rig would run out of VRAM on the single
 * capability LTX 2.5 exists to give them: one long take.
 *
 * The lesson is in the shape of the error rather than the numbers. Two points
 * one geometry apart supported a confident slope, and a third point refuted it.
 * Do not re-derive a per-second cost from a pair of renders; query
 * `telemetry_render_attempts` and `json_extract(context_json, '$.gpu.vramPeakMb')`,
 * which records 61-127 samples per render and needs no new GPU time.
 */
export const LTX25_MEASURED_SAFE_SECONDS = 16.04;

/**
 * Where a take passes the edge of evidence. NOT a VRAM projection any more.
 *
 * 17 is the first whole second with nothing measured behind it: 16.04s is a real
 * clean render, and above it this rig has produced nothing. That is the entire
 * claim, and the warning text is now written to say only that.
 *
 * It deliberately no longer predicts a VRAM wall. The measurements above refute
 * the slope that prediction rested on, and a warning that names a cause the
 * evidence contradicts is worse than no warning: it teaches the producer to
 * discount the app, and it discourages exactly the long single take that
 * distinguishes 2.5 from everything this workshop used to be built around.
 *
 * The band between here and LTX25_MAX_SECONDS stays open and is enforced by
 * REJECTION in validate.ts, never by silent truncation. A producer may render at
 * 19s; they are simply told first that nobody has.
 */
export const LTX25_UNMEASURED_WARN_SECONDS = 17;

/**
 * Where LTX 2.5 stops being able to tell frames apart. A MODEL fact, not a VRAM
 * guess.
 *
 * The checkpoint declares `positional_embedding_max_pos: [20, 2048, 2048]`, and
 * that leading 20 is in SECONDS: the temporal RoPE coordinate is converted from
 * frame index to seconds (`fractional_coords[:, 0] *= 1.0 / frame_rate`,
 * comfy/ldm/lightricks/model.py:928) and then divided by max_pos[0]
 * (model.py:619). The division has no clamp and no assertion. Past 20s the
 * fractional position exceeds 1.0 and, because it feeds cos/sin, the embedding
 * ALIASES back onto phase already used by earlier frames — it does not
 * extrapolate monotonically, it silently reuses temporal positions.
 *
 * So 20s is the honest edge of the lane rather than a safety flinch, and it is
 * corroborated: Lightricks' own hosted API offers durations up to exactly 20s
 * on its Fast tier (comfy_api_nodes/nodes_ltxv.py). Raising this would need a
 * measured coherence result past the aliasing point, which cannot exist.
 *
 * Everything between MEASURED_SAFE and here is open — the producer sets what
 * they want. This is enforced by REJECTION in validate.ts, never by a silent
 * truncation.
 */
export const LTX25_MAX_SECONDS = 20;

/**
 * Resolve a producer's requested 2.5 take length.
 *
 * Deliberately NOT a clamp. It used to be `Math.min(requested,
 * LTX25_MAX_SECONDS)` with a `LTX_DEFAULT_MAX_SECONDS` fallback, which
 * meant a producer asking for 12s silently received 10s, and a shot with no
 * duration silently received 2.3's fixed take. Both are the same defect: the app
 * quietly rendering something other than what was asked for.
 *
 * The ceiling now lives in `badDuration` (lib/projects/validate.ts), which
 * REJECTS with a message naming the bound. This function only supplies the
 * default. Because the render, the receipt, the activity notice and the UI
 * preview all call it, removing the clamp keeps those four in agreement by
 * construction.
 */
export function ltx25TakeSeconds(durationSeconds: number | null | undefined): number {
  return typeof durationSeconds === "number" &&
    Number.isFinite(durationSeconds) &&
    durationSeconds > 0
    ? durationSeconds
    : LTX25_DEFAULT_SECONDS;
}

/** Frames the 2.5 graph will derive for a take — ComfyMathExpression#1013's own rule. */
export function ltx25Frames(durationSeconds: number, fps: number = LTX_FPS): number {
  return 1 + Math.floor((fps * durationSeconds) / 8) * 8;
}

/**
 * The motion engine a shot animates with. There is one, so this answers "ltx".
 *
 * It is kept as a FUNCTION rather than inlined at its twelve call sites because
 * those sites are the render dispatch, the telemetry labels and the UI, and the
 * point of one resolver was always that what renders, what is measured and what
 * is shown cannot disagree. Deleting it would scatter that agreement.
 *
 * ## What it used to do, and why none of it survives
 *
 * It routed anything over that dead threshold to WAN. That threshold was an LTX 2.3 VRAM
 * finding — the fixed fixed-length take — not a property of the shot, and it was a
 * LIVE DEFECT: WAN TI2V was paused, so a 6-second unpinned shot was routed to a
 * fenced lane and failed admission rather than rendering.
 *
 * It still honours an explicit "wan" pin, and must. Nothing can MAKE that choice
 * any more — the Shot panel's selector is gone and `validateShotPatch` refuses
 * the value — but a Shot that already carries one has to reach the fence that
 * refuses it rather than being quietly re-read as the sovereign lane. Narrowing
 * this away was tried and reverted the same day.
 *
 * `durationSeconds` stays in the signature, unused. Twelve callers pass it, and
 * re-introducing a length rule stays cheap if a MEASURED ceiling ever justifies
 * one. The last one was not measured; it was 2.3's take budget wearing a
 * routing rule.
 */
export function resolveMotionEngine(
  motionEngine: MotionEngine | null | undefined,
  _durationSeconds?: number | null,
): MotionEngine {
  // An explicit pin is returned AS STORED, including "wan". Collapsing it to
  // "ltx" was tried on 2026-08-19 and reverted: it made a stored WAN Shot resolve
  // to the sovereign lane and render, instead of reaching the fence that refuses
  // it. Six admission tests exist for that exact path.
  if (motionEngine === "wan" || motionEngine === "ltx") return motionEngine;
  return "ltx";
}

/** Round frames UP to a valid 8n+1 (so a segment COVERS its target, never short). */
