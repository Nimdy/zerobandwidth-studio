import {
  createProjectKeyframeConditionedOutputRouteHandlers,
} from "@/lib/projects/project-keyframe-conditioned-output-route-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handlers = createProjectKeyframeConditionedOutputRouteHandlers();

/** Serve only exact source/output bytes that still match immutable evidence. */
export const GET = handlers.MEDIA;
