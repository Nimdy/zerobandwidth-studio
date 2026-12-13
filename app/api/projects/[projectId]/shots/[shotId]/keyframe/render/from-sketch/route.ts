import { createProjectKeyframeWorkflowPackageRouteHandlers } from "@/lib/projects/project-keyframe-workflow-package-route-server";
import { admitProjectKeyframeArtistWorkflowPackage } from "@/lib/projects/project-keyframe-artist-workflow-package-server";
export const dynamic = "force-dynamic";
const handlers = createProjectKeyframeWorkflowPackageRouteHandlers({admit:admitProjectKeyframeArtistWorkflowPackage});
/**
 * Queues a still (keyframe) Run for the shot from its accepted Artist Still Direction.
 * Compatibility URL: new renders use the same reviewed direction as the workspace, through the same
 * admission as `…/keyframe/render/artist` without its revision check. The URL's name is historical:
 * no sketch is chosen here; the accepted direction's own images decide what the still is drawn from.
 * Body: empty or `{}`; any field is refused (400).
 * Returns 202 with the shot's still Run projection and `promptId`. 404 when the project or shot is
 * missing; 409 when the direction is unaccepted, an input's bytes changed, the still engine or package
 * does not run on this machine, or a still Run is already active for the shot; 503 when the pinned
 * package is unavailable or admission awaits reconciliation.
 */
export const POST = handlers.POST;
/**
 * Returns the shot's still Run projection.
 * GET retains the shared historical Run projection: phase, shot, the active or latest relevant Run,
 * and the latest attempt with its receipt path. A pure read; 404 when the project or shot is missing.
 */
export const GET = handlers.GET;
