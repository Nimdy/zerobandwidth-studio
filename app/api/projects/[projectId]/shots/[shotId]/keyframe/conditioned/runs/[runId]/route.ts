import {
  createProjectKeyframeConditionedOutputRouteHandlers,
} from "@/lib/projects/project-keyframe-conditioned-output-route-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handlers = createProjectKeyframeConditionedOutputRouteHandlers();

/** Read one receipt-bound output Candidate and its review/adoption state. */
export const GET = handlers.PROJECT;
