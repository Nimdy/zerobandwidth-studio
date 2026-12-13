import {
  createProjectKeyframeConditionedOutputRouteHandlers,
} from "@/lib/projects/project-keyframe-conditioned-output-route-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handlers = createProjectKeyframeConditionedOutputRouteHandlers();

/** Explicitly adopt one approved output; review alone never calls this route. */
export const POST = handlers.ADOPT;
