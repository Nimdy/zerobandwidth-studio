/**
 * WHAT A CORRECTION'S STEPS DO TO A SHOT, READ FROM THE OWNERS THAT DO IT (unit C2, correction targeting and
 * consequences, 2026-11-25; ported unchanged from the held C3 branch `782f5a89` onto deploy 211 by the P3 reconciliation,
 * 2026-11-27, where `correction-target.ts` is its only caller).
 *
 * Unit C's plan described each workflow in its own prose ("keeps … its current still until a new one is rendered"). On
 * the blind grade no reply said the one thing an artist most needs before a still is redrawn: the Shot's current clip
 * was made from the old still, and the render clears it. This module states a step's effect on the Shot only from the
 * owner function that has that effect, called on the Shot's own record:
 *
 *   - starting a new still or a new clip: `beginStage` (`lib/projects/render-result.ts`), the invalidation half of the
 *     render lifecycle that the render claim applies (`render-job-server.ts`, `render-stage-server.ts`);
 *   - putting back an earlier still (a media adoption, not a render): `adoptKeyframe`, the same file, which the store's
 *     still adoption and `restore-still` use; whether the clip it clears joins the past takes is read from its result;
 *   - previewing and saving words: the still-direction owner writes no picture. That saving keeps the Shot's still, clip and
 *     past takes is pinned against `commitStillDirection` on an isolated store by `tests/artist-still-direction-store.test.mjs`
 *     ("acceptance stores exact direction, preserves current artwork"), so a save that touched them fails there first.
 *
 * Earlier media is said to be kept only as the owners keep it: every Run stays in the ledger (`take-stack.ts` reads a
 * Shot's takes from its Runs, not its record) and an earlier still is put back from its Run (`restore-still`); a clip is
 * said to move into the Shot's past takes only where the owner's own result puts it there.
 *
 * Pure: no store, model or clock. Nothing here starts, saves or adopts anything.
 */
import type { ComfyRef, Shot } from "@/lib/projects/types";
import { adoptKeyframe, applyRenderStatus, beginStage } from "@/lib/projects/render-result";

/** The media of one Shot a consequence is read from: its own record's still, clip and past takes. */
export interface DirectorCorrectionShotMedia {
  readonly index: number;
  readonly keyframe: ComfyRef | null;
  readonly clip: ComfyRef | null;
  readonly clipRunId: string | null;
  readonly takes: number;
}
export type DirectorCorrectionStep = "preview" | "save" | "render" | "adopt";
export interface DirectorCorrectionConsequence {
  readonly step: DirectorCorrectionStep;
  /** The owner whose behaviour this states: a module and the function that has the effect. */
  readonly owner: string;
  readonly words: string;
}

export const DIRECTOR_CORRECTION_CONSEQUENCE_OWNERS = Object.freeze({
  stillPreview: "lib/projects/artist-still-direction-server.ts previewStillDirection",
  stillSave: "lib/projects/store.ts commitStillDirection",
  renderStart: "lib/projects/render-result.ts beginStage",
  stillAdopt: "lib/projects/render-result.ts adoptKeyframe",
  stillLands: "lib/projects/render-result.ts applyRenderStatus (a drawn still's Run); lib/projects/store.ts project keyframe adoption (clip: null, takes: [])",
  ledger: "lib/projects/take-stack.ts; app/api/projects/[projectId]/shots/[shotId]/restore-still",
  motionDraft: "lib/director/motion-planning-server.ts (a candidate for review)",
} as const);

/** The record the owners read, built from the media alone (the fields the lifecycle functions touch). */
function ownerShot(media: DirectorCorrectionShotMedia): Shot {
  const takes = Array.from({ length: media.takes }, (_, at) => ({ clip: { filename: `take-${at}`, subfolder: "", type: "output" }, clipRunId: null, createdAt: "" }));
  return { id: `shot-${media.index}`, index: media.index, keyframe: media.keyframe, keyframeRunId: null, clip: media.clip, clipRunId: media.clipRunId,
    output: null, qa: null, error: null, stage: media.clip ? "done" : media.keyframe ? "keyframe_ready" : "keyframe", status: "completed", takes } as unknown as Shot;
}

/** What starting a render of this stage clears from the Shot: read from `beginStage`, the claim's own reset. */
export function directorRenderStartClears(media: DirectorCorrectionShotMedia, stage: "keyframe" | "clip"): { readonly still: boolean; readonly clip: boolean } {
  const before = ownerShot(media), after = beginStage(before, stage);
  return { still: !!before.keyframe && !after.keyframe, clip: !!before.clip && !after.clip };
}

/** Whether putting back an earlier still moves the Shot's clip into its past takes: read from `adoptKeyframe`'s result. */
export function directorStillAdoptionKeepsClip(media: DirectorCorrectionShotMedia): boolean {
  if (!media.clip) return false;
  const before = ownerShot(media), after = adoptKeyframe(before, { filename: "earlier-still", subfolder: "", type: "output" }, undefined, "");
  return !after.clip && (after.takes?.length ?? 0) > (before.takes?.length ?? 0);
}

/**
 * How many of the Shot's past takes are left when a new still lands: read from `applyRenderStatus` completing a drawn
 * still's Run (the store's keyframe adoption writes the same `takes: []`; C3, adjudicated key correction 2026-11-26).
 */
export function directorStillLandingKeepsTakes(media: DirectorCorrectionShotMedia): number {
  const runId = "c3-consequence-run";
  const begun = { ...beginStage(ownerShot(media), "keyframe"), promptId: runId } as Shot;
  const landed = applyRenderStatus(begun, { phase: "completed", output: { filename: "new-still.png", subfolder: "", type: "output" },
    provenance: { kind: "workflow-package", resourceType: "project-keyframe", runId } } as unknown as Parameters<typeof applyRenderStatus>[1]);
  return landed.takes?.length ?? 0;
}

/** Whether starting a render of this stage keeps the clip it clears among the Shot's past takes: read from `beginStage`. */
export function directorRenderStartKeepsClip(media: DirectorCorrectionShotMedia, stage: "keyframe" | "clip"): boolean {
  if (!media.clip) return false;
  const before = ownerShot(media), after = beginStage(before, stage);
  return !after.clip && (after.takes?.length ?? 0) > (before.takes?.length ?? 0);
}

/**
 * A CHANGE TO ONE SHOT'S OPENING STILL: what previewing and saving its words do, what drawing a new still does when its
 * Run starts, and what putting back an earlier still does. Said in the Shot's own number.
 */
export function directorStillChangeConsequences(media: DirectorCorrectionShotMedia): DirectorCorrectionConsequence[] {
  const name = `Shot ${media.index}`, cleared = directorRenderStartClears(media, "keyframe"), owners = DIRECTOR_CORRECTION_CONSEQUENCE_OWNERS;
  const out: DirectorCorrectionConsequence[] = [
    { step: "preview", owner: owners.stillPreview, words: `A preview shows ${name}'s exact words and images and saves nothing.` },
    { step: "save", owner: owners.stillSave, words: media.keyframe || media.clip
      ? `Saving new words changes the instruction only: ${name}'s current ${media.clip ? "still and clip stay" : "still stays"} as ${media.clip ? "they are" : "it is"}.`
      : `Saving new words changes the instruction only.` },
  ];
  const lost = [cleared.still ? "its current still" : null, cleared.clip ? "its clip" : null].filter(Boolean);
  out.push({ step: "render", owner: owners.renderStart, words: lost.length
    ? `Drawing a new still is one GPU Run you authorize; when it starts, ${name}'s ${lost.join(" and ").replace(/^its /, "")} ${lost.length > 1 ? "are" : "is"} cleared${cleared.clip ? ": the clip was made from the old still, so it no longer matches and has to be rendered again" : ""}.`
    : `Drawing ${name}'s still is one GPU Run you authorize.` });
  /* C2 (review M5): what is kept, exactly as the owners keep it. A still Run's start clears the clip without making it a past
     take (`beginStage`), so that clip stays only in the Run ledger and neither press brings it back: restore-take puts back
     only past takes, restore-still puts back stills (moving the clip current at that moment into the past takes). */
  const clearedKept = directorRenderStartKeepsClip(media, "keyframe"), takesLeft = directorStillLandingKeepsTakes(media);
  const takesLost = media.takes > takesLeft ? ` When the new still lands, the Shot's ${media.takes === 1 ? "past take is" : `${media.takes} past takes are`} cleared too, kept only in ${media.takes === 1 ? "its Run's record" : "their Runs' records"}.` : "";
  if (media.clip) out.push({ step: "adopt", owner: `${owners.renderStart}; ${owners.stillLands}; ${owners.ledger}; ${owners.stillAdopt}`,
    words: clearedKept ? `The clip it clears becomes one of the Shot's past takes, which can be put back.${takesLost}`
      : `That clip is not kept as a past take: it stays only in its Run's record, and no press puts it back.${takesLost} Putting back an earlier still from its Run${directorStillAdoptionKeepsClip(media) ? " moves the clip then current into the past takes" : " keeps no clip"}.` });
  else if (takesLost) out.push({ step: "adopt", owner: `${owners.stillLands}; ${owners.ledger}`, words: takesLost.trim() });
  else if (media.keyframe) out.push({ step: "adopt", owner: `${owners.ledger}; ${owners.stillAdopt}`, words: `An earlier still can be put back from the Run that drew it.` });
  return out;
}

/**
 * A CHANGE TO ONE SHOT'S MOTION: the clip opens on the Shot's current still, the draft or preview is a candidate, saving
 * changes the words, and a new clip replaces the current one when its Run starts.
 */
export function directorMotionChangeConsequences(media: DirectorCorrectionShotMedia): DirectorCorrectionConsequence[] {
  const name = `Shot ${media.index}`, owners = DIRECTOR_CORRECTION_CONSEQUENCE_OWNERS, cleared = directorRenderStartClears(media, "clip");
  const out: DirectorCorrectionConsequence[] = [
    { step: "preview", owner: owners.motionDraft, words: `A draft or a literal preview is a candidate for your review; it saves and renders nothing.` },
  ];
  if (media.keyframe) out.push({ step: "render", owner: owners.renderStart, words: `A new clip is one motion Run you authorize; it opens on ${name}'s current still${cleared.clip
    ? `, and when it starts ${name}'s current clip is replaced (its Run stays recorded)` : ""}.` });
  else out.push({ step: "render", owner: owners.renderStart, words: `${name} has no still yet, and a clip opens on its still: the still is drawn first.` });
  return out;
}
