import "server-only";

import path from "node:path";

import {
  characterManagedReferenceCandidateDefinition,
  readCharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-candidate-store";
import type {
  CharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-output-candidate";
import {
  characterManagedReferenceRecipeForTarget,
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  parseCharacterManagedReferenceHumanReviewInput,
  type CharacterManagedReferenceHumanReviewInput,
} from "@/lib/projects/character-managed-reference-review-contract";
import {
  CharacterManagedReferenceHumanReviewIntegrityError,
  readCharacterManagedReferenceHumanReview,
  recordCharacterManagedReferenceHumanReview,
  type CharacterManagedReferenceHumanReviewResult,
} from "@/lib/projects/character-managed-reference-review";
import {
  CHARACTER_MANAGED_REFERENCE_RUN_OUTPUT_PROJECTION_VERSION,
  type CharacterManagedReferenceHumanReviewEvidence,
  type CharacterManagedReferenceRunOutputProjection,
} from "@/lib/projects/character-managed-reference-run-output";
import {
  readExactLocalArtifactBytes,
} from "@/lib/projects/local-artifact-identity";

export type CharacterManagedReferenceRunRouteContext = {
  params: Promise<{ id: string; candidateId: string; runId: string }>;
};

export type CharacterManagedReferenceRunOutputRouteContext = {
  params: Promise<{
    id: string;
    candidateId: string;
    runId: string;
    /*
     * `contentSha`, not `sha256` — the ROUTE SEGMENT name, which cannot contain
     * digits. Next 16.2.9 silently fails to register any App Router route whose
     * dynamic segment name has a digit in it: the five `[sha256]` routes in this
     * app were the only dead GET routes in the whole tree, and renaming the
     * folder is what fixed them. Measured 2026-08-19. See the commit for the
     * elimination. Everything downstream still calls the value sha256.
     */
    contentSha: string;
  }>;
};

export interface CharacterManagedReferenceRunOutputMedia {
  readonly bytes: Uint8Array;
  readonly byteLength: number;
  readonly contentType: string;
  readonly sha256: string;
}

export interface CharacterManagedReferenceOutputRouteDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readOutputCandidate(
    runId: string,
  ): CharacterManagedReferenceOutputCandidate<TDefinition> | null;
  readReview(
    runId: string,
  ): CharacterManagedReferenceHumanReviewEvidence<TDefinition> | null;
  recordReview(
    value: CharacterManagedReferenceHumanReviewInput<TDefinition>,
  ): Promise<CharacterManagedReferenceHumanReviewResult>;
  readArtifact: typeof readExactLocalArtifactBytes;
}

export class CharacterManagedReferenceOutputRouteServiceError extends Error {
  readonly code: "not-found" | "evidence-invalid" | "artifact-drift";
  readonly status: 404 | 409;
  readonly targetView: CharacterManagedReferenceRecipe["targetView"];

  constructor(input: {
    definition: CharacterManagedReferenceRecipe;
    code: CharacterManagedReferenceOutputRouteServiceError["code"];
    status: CharacterManagedReferenceOutputRouteServiceError["status"];
    message: string;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterManagedReferenceOutputRouteServiceError";
    this.code = input.code;
    this.status = input.status;
    this.targetView = input.definition.targetView;
  }
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live or retired, from the closed catalog: a Run's output is projected and
  // reviewed under the version that made it.
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new Error(
      "Managed Character reference output route requires an exact closed-registry Recipe definition.",
    );
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function defaultDependencies<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): CharacterManagedReferenceOutputRouteDependencies<TDefinition> {
  return {
    readOutputCandidate: (runId) =>
      readCharacterManagedReferenceOutputCandidate(definition, runId),
    readReview: (runId) =>
      readCharacterManagedReferenceHumanReview(definition, runId),
    recordReview: (value) =>
      recordCharacterManagedReferenceHumanReview(definition, value),
    readArtifact: readExactLocalArtifactBytes,
  };
}

function outputHref(
  definition: CharacterManagedReferenceRecipe,
  input: {
    readonly characterId: string;
    readonly candidateId: string;
    readonly runId: string;
    readonly sha256: string;
  },
): string {
  return [
    "/api/characters",
    encodeURIComponent(input.characterId),
    `references/${definition.targetView}/candidates`,
    encodeURIComponent(input.candidateId),
    "runs",
    encodeURIComponent(input.runId),
    "output",
    encodeURIComponent(input.sha256),
  ].join("/");
}

function contentType(filename: string): string {
  switch (path.extname(filename).toLowerCase()) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    default:
      return "application/octet-stream";
  }
}

function serviceError(
  definition: CharacterManagedReferenceRecipe,
  input: Omit<
    ConstructorParameters<typeof CharacterManagedReferenceOutputRouteServiceError>[0],
    "definition"
  >,
): CharacterManagedReferenceOutputRouteServiceError {
  return new CharacterManagedReferenceOutputRouteServiceError({
    definition,
    ...input,
  });
}

function exactOutputCandidate<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  characterId: string,
  candidateId: string,
  runId: string,
  dependencies: CharacterManagedReferenceOutputRouteDependencies<TDefinition>,
): CharacterManagedReferenceOutputCandidate<TDefinition> {
  let candidate: CharacterManagedReferenceOutputCandidate<TDefinition> | null;
  try {
    candidate = dependencies.readOutputCandidate(runId);
  } catch (error) {
    throw serviceError(definition, {
      code: "evidence-invalid",
      status: 409,
      message: `${subject(definition)} output candidate evidence is invalid.`,
      cause: error,
    });
  }
  if (
    !candidate
    || candidate.characterId !== characterId
    || candidate.candidateId !== candidateId
    || candidate.runId !== runId
  ) {
    throw serviceError(definition, {
      code: "not-found",
      status: 404,
      message: `${subject(definition)} Run output was not found.`,
    });
  }
  return candidate;
}

function exactReview<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  runId: string,
  dependencies: CharacterManagedReferenceOutputRouteDependencies<TDefinition>,
): CharacterManagedReferenceHumanReviewEvidence<TDefinition> | null {
  try {
    return dependencies.readReview(runId);
  } catch (error) {
    throw serviceError(definition, {
      code: "evidence-invalid",
      status: 409,
      message:
        `${subject(definition)} Run receipt or Human Review evidence is invalid.`,
      cause: error,
    });
  }
}

/** Pure projection with a content-addressed media URL and no local locator. */
export function projectCharacterManagedReferenceRunOutput<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  characterId: string,
  candidateId: string,
  runId: string,
  dependencyOverrides: Partial<
    CharacterManagedReferenceOutputRouteDependencies<TDefinition>
  > = {},
): CharacterManagedReferenceRunOutputProjection<TDefinition> {
  definition = (characterManagedReferenceCandidateDefinition(definition, candidateId) ?? definition) as TDefinition;
  exactDefinition(definition);
  const dependencies = {
    ...defaultDependencies(definition),
    ...dependencyOverrides,
  };
  const candidate = exactOutputCandidate(
    definition,
    characterId,
    candidateId,
    runId,
    dependencies,
  );
  const review = exactReview(definition, runId, dependencies);
  if (
    review
    && (
      review.characterId !== candidate.characterId
      || review.candidateId !== candidate.candidateId
      || review.runId !== candidate.runId
      || review.outputCandidateSha256 !== candidate.outputCandidateSha256
      || review.outputReceiptEventId !== candidate.outputReceiptEventId
      || review.outputSha256 !== candidate.artifact.sha256
    )
  ) {
    throw serviceError(definition, {
      code: "evidence-invalid",
      status: 409,
      message:
        `${subject(definition)} Human Review does not match the exact Run output.`,
    });
  }
  return Object.freeze({
    version: CHARACTER_MANAGED_REFERENCE_RUN_OUTPUT_PROJECTION_VERSION,
    status: review ? "reviewed" : "awaiting-human-review",
    characterId: candidate.characterId,
    targetView: candidate.targetView,
    candidateId: candidate.candidateId,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: candidate.acceptanceId,
    acceptanceSha256: candidate.acceptanceSha256,
    runId: candidate.runId,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceipt: Object.freeze({
      eventId: candidate.outputReceiptEventId,
      sha256: candidate.artifact.sha256,
      byteLength: candidate.artifact.byteLength,
      mediaKind: "image" as const,
    }),
    output: Object.freeze({
      href: outputHref(definition, {
        characterId: candidate.characterId,
        candidateId: candidate.candidateId,
        runId: candidate.runId,
        sha256: candidate.artifact.sha256,
      }),
      contentSha256: candidate.artifact.sha256,
    }),
    humanReviewProtocol: Object.freeze({
      version: definition.review.version,
      responses: definition.review.responses,
      questions: definition.review.questions,
      deterministicRule: definition.review.deterministicRule,
    }),
    review,
  });
}

/** Resolve and rehash only the exact output named by run + candidate + digest. */
export async function readCharacterManagedReferenceRunOutputMedia<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  characterId: string,
  candidateId: string,
  runId: string,
  sha256: string,
  dependencyOverrides: Partial<
    CharacterManagedReferenceOutputRouteDependencies<TDefinition>
  > = {},
): Promise<CharacterManagedReferenceRunOutputMedia> {
  definition = (characterManagedReferenceCandidateDefinition(definition, candidateId) ?? definition) as TDefinition;
  exactDefinition(definition);
  const dependencies = {
    ...defaultDependencies(definition),
    ...dependencyOverrides,
  };
  const candidate = exactOutputCandidate(
    definition,
    characterId,
    candidateId,
    runId,
    dependencies,
  );
  if (sha256 !== candidate.artifact.sha256) {
    throw serviceError(definition, {
      code: "not-found",
      status: 404,
      message: `${subject(definition)} Run output was not found.`,
    });
  }
  exactReview(definition, runId, dependencies);
  try {
    const observed = await dependencies.readArtifact(candidate.artifact.ref, {
      sha256: candidate.artifact.sha256,
      byteLength: candidate.artifact.byteLength,
    });
    return Object.freeze({
      bytes: observed.bytes,
      byteLength: observed.byteLength,
      contentType: contentType(candidate.artifact.ref.filename),
      sha256: observed.sha256,
    });
  } catch (error) {
    throw serviceError(definition, {
      code: "artifact-drift",
      status: 409,
      message:
        `${subject(definition)} Run output bytes no longer match their receipt.`,
      cause: error,
    });
  }
}

function json(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store");
  return Response.json(body, { ...init, headers });
}

function errorResponse(
  error: unknown,
  fallback: string,
): Response {
  if (error instanceof CharacterManagedReferenceOutputRouteServiceError) {
    return json(
      { error: error.message, code: error.code },
      { status: error.status },
    );
  }
  if (error instanceof CharacterManagedReferenceHumanReviewIntegrityError) {
    return json(
      {
        error: `${subject(
          characterManagedReferenceRecipeForTarget(error.targetView)!,
        )} Human Review evidence is invalid.`,
        code: "evidence-invalid",
      },
      { status: 409 },
    );
  }
  return json({ error: fallback, code: "internal-error" }, { status: 500 });
}

/** Projection/media reads plus the separate exact-output Human Review command. */
export function createCharacterManagedReferenceOutputRouteHandlers<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  dependencyOverrides: Partial<
    CharacterManagedReferenceOutputRouteDependencies<TDefinition>
  > = {},
) {
  exactDefinition(definition);
  /*
   * THE HANDLERS CARRY NO DEPENDENCIES OF THEIR OWN (2026-09-06). This factory
   * used to build `{ ...defaultDependencies(definition), ...overrides }` once,
   * for the LIVE definition, and hand that object to every call below; each
   * function then resolved the candidate's own version by id and merged its
   * own defaults under the handed-in object, so the live-bound reads won and a
   * promoted retired result answered 409 "Run receipt or Human Review evidence
   * is invalid" through both route trees (Zero's Side, the morning after the
   * bump to registry 15). Only the caller's overrides pass through now; the
   * functions build their defaults from the version they resolve.
   */
  const recordReview = dependencyOverrides.recordReview
    ?? ((value: CharacterManagedReferenceHumanReviewInput<TDefinition>) =>
      recordCharacterManagedReferenceHumanReview(definition, value));
  return {
    async PROJECT(
      _request: Request,
      { params }: CharacterManagedReferenceRunRouteContext,
    ): Promise<Response> {
      try {
        const { id, candidateId, runId } = await params;
        return json(projectCharacterManagedReferenceRunOutput(
          definition,
          id,
          candidateId,
          runId,
          dependencyOverrides,
        ));
      } catch (error) {
        return errorResponse(
          error,
          `${subject(definition)} Run output could not be projected.`,
        );
      }
    },

    async OUTPUT(
      _request: Request,
      { params }: CharacterManagedReferenceRunOutputRouteContext,
    ): Promise<Response> {
      try {
        const { id, candidateId, runId, contentSha: sha256 } = await params;
        const media = await readCharacterManagedReferenceRunOutputMedia(
          definition,
          id,
          candidateId,
          runId,
          sha256,
          dependencyOverrides,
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
        return errorResponse(
          error,
          `${subject(definition)} Run output bytes could not be read.`,
        );
      }
    },

    async REVIEW(
      request: Request,
      { params }: CharacterManagedReferenceRunRouteContext,
    ): Promise<Response> {
      let body: unknown;
      try {
        body = JSON.parse(await request.text()) as unknown;
      } catch {
        return json(
          {
            error: `${subject(definition)} Human Review must be valid JSON.`,
            code: "invalid-json",
          },
          { status: 400 },
        );
      }
      let route: { id: string; candidateId: string; runId: string };
      try {
        route = await params;
      } catch (error) {
        return errorResponse(
          error,
          `${subject(definition)} Human Review route identity could not be read.`,
        );
      }
      const { id, candidateId, runId } = route;
      // The review is parsed under the candidate's own version (its questions).
      const own = (characterManagedReferenceCandidateDefinition(definition, candidateId) ?? definition) as TDefinition;
      const input = parseCharacterManagedReferenceHumanReviewInput(
        own,
        body,
      );
      if (!input) {
        return json(
          {
            error:
              `${subject(definition)} Human Review is malformed, incomplete, or contains unsupported authority.`,
            code: "invalid-review",
          },
          { status: 400 },
        );
      }
      if (
        input.characterId !== id
        || input.candidateId !== candidateId
        || input.runId !== runId
      ) {
        return json(
          {
            error:
              `${subject(definition)} Human Review path does not match its exact command.`,
            code: "path-mismatch",
          },
          { status: 400 },
        );
      }
      try {
        const result = await recordReview(input);
        const projection = projectCharacterManagedReferenceRunOutput(
          definition,
          id,
          candidateId,
          runId,
          dependencyOverrides,
        );
        return json(
          { result, projection },
          { status: result.inserted ? 201 : 200 },
        );
      } catch (error) {
        return errorResponse(
          error,
          `${subject(definition)} Human Review could not be recorded.`,
        );
      }
    },
  };
}
