import { createProjectKeyframeWorkflowPackageRouteHandlers, parseProjectKeyframeArtistRenderRequest } from "@/lib/projects/project-keyframe-workflow-package-route-server";
import { admitProjectKeyframeArtistWorkflowPackage } from "@/lib/projects/project-keyframe-artist-workflow-package-server";
export const dynamic = "force-dynamic";
const handlers = createProjectKeyframeWorkflowPackageRouteHandlers({admit:admitProjectKeyframeArtistWorkflowPackage,parseRequest:parseProjectKeyframeArtistRenderRequest});
/**
 * Queues a still (keyframe) Run for the shot from its accepted Artist Still Direction, through the
 * guarded GPU worker. No prompt is composed here.
 * Body (exactly): `{ expectedDirectionRevision }`, the SHA-256 revision of the accepted direction the
 * artist was shown. The chosen input images are re-hashed and frozen for the Run, the Run and its
 * receipt are written, and the shot is claimed.
 * Returns 202 with the shot's still Run projection and `promptId`. 400 on a malformed body; 404 when the
 * project or shot is missing; 409 when the direction is unaccepted or has moved since that revision, an
 * input's bytes changed, the still engine or package does not run on this machine, or a still Run is
 * already active for the shot; 503 when the pinned package is unavailable or admission awaits
 * reconciliation.
 */
export const POST = handlers.POST;
/**
 * Returns the shot's still Run projection: phase, shot, the active or latest relevant Run, and the
 * latest attempt with its receipt path. A pure read that never advances work. 404 when the project or
 * shot is missing.
 */
export const GET = handlers.GET;
