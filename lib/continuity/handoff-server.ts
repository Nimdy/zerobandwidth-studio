import "server-only";
import { extractLastFrameToInput } from "@/lib/comfy/ffmpeg";
import { inputPath } from "@/lib/comfy/comfy-io";
import { logActivity } from "@/lib/projects/activity";
import { promises as fs } from "node:fs";
import { journeyPredecessor, shouldUseJourneyHandoff } from "@/lib/continuity/plan";
import type { Project, Shot } from "@/lib/projects/types";

export { journeyPredecessor };

/**
 * Cross-shot handoff: a shot whose `boundaryMode` is `continue-from-last-frame`
 * opens on the PREVIOUS shot's final frame instead of a fresh keyframe. On
 * LTX 2.5 that is one ffmpeg extract feeding one `LoadImage`, and the extracted
 * frame is already 960x544, so it passes `assertLtxReferenceStartFrameShape`
 * with nothing discarded.
 *
 * This is EDITORIAL, not technical. A producer is choosing an invisible cut.
 * It is not the 2.3 segment chain, which split one take because the engine
 * could not render it whole.
 *
 * ## What was removed on 2026-08-21, and why it mattered
 *
 * This file also held an adaptive RE-GROUND: it measured the handoff frame's
 * blur, compared it to the scene anchor's, and on drift refreshed the frame
 * through a Z-Image img2img pass. With it went `injectColorMatch`, which spliced
 * an in-graph ColorTransfer pinning the handoff to the anchor's colour
 * statistics.
 *
 * Both were built for WAN. The thresholds are a WAN 2.2 TI2V-5B population
 * split measured across an eight-hop last-frame chain, where every hop degraded
 * the frame. LTX 2.5 reaches its horizon in ONE take, so a handoff frame comes
 * from a single clean decode and there is no chain to accumulate drift across.
 * The healthy blur band for a 2.5 last frame has never been measured on this
 * rig, so the threshold's false-positive rate here was simply unknown.
 *
 * `ADAPTIVE_CONTINUITY_REGROUND_ENABLED` had been `false` since it shipped, so
 * the only reachable outcome was a warn-level activity line telling the producer
 * a re-ground was "held by recovery safety" - about a branch that could not run,
 * from a comparison whose threshold was calibrated on a deleted engine.
 *
 * ## The GPU-safety reason it could not simply stay
 *
 * `regroundFrame` called `queuePrompt` and `prepareEngine("z-image")`, which put
 * this file in `scripts/scan-comfy-submitters.mjs`. The submitter guard
 * classified it SUB_ORCHESTRATOR, justified as "the render-stage lease is
 * already held by its caller". That was false. Its only caller is
 * `prepareJourneyReference`, invoked at `render-job-server.ts:3160` inside
 * `enqueueRenderStageJob`, which is entered from `app/api/comfy/render/route.ts`
 * - the HTTP admission handler. `createRenderStageJob` runs 158 lines LATER, so
 * at the call site there is no job row, no lease and no lock.
 *
 * The scanner could not catch it either: it set `prepares` from the
 * `prepareEngine(` call, which sat BELOW the flag's unreachable throw. A closed
 * set was being satisfied by dead code, on the one file that would have entered
 * the GPU outside the ledger. Nothing could fire while the flag stayed false;
 * flipping it would have opened that path on a 32GB 5090, where two resident
 * heavies freeze WSL.
 *
 * If a future session wants continuity beyond the frame handoff, measure first:
 * the identity anchor already recorded per Run answers "did the face survive
 * this seam", and there is no calibrated pixel-seam instrument on 2.5. Do not
 * carry the WAN bands forward.
 */

export interface JourneyReference {
  refName: string;
  prevShotId: string;
}

/**
 * Resolve the reference image for a continuation shot. Returns null (→ caller
 * falls back to the shot's keyframe) when the shot does not continue, the
 * predecessor has no clip yet, or anything fails: continuity is an enhancement,
 * never a reason a render cannot start.
 */
export async function prepareJourneyReference(
  project: Project,
  shot: Shot,
): Promise<JourneyReference | null> {
  if (!shouldUseJourneyHandoff(project, shot)) return null;
  const prev = journeyPredecessor(project, shot);
  if (!prev?.clip) return null;
  const tag = shot.id.slice(0, 8);
  try {
    const refName = await extractLastFrameToInput(prev.clip, `journey_${tag}_handoff.png`);
    return { refName, prevShotId: prev.id };
  } catch (e) {
    await logActivity(
      project.id,
      "render",
      `⚠ Journey handoff failed (${e instanceof Error ? e.message.slice(0, 120) : "error"}). Using the shot's own keyframe · ${shot.label}`,
      "warn",
      shot.id,
    );
    // Clean partial artifacts best-effort; the render proceeds from keyframe.
    await fs.rm(inputPath(`journey_${tag}_handoff.png`), { force: true }).catch(() => {});
    return null;
  }
}
