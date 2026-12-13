import {
  createProjectKeyframeConditionedQualificationRouteHandlers,
} from "@/lib/projects/project-keyframe-conditioned-qualification-route-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handlers = createProjectKeyframeConditionedQualificationRouteHandlers();

/** Read the exact Run's fail-closed qualification projection. */
export const GET = handlers.GET;

/** Explicitly append qualification from receipt authority; this never adopts or renders. */
export const POST = handlers.POST;
