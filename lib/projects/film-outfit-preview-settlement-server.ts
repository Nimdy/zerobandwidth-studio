import "server-only";

import { identifyLocalArtifact } from "./local-artifact-identity";
import { verifyProjectKeyframeOutputReceipt } from "./project-keyframe-conditioned-output-settlement-server";
import { adoptFilmOutfitPreview, failFilmOutfitPreview, readFilmOutfitPreviewOwner } from "./store";
import {
  FILM_OUTFIT_PREVIEW_RESOURCE_TYPE, assertFilmOutfitPreviewPayload, assertFilmOutfitPreviewRunIdentity, filmOutfitPreviewSource,
} from "./film-outfit-preview-workflow-package-contract";
import type { WorkflowPackageResourceAdapter } from "./workflow-package-resource-adapter";
import type { WorkflowPackageJobPayload } from "./workflow-package-job-contract";
import type { ComfyRef } from "./types";
import { stillEngineHardwareRefusal } from "./still-engine";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";

const slotOf = (payload: WorkflowPackageJobPayload) => {
  const source = filmOutfitPreviewSource(payload);
  return { projectId: source.projectId, slot: { characterId: source.characterId, placeId: source.placeId, previewId: source.previewId } };
};

/**
 * THE OUTFIT PREVIEW'S WORKER BOUNDARY. Claim proves the preview still names this Run (admission wrote it); adoption
 * re-reads the output receipt and re-hashes the bytes before the picture lands on the preview, never on a shot; a
 * failure says why on the preview. The preview holds no lock, so a terminal Run always releases its owner.
 */
export const FILM_OUTFIT_PREVIEW_WORKFLOW_PACKAGE_RESOURCE_ADAPTER = Object.freeze({
  resourceType: FILM_OUTFIT_PREVIEW_RESOURCE_TYPE,
  parsePayload: (value: unknown) => assertFilmOutfitPreviewPayload(value),
  assertRunIdentity: assertFilmOutfitPreviewRunIdentity,
  sourceName: (payload: WorkflowPackageJobPayload) => `Outfit preview ${filmOutfitPreviewSource(payload).placeId}`,
  claim: async ({ payload, run }) => {
    assertFilmOutfitPreviewRunIdentity(payload, run);
    const { projectId, slot } = slotOf(payload);
    return { outcome: await readFilmOutfitPreviewOwner(projectId, slot, run.id, payload.resource.sourceSha256) };
  },
  adopt: async ({ payload, run, output, assertLive }) => {
    assertFilmOutfitPreviewRunIdentity(payload, run);
    await verifyProjectKeyframeOutputReceipt({ payload, runId: run.id, output, assertLive });
    const bytes = await identifyLocalArtifact(output as ComfyRef);
    const { projectId, slot } = slotOf(payload);
    return adoptFilmOutfitPreview(projectId, slot, run.id, payload.resource.sourceSha256, { ref: output, sha256: bytes.sha256, byteLength: bytes.byteLength }, assertLive);
  },
  fail: async ({ payload, run, reason, assertLive }) => {
    if (run.resourceType !== FILM_OUTFIT_PREVIEW_RESOURCE_TYPE) throw new Error("Outfit preview cleanup requires its own Run.");
    if (!payload) return { outcome: "failed" as const, exactRunOwnerReleased: true };
    const { projectId, slot } = slotOf(payload);
    const result = await failFilmOutfitPreview(projectId, slot, run.id, reason, assertLive);
    return { outcome: result.outcome, exactRunOwnerReleased: true };
  },
  telemetry: (payload: WorkflowPackageJobPayload) => ({ kind: "workflow-package-film-outfit-preview", projectId: filmOutfitPreviewSource(payload).projectId }),
  enginePreparation: (payload: WorkflowPackageJobPayload) => {
    /* The last door before the GPU: a klein preview that reaches a machine without klein's weights fails here by name. */
    const refusal = stillEngineHardwareRefusal(filmOutfitPreviewSource(payload).engine, currentRuntimePolicy().id);
    if (refusal) throw new Error(refusal);
    return { engine: payload.engine, skipFree: false };
  },
} satisfies WorkflowPackageResourceAdapter);
