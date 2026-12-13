import {
  createProjectKeyframeConditionedOutputRouteHandlers,
} from "@/lib/projects/project-keyframe-conditioned-output-route-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handlers = createProjectKeyframeConditionedOutputRouteHandlers();

/** Append one exact six-answer Human Verdict; this never adopts Shot state. */
export const POST = handlers.REVIEW;
