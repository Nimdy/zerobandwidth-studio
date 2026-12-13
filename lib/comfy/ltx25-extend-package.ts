import type { WorkflowDeclaredArtifact, WorkflowDeclaredSlot } from "./workflow-catalog-types";
import {
  LTX25_LAB_EXTEND_DECLARED_ARTIFACTS,
  LTX25_LAB_EXTEND_DECLARED_SLOTS,
  LTX25_LAB_EXTEND_MODEL_MANIFEST,
  LTX25_LAB_EXTEND_REFERENCE_URL,
} from "./ltx25-lab-extend-package";

/**
 * MAKE A SHOT'S TAKE LONGER (2026-12-06): the R&D Lab's Extend, offered on a shot.
 *
 * Owner, 2026-12-06: "we have the ability to extend shots and continue from a shot... those should be part of this as
 * well.. AI director or manual". The Lab built Extend on 2026-11-20 (`ltx25-lab-extend`,
 * lib/comfy/ltx25-lab-extend-package.ts, where the method, its sources and both measurements are recorded) and measured
 * it twice: the clip's own frames kept (2.1/255, the save's re-encode), the join continuous (a step of 9.0 against the
 * clip's own 95th percentile of 10.4), the same woman (.82-.88), the clip's own sound kept (.990) and the new sound in
 * step after revision 3c1e2233. This is THAT graph, node for node and value for value: templates/ltx25-extend.json is
 * templates/ltx25-lab-extend.json with one default changed, the SaveVideo prefix ("video/shots/extend" for
 * "video/lab/extend"), which every Run binds anyway. Its own file and its own id so the Lab can keep changing its fork
 * without moving what a shot runs, and so a shot's receipt names the shot lane.
 *
 * It is a CLIP-TO-CLIP candidate, like the Creative Lab clip effects, not an image-to-video shot lane: it reads the
 * shot's clip, not a still, so it is not in `LTX_PACKAGE_IDS`, `CANDIDATE_RECIPES` or `ACCEPTED_LTX_PACKAGE_IDS` (the
 * three registries a still-to-clip render walks through). Its Runs go through the Workflow Package ledger as the
 * clip effects' do (lib/projects/shot-extend-take-contract.ts): one Shot-scoped Run on the clip's exact bytes, the
 * receipt the generic Workflow Package receipt, the result a candidate beside the shot that becomes its take only when
 * the artist uses it. `sovereign` attests wiring, as everywhere in the catalog.
 *
 * DGX Spark only (lib/system/hardware/workflow-hosts.json), where every distilled Lab LTX 2.5 package runs.
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-extend
 */

export const LTX25_EXTEND_PACKAGE_ID = "ltx25-extend" as const;

export const LTX25_EXTEND_SOURCE_SHA256 =
  "7499741b5a10ca27fcf3936e5bbfec8208153d10863cb14d678ebfb0a29b2e12";

export const LTX25_EXTEND_REVISION_ID = `${LTX25_EXTEND_PACKAGE_ID}@sha256:${LTX25_EXTEND_SOURCE_SHA256}` as const;

export const LTX25_EXTEND_REFERENCE_URL = LTX25_LAB_EXTEND_REFERENCE_URL;

/** The same four files, at the same node ids: the graph is the Lab's. */
export const LTX25_EXTEND_MODEL_MANIFEST = LTX25_LAB_EXTEND_MODEL_MANIFEST;

/** What a shot's longer take binds: the Lab graph's own slots, every one bound per Run (a shot's output prefix, not the Lab's). */
export const LTX25_EXTEND_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze(
  LTX25_LAB_EXTEND_DECLARED_SLOTS.map((slot) => slot.id === "outputPrefix"
    ? Object.freeze({ ...slot, description: "SaveVideo prefix; a shot's longer take saves under video/<project>/<shot>_ltx_extend." })
    : slot),
);

export const LTX25_EXTEND_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = LTX25_LAB_EXTEND_DECLARED_ARTIFACTS;

/*
 * THE LEVERS A SHOT DOES NOT OFFER. The Lab's measured House values: Lightricks' DistilledPipeline sampler, 8-bit
 * pictures a browser plays. The save's CRF follows the machine's encode profile, as every clip lane's does.
 */
export const LTX25_EXTEND_SAMPLER = "euler_ancestral" as const;
export const LTX25_EXTEND_BIT_DEPTH = 8 as const;
export const LTX25_EXTEND_SAVE_CRF = 23 as const;
export const LTX25_EXTEND_MASTER_SAVE_CRF = 12 as const;

export const LTX25_EXTEND_PROVENANCE_LABEL =
  "Repository-built API graph from installed nodes, the R&D Lab's Extend (ltx25-lab-extend revision 3c1e2233) with only its SaveVideo default prefix changed: Lightricks' long-video carry (LTX-2 ltx_pipelines/chunks/operators.py at daa6b16f) on ComfyUI-LTXVideo's LTXVSetAudioVideoMaskByTime, the clip's last frames and sound held and new seconds generated in one distilled pass at the clip's own size, then joined after the clip's own frames and sound.";
