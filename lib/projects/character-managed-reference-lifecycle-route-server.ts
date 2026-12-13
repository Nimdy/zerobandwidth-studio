import "server-only";

import {
  createCharacterManagedReferenceAdoptionRouteHandlers,
} from "@/lib/projects/character-managed-reference-adoption-route-server";
import {
  createCharacterManagedReferenceRouteHandlers,
} from "@/lib/projects/character-managed-reference-candidate-route-server";
import {
  CharacterManagedReferenceCandidateMediaError,
  readCharacterManagedReferenceCandidateMedia,
  type CharacterManagedReferenceCandidateMediaRole,
} from "@/lib/projects/character-managed-reference-candidate-media-server";
import {
  CharacterHeadshotCandidateServiceError,
  acceptCharacterManagedReferenceCandidate,
  issueCharacterManagedReferenceCandidate,
  projectCharacterManagedReferenceCandidate,
} from "@/lib/projects/character-managed-reference-candidate-server";
import {
  CharacterSideProfileCandidateServiceError,
} from "@/lib/projects/character-side-profile-candidate-server";
import {
  createCharacterManagedReferenceOutputRouteHandlers,
} from "@/lib/projects/character-managed-reference-output-route-server";
import {
  hostCharacterManagedReferenceEngine,
  hostCharacterManagedReferenceRecipeForTarget,
} from "@/lib/projects/character-managed-reference-host-server";
import {
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  createCharacterManagedReferenceWorkflowPackageRouteHandlers,
} from "@/lib/projects/character-managed-reference-workflow-package-route-server";

type TargetContext<T extends object> = {
  params: Promise<T & { targetView: string }>;
};

type CandidateContext = TargetContext<{ id: string }>;
type AcceptedCandidateContext = TargetContext<{
  id: string;
  candidateId: string;
}>;
type RunContext = TargetContext<{
  id: string;
  candidateId: string;
  runId: string;
}>;
type OutputContext = TargetContext<{
  id: string;
  candidateId: string;
  runId: string;
  contentSha: string;
}>;
type CandidateMediaContext = TargetContext<{
  id: string;
  candidateId: string;
  role: string;
}>;

function noStoreJson(value: unknown, status: number): Response {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** The live definition THIS machine draws the view with: Qwen on the 5090, klein on the DGX Spark (2026-09-28). */
function registeredDefinition(targetView: string):
  | CharacterManagedReferenceRecipe
  | Response {
  return hostCharacterManagedReferenceRecipeForTarget(targetView)
    ?? noStoreJson({ error: "Unknown managed Character reference target." }, 404);
}

function isResponse(
  value: CharacterManagedReferenceRecipe | Response,
): value is Response {
  return value instanceof Response;
}

/**
 * Project a per-view typed service error onto its real HTTP status.
 *
 * The per-view routes each passed their own `projectServiceError`
 * (e.g. `headshotServiceError`), and this registry dispatcher passed NONE — so a
 * typed `CharacterHeadshotCandidateServiceError` or
 * `CharacterSideProfileCandidateServiceError` reaching a `[targetView]` URL fell
 * through to the unrecognised-error branch and became a generic 500 instead of the
 * 4xx it carries. That asymmetry is why the literal `references/headshot/*` and
 * `references/side/*` route trees still shadow the generic one.
 *
 * These three error classes each `extend Error` independently rather than sharing
 * a base, so they cannot be projected by a single `instanceof` — the check has to
 * name them. A fourth view-specific class must be added here, and the route tree
 * that would otherwise be written for it does not need to exist.
 */
function registeredServiceError(error: unknown) {
  if (error instanceof CharacterHeadshotCandidateServiceError) {
    return { error: error.message, code: error.code, status: error.status };
  }
  if (error instanceof CharacterSideProfileCandidateServiceError) {
    return { error: error.message, code: error.code, status: error.status };
  }
  return null;
}

function lifecycle(definition: CharacterManagedReferenceRecipe) {
  return {
    candidate: createCharacterManagedReferenceRouteHandlers(
      definition,
      {
        project: (characterId) =>
          projectCharacterManagedReferenceCandidate(definition, characterId),
        issue: (characterId, request) =>
          issueCharacterManagedReferenceCandidate(definition, characterId, {}, request),
        accept: (characterId, proof) =>
          acceptCharacterManagedReferenceCandidate(
            definition,
            characterId,
            proof,
          ),
      },
      { noStore: true, projectServiceError: registeredServiceError },
    ),
    workflow: createCharacterManagedReferenceWorkflowPackageRouteHandlers(
      definition,
    ),
    output: createCharacterManagedReferenceOutputRouteHandlers(definition),
    adoption: createCharacterManagedReferenceAdoptionRouteHandlers(definition),
  };
}

export async function projectRegisteredCharacterManagedReference(
  request: Request,
  context: CandidateContext,
): Promise<Response> {
  const params = await context.params;
  const definition = registeredDefinition(params.targetView);
  if (isResponse(definition)) return definition;
  return lifecycle(definition).candidate.GET(request, {
    params: Promise.resolve(params),
  });
}

export async function issueRegisteredCharacterManagedReference(
  request: Request,
  context: CandidateContext,
): Promise<Response> {
  const params = await context.params;
  const definition = registeredDefinition(params.targetView);
  if (isResponse(definition)) return definition;
  return lifecycle(definition).candidate.ISSUE(request, {
    params: Promise.resolve(params),
  });
}

export async function acceptRegisteredCharacterManagedReference(
  request: Request,
  context: AcceptedCandidateContext,
): Promise<Response> {
  const params = await context.params;
  const definition = registeredDefinition(params.targetView);
  if (isResponse(definition)) return definition;
  return lifecycle(definition).candidate.ACCEPT(request, {
    params: Promise.resolve(params),
  });
}

export async function runRegisteredCharacterManagedReference(
  request: Request,
  context: AcceptedCandidateContext,
): Promise<Response> {
  const params = await context.params;
  const definition = registeredDefinition(params.targetView);
  if (isResponse(definition)) return definition;
  return lifecycle(definition).workflow.RUN(request, {
    params: Promise.resolve(params),
  });
}

export async function projectRegisteredCharacterManagedReferenceRun(
  request: Request,
  context: RunContext,
): Promise<Response> {
  const params = await context.params;
  const definition = registeredDefinition(params.targetView);
  if (isResponse(definition)) return definition;
  return lifecycle(definition).output.PROJECT(request, {
    params: Promise.resolve(params),
  });
}

export async function reviewRegisteredCharacterManagedReferenceRun(
  request: Request,
  context: RunContext,
): Promise<Response> {
  const params = await context.params;
  const definition = registeredDefinition(params.targetView);
  if (isResponse(definition)) return definition;
  return lifecycle(definition).output.REVIEW(request, {
    params: Promise.resolve(params),
  });
}

export async function adoptRegisteredCharacterManagedReferenceRun(
  request: Request,
  context: RunContext,
): Promise<Response> {
  const params = await context.params;
  const definition = registeredDefinition(params.targetView);
  if (isResponse(definition)) return definition;
  return lifecycle(definition).adoption.ADOPT(request, {
    params: Promise.resolve(params),
  });
}

export async function readRegisteredCharacterManagedReferenceRunOutput(
  request: Request,
  context: OutputContext,
): Promise<Response> {
  const params = await context.params;
  const definition = registeredDefinition(params.targetView);
  if (isResponse(definition)) return definition;
  return lifecycle(definition).output.OUTPUT(request, {
    params: Promise.resolve(params),
  });
}

export async function readRegisteredCharacterManagedReferenceCandidateMedia(
  request: Request,
  context: CandidateMediaContext,
): Promise<Response> {
  const { targetView, id, candidateId, role } = await context.params;
  const definition = registeredDefinition(targetView);
  if (isResponse(definition)) return definition;
  if (role !== "source" && role !== "supporting" && role !== "target") {
    return noStoreJson({ error: "Unknown candidate artifact role." }, 404);
  }
  const rawSupportingIndex = new URL(request.url).searchParams.get("supportingIndex");
  const supportingIndex = rawSupportingIndex === null
    ? 0
    : Number.parseInt(rawSupportingIndex, 10);
  if (
    !Number.isSafeInteger(supportingIndex)
    || supportingIndex < 0
    || supportingIndex > 2
  ) {
    return noStoreJson({ error: "Invalid supporting artifact index." }, 400);
  }
  try {
    const media = await readCharacterManagedReferenceCandidateMedia(
      definition,
      id,
      candidateId,
      role as CharacterManagedReferenceCandidateMediaRole,
      {},
      supportingIndex,
    );
    const body = media.bytes.buffer.slice(
      media.bytes.byteOffset,
      media.bytes.byteOffset + media.bytes.byteLength,
    ) as ArrayBuffer;
    return new Response(body, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Length": String(media.byteLength),
        "Content-Type": media.contentType,
        ETag: `"sha256-${media.sha256}"`,
        "X-Content-SHA256": media.sha256,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof CharacterManagedReferenceCandidateMediaError) {
      return noStoreJson(
        { error: error.message, code: error.code },
        error.status,
      );
    }
    return noStoreJson(
      {
        error:
          `${characterManagedReferenceSubject(definition)} candidate media could not be read.`,
      },
      500,
    );
  }
}

/**
 * THE LITERAL SIDE AND HEADSHOT TREES, BY MACHINE (2026-09-28).
 *
 * `references/side/*` and `references/headshot/*` are literal route folders,
 * so Next routes every Side and Headshot URL to them and never to
 * `references/[targetView]/*`. Their compatibility adapters bind the Qwen
 * Side v8 and Headshot v3 definitions by name: exactly the 5090's lane, and
 * kept so, byte for byte. On a machine whose managed-view lane is not Qwen
 * (the DGX Spark, which reads the klein set) the same URL is served by the
 * registered lifecycle with that machine's live definition, the path every
 * other view already takes. One question decides it, the shared resolver's
 * host decision; nothing about the request picks the engine.
 */
export function routeByHostManagedReferenceLane<
  TParams extends Record<string, string>,
>(
  targetView: "side" | "headshot",
  literal: (request: Request, context: { params: Promise<TParams> }) => Promise<Response> | Response,
  registered: (
    request: Request,
    context: { params: Promise<TParams & { targetView: string }> },
  ) => Promise<Response>,
): (request: Request, context: { params: Promise<TParams> }) => Promise<Response> {
  return async (request, context) => {
    if (hostCharacterManagedReferenceEngine() === "qwen-image-edit") {
      return literal(request, context);
    }
    const params = await context.params;
    return registered(request, { params: Promise.resolve({ ...params, targetView }) });
  };
}
