import type { WorkflowDeclaredArtifact, WorkflowDeclaredSlot } from "./workflow-catalog-types";
import {
  LTX25_LAB_RETAKE_DECLARED_ARTIFACTS,
  LTX25_LAB_RETAKE_DECLARED_SLOTS,
  LTX25_LAB_RETAKE_MODEL_MANIFEST,
  LTX25_LAB_RETAKE_REFERENCE_URL,
} from "./ltx25-lab-retake-package";

/**
 * RETAKE A STRETCH OF A SHOT'S TAKE (2026-12-08): the R&D Lab's Retake, offered on a shot, PICTURES ONLY.
 *
 * The Lab built Retake on 2026-11-20 (`ltx25-lab-retake`, lib/comfy/ltx25-lab-retake-package.ts, where the method, its
 * sources and the sound encoder's crop are recorded) and measured it on the Spark twice (deploy 167, 2026-11-20; deploy
 * 173, 2026-11-21, on revision 76d30e5b, a 121-frame 24 fps take, seeds 77 and 424242):
 *  - pictures: the frames outside the stretch are held (a VAE round trip, 4-5/255), the seams sit within the clip's own
 *    frame-to-frame motion, and in the pictures-only arms the clip's own sound passes through in sync;
 *  - the words: with BOTH ends of the stretch held (a stretch inside the clip) they did not change the action in 0 of 6
 *    arms (a head turn, a big wave, either sampler): the stretch redraws the source's own path. That is what fixing a
 *    flaw wants (bad hands, a smeared face): the same action, drawn again. With the stretch running to the clip's END
 *    (no held end) the head turn was done 2 of 2; a 4 s inner stretch 1 of 2;
 *  - the sound modes are NOT ready: retaken sound ran about 20 ms early and the track came out about 43 ms long, and
 *    the sound outside the stretch was only partly kept (band-envelope correlation .69 before, .36 after, against
 *    .93-.98 for the pictures-only arms).
 * So a shot's retake is the pictures-only mode alone (`replace_video`, bound per Run, never offered): the graph's
 * switch #4053 takes the sound from the source clip itself, not from a decode.
 *
 * This is THAT graph, node for node and value for value: templates/ltx25-retake.json is templates/ltx25-lab-retake.json
 * with one default changed, the SaveVideo prefix ("video/shots/retake" for "video/lab/retake"), which every Run binds
 * anyway. Its own file and its own id so the Lab can keep changing its fork without moving what a shot runs, and so a
 * shot's receipt names the shot lane.
 *
 * It is a CLIP-TO-CLIP candidate, like "Make this shot longer" (`ltx25-extend`) and the Creative Lab clip effects, not
 * an image-to-video shot lane: it reads the shot's clip, not a still, so it is not in `LTX_PACKAGE_IDS`,
 * `CANDIDATE_RECIPES` or `ACCEPTED_LTX_PACKAGE_IDS` (the three registries a still-to-clip render walks through). Its
 * Runs go through the Workflow Package ledger as the longer take's do (lib/projects/shot-retake-take-contract.ts): one
 * Shot-scoped Run on the clip's exact bytes, the receipt the generic Workflow Package receipt, the result a candidate
 * beside the shot that becomes its take only when the artist uses it. `sovereign` attests wiring, as everywhere in the
 * catalog.
 *
 * DGX Spark only (lib/system/hardware/workflow-hosts.json), where the Lab's Retake was measured.
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-retake
 */

export const LTX25_RETAKE_PACKAGE_ID = "ltx25-retake" as const;

export const LTX25_RETAKE_SOURCE_SHA256 =
  "62c1943b6ea4ecca570a6d5a8cd99cf69a209df2aa0fd1716830160822006159";

export const LTX25_RETAKE_REVISION_ID = `${LTX25_RETAKE_PACKAGE_ID}@sha256:${LTX25_RETAKE_SOURCE_SHA256}` as const;

export const LTX25_RETAKE_REFERENCE_URL = LTX25_LAB_RETAKE_REFERENCE_URL;

/** The same four files, at the same node ids: the graph is the Lab's. */
export const LTX25_RETAKE_MODEL_MANIFEST = LTX25_LAB_RETAKE_MODEL_MANIFEST;

/** What a shot's retake binds: the Lab graph's own slots, every one bound per Run (a shot's output prefix, not the Lab's). */
export const LTX25_RETAKE_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze(
  LTX25_LAB_RETAKE_DECLARED_SLOTS.map((slot) => slot.id === "outputPrefix"
    ? Object.freeze({ ...slot, description: "SaveVideo prefix; a shot's retake saves under video/<project>/<shot>_ltx_retake." })
    : slot),
);

export const LTX25_RETAKE_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = LTX25_LAB_RETAKE_DECLARED_ARTIFACTS;

/*
 * THE LEVERS A SHOT DOES NOT OFFER. Pictures only (the hosted API's `replace_video`; the sound modes are not ready,
 * above). House `euler`, Lightricks' RetakePipeline's plain Euler loop and the sampler of every measured arm but one.
 * 8-bit pictures a browser plays. The save's CRF follows the machine's encode profile, as every clip lane's does.
 */
export const LTX25_RETAKE_MODE = "replace_video" as const;
export const LTX25_RETAKE_SAMPLER = "euler" as const;
export const LTX25_RETAKE_BIT_DEPTH = 8 as const;
export const LTX25_RETAKE_SAVE_CRF = 23 as const;
export const LTX25_RETAKE_MASTER_SAVE_CRF = 12 as const;

export const LTX25_RETAKE_PROVENANCE_LABEL =
  "Repository-built API graph from installed nodes, the R&D Lab's Retake (ltx25-lab-retake revision 76d30e5b) with only its SaveVideo default prefix changed: Lightricks' RetakePipeline (LTX-2 ltx_pipelines/retake.py at daa6b16f) on ComfyUI-LTXVideo's LTXVSetAudioVideoMaskByTime, one distilled pass at the clip's own size; a shot binds the pictures-only mode, so the sound is the source clip's own.";
