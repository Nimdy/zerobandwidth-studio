import "server-only";
import { PROJECT_KEYFRAME_RESOURCE_TYPE } from "./project-keyframe-workflow-package-contract";
import { assertProjectKeyframeArtistWorkflowPackageRunIdentity, parseProjectKeyframeArtistSourceSnapshot } from "./project-keyframe-artist-workflow-package-contract";
import { verifyProjectKeyframeOutputReceipt, type ProjectKeyframeConditionedOutputSettlementDependencies } from "./project-keyframe-conditioned-output-settlement-server";
import { adoptProjectKeyframeRenderForSource } from "./store";
import type { WorkflowPackageJobPayload } from "./workflow-package-job-contract";
import type { ComfyRef } from "./types";

/** New text and image directions share the stronger existing receipt-byte verification before adoption. */
export async function adoptProjectKeyframeArtistOutput(input: { payload: WorkflowPackageJobPayload; runId: string; output: ComfyRef; assertLive?: () => void },
  overrides: Partial<ProjectKeyframeConditionedOutputSettlementDependencies> = {}) {
  const source = parseProjectKeyframeArtistSourceSnapshot(input.payload.resource.sourceSnapshot);
  assertProjectKeyframeArtistWorkflowPackageRunIdentity(input.payload, { id: input.runId, projectId: source.projectId,
    shotId: source.shotId, stage: "keyframe", resourceType: PROJECT_KEYFRAME_RESOURCE_TYPE, resourceId: source.shotId });
  await verifyProjectKeyframeOutputReceipt(input, overrides);
  const adopted = await (overrides.adoptShot ?? adoptProjectKeyframeRenderForSource)(source.projectId, source.shotId,
    input.runId, input.payload.resource.sourceSha256, input.output, "artist-intent", input.assertLive);
  return Object.freeze({ outcome: adopted.outcome });
}
