import "server-only";

import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import {
  activateWorkflowPackageJob,
  activeWorkflowPackageJobForResource,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  latestWorkflowPackageJobForResource,
  stopWorkflowPackageJobAdmission,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import {
  claimStylePreview,
  failStylePreview,
  getStyle,
  stylePreviewSourceSha256,
  stylePreviewSourceSnapshot,
} from "@/lib/projects/style-store";
import {
  createStylePreviewPayload,
  STYLE_PREVIEW_PACKAGE_ID,
  STYLE_PREVIEW_PACKAGE_REVISION,
  STYLE_PREVIEW_RESOURCE_TYPE,
  type StylePreviewIntent,
} from "@/lib/projects/style-preview-workflow-package-contract";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import { assertWorkflowPackageJobPayloadMatchesCompilationModelManifest } from "@/lib/projects/workflow-package-job-contract";
import { randomSeed } from "@/lib/utils";
import { resolveStyleSubjectFor, styleOwnSubject } from "@/lib/projects/style-input";
import type { StyleEntry } from "@/lib/projects/style-input";

/**
 * ADMISSION FOR ONE STYLE PREVIEW.
 *
 * Modelled directly on `item-workflow-package-server`, and it is the TENTH lane
 * to follow this saga: prepare immutable evidence, reserve the durable Run,
 * claim the resource by CAS, then activate. The SQLite receipt transaction is
 * atomic; the library-file step is a recoverable saga protected by the durable
 * `admitting` state.
 *
 * WHY IT IS A COPY AND NOT AN EXTRACTION, stated plainly because AGENTS.md
 * section 2 says a rule in two places is invisible to every scanner: nine lanes
 * already carry this saga, so extracting it is a nine-lane refactor of hashed
 * surfaces and would be the largest change in the tree. Adding the tenth copy is
 * the smaller risk TODAY and the larger one eventually. What is shared instead
 * is everything that could be shared without touching a receipt: the package
 * revision now has one home (`Z_IMAGE_TURBO_PACKAGE_REVISION`) rather than four.
 *
 * WHAT THIS LANE DOES NOT NEED, and therefore does not have:
 *
 *   no candidate/adoption phases -- a preview is settled or it is not;
 *   no legacy read policy -- this Recipe has never shipped an unbound payload;
 *   no raster negotiation -- the size is pinned so two styles stay comparable.
 */

export type StylePreviewPhase =
  | "idle" | "queued" | "rendering" | "completed" | "failed" | "held";

export interface StylePreviewProjection {
  readonly phase: StylePreviewPhase;
  readonly style: StyleEntry;
  readonly runId: string | null;
  readonly error: string | null;
}

export class StylePreviewAdmissionError extends Error {
  readonly code:
    | "not-found" | "active-run" | "source-conflict"
    | "package-unavailable" | "admission-held" | "internal";
  readonly status: number;
  readonly projection: StylePreviewProjection | null;

  constructor(input: {
    code: StylePreviewAdmissionError["code"];
    message: string;
    status: number;
    projection?: StylePreviewProjection | null;
    cause?: unknown;
  }) {
    super(input.message, input.cause ? { cause: input.cause } : undefined);
    this.name = "StylePreviewAdmissionError";
    this.code = input.code;
    this.status = input.status;
    this.projection = input.projection ?? null;
  }
}

export interface StylePreviewDependencies {
  getStyle: typeof getStyle;
  activeJob: typeof activeWorkflowPackageJobForResource;
  latestJob: typeof latestWorkflowPackageJobForResource;
  compile: typeof compileWorkflowPackage;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  claim: typeof claimStylePreview;
  fail: typeof failStylePreview;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  stopAdmission: typeof stopWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  ensureWorker(): void;
  randomSeed(): number;
}

const DEPENDENCIES: StylePreviewDependencies = {
  getStyle,
  activeJob: activeWorkflowPackageJobForResource,
  latestJob: latestWorkflowPackageJobForResource,
  compile: compileWorkflowPackage,
  createAdmitting: createWorkflowPackageJobAdmitting,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  claim: claimStylePreview,
  fail: failStylePreview,
  activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission,
  stopAdmission: stopWorkflowPackageJobAdmission,
  getJob,
  ensureWorker: ensureGpuJobWorker,
  randomSeed,
};

/**
 * The phase, decided by comparing the durable Run against what the STYLE says
 * about ownership -- never by the job status alone.
 *
 * `held` is the honest answer whenever those two disagree. It is not an error
 * state so much as a refusal to narrate: a queued Run that the style does not
 * own is a fact the surface should show rather than smooth over, because it is
 * how a stuck slot becomes visible instead of looking idle.
 */
function phaseFor(style: StyleEntry, job: JobRecord | null): {
  phase: StylePreviewPhase; error: string | null;
} {
  if (!job) {
    return style.previewError
      ? { phase: "failed", error: style.previewError }
      : { phase: "idle", error: null };
  }
  if (job.status === "admitting" || job.status === "queued") {
    return style.previewRunId === job.id
      ? { phase: "queued", error: null }
      : { phase: "held", error: "The queued Run no longer owns this style." };
  }
  if (job.status === "claimed" || job.status === "running") {
    return style.previewRunId === job.id
      ? { phase: "rendering", error: null }
      : { phase: "held", error: "The active Run no longer owns this style." };
  }
  if (job.status === "succeeded") {
    return style.previews.some((preview) => preview.runId === job.id)
      ? { phase: "completed", error: null }
      : { phase: "held", error: "The completed Run left no remembered render." };
  }
  return {
    phase: "failed",
    error: style.previewError ?? job.lastError ?? "The style preview render failed.",
  };
}

/** Read-only style + durable Run projection. It never starts or advances work. */
export async function projectStylePreview(
  styleId: string,
  overrides: Partial<StylePreviewDependencies> = {},
): Promise<StylePreviewProjection | null> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const style = await dependencies.getStyle(styleId);
  if (!style) return null;
  const active = dependencies.activeJob(STYLE_PREVIEW_RESOURCE_TYPE, styleId);
  const job = active ?? dependencies.latestJob(STYLE_PREVIEW_RESOURCE_TYPE, styleId);
  const state = phaseFor(style, job);
  return { phase: state.phase, style, runId: job?.id ?? null, error: state.error };
}

function admissionFailureReason(outcome: string): string {
  switch (outcome) {
    case "missing":
      return "The style was deleted while its preview Run was being admitted.";
    case "diverged":
      return "The style's tags changed while its preview Run was being admitted.";
    case "busy":
      return "Another Run already owns this style.";
    default:
      return `The style preview claim failed (${outcome}).`;
  }
}

export interface AdmitStylePreviewInput {
  readonly styleId: string;
  readonly intent: StylePreviewIntent;
}

export async function admitStylePreview(
  input: AdmitStylePreviewInput,
  overrides: Partial<StylePreviewDependencies> = {},
): Promise<StylePreviewProjection> {
  const dependencies = { ...DEPENDENCIES, ...overrides };
  const style = await dependencies.getStyle(input.styleId);
  if (!style) {
    throw new StylePreviewAdmissionError({
      code: "not-found", message: "Style not found.", status: 404,
    });
  }
  /*
   * A STYLE WITH NO TAGS COMPOSES TO NOTHING, and z-image returns a photograph
   * for an empty style prompt -- the exact silent failure this library exists
   * to make impossible. Refused here rather than rendered, because a producer
   * who gets the control back believes their style did something.
   */
  if (style.tags.length === 0 && style.styleTags.length === 0) {
    throw new StylePreviewAdmissionError({
      code: "source-conflict",
      status: 409,
      message:
        "This style has no tags, so it composes to nothing and would render the "
        + "photoreal default -- which reads as a style that worked. Add a tag first.",
    });
  }

  if (dependencies.activeJob(STYLE_PREVIEW_RESOURCE_TYPE, style.id)) {
    throw new StylePreviewAdmissionError({
      code: "active-run",
      message: "A preview of this style is already rendering.",
      status: 409,
      projection: await projectStylePreview(style.id, dependencies),
    });
  }

  const source = stylePreviewSourceSnapshot(style);
  /*
   * THE SCENE IS RESOLVED HERE, ONCE, and both halves go into the intent.
   *
   * A request that names no scene used to fall through to the control alley,
   * which is how the library ended up showing forty-odd styles on one wet
   * street -- gouache, cyanotype and sumi-e differ there in a way you have to
   * squint at. It now falls back to this style's own showcase scene. The
   * control is still reachable; it is just no longer the default for a picture
   * whose job is to show what a style looks like.
   *
   * Resolving before `createStylePreviewPayload` rather than inside it keeps the
   * composer and the payload validator reading the same fully-specified subject.
   */
  const intent = {
    ...input.intent,
    /*
     * THE ENTRY'S OWN SCENE FIRST. Re-render means redraw this picture, not
     * draw this style on something else -- see `styleOwnSubject`. Only a style
     * that has never been drawn falls through to a showcase scene, and that is
     * keyed on the NAME so a reseed does not move it.
     */
    subject: resolveStyleSubjectFor(
      style.name,
      input.intent.subject ?? styleOwnSubject(style) ?? undefined,
    ),
  };
  let payload;
  try {
    payload = createStylePreviewPayload({
      source,
      intent,
      generatedSeed: intent.seed ?? dependencies.randomSeed(),
    });
  } catch (error) {
    throw new StylePreviewAdmissionError({
      code: "source-conflict",
      message: error instanceof Error ? error.message : "The style preview source is invalid.",
      status: 409,
      cause: error,
    });
  }

  let compilation;
  try {
    compilation = await dependencies.compile({
      artifactId: STYLE_PREVIEW_PACKAGE_ID,
      expectedRevisionId: STYLE_PREVIEW_PACKAGE_REVISION,
      bindings: payload.bindings,
    });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    throw new StylePreviewAdmissionError({
      code: "package-unavailable",
      message: `The pinned style preview package is unavailable: ${
        error instanceof Error ? error.message : "unknown catalog error"
      }`,
      status: 503,
      cause: error,
    });
  }

  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      resourceType: STYLE_PREVIEW_RESOURCE_TYPE,
      resourceId: style.id,
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      initialize(created) {
        return dependencies.prepareReceipt({
          runId: created.id,
          evidenceEpoch: payload.evidenceEpoch,
          rawIntent: payload.intent,
          resource: payload.resource,
          compilation,
        });
      },
    });
  } catch (error) {
    if (error instanceof Error && (
      error.message.includes("ACTIVE_JOB_EXISTS")
      || error.message.includes("MAINTENANCE_IN_PROGRESS")
    )) {
      throw new StylePreviewAdmissionError({
        code: "active-run",
        message: error.message.includes("MAINTENANCE_IN_PROGRESS")
          ? "Library maintenance is active; no style preview Run was created."
          : "A preview of this style is already rendering.",
        status: 409,
        projection: await projectStylePreview(style.id, dependencies),
        cause: error,
      });
    }
    throw new StylePreviewAdmissionError({
      code: "internal",
      message: "The style preview Run could not be initialized.",
      status: 500,
      cause: error,
    });
  }

  const identity = { resourceType: STYLE_PREVIEW_RESOURCE_TYPE, resourceId: style.id, id: job.id };
  let claim;
  try {
    claim = await dependencies.claim(style.id, job.id, payload.resource.sourceSha256);
  } catch (error) {
    /*
     * Unknown store state is NOT proof of failure. The admitting Run stays
     * durable so startup reconciliation can replay the CAS safely -- the same
     * reasoning the item lane records, and the reason this is 503 rather than
     * 500: the work may well be fine.
     */
    try { dependencies.ensureWorker(); } catch { /* the admitting Run is the cursor */ }
    throw new StylePreviewAdmissionError({
      code: "admission-held",
      message: "The style preview Run is durably prepared, but ownership is unverified.",
      status: 503,
      projection: await projectStylePreview(style.id, dependencies),
      cause: error,
    });
  }

  if (claim.outcome !== "claimed" && claim.outcome !== "already-owned") {
    const reason = admissionFailureReason(claim.outcome);
    dependencies.failAdmission(identity, reason);
    throw new StylePreviewAdmissionError({
      code: claim.outcome === "missing" ? "not-found" : "source-conflict",
      message: reason,
      status: claim.outcome === "missing" ? 404 : 409,
      projection: await projectStylePreview(style.id, dependencies),
    });
  }

  let activated = dependencies.activate(identity);
  if (!activated) {
    const replay = dependencies.getJob(job.id);
    const mine = replay?.kind === "workflow-package"
      && replay.resourceType === identity.resourceType
      && replay.resourceId === identity.resourceId;
    if (mine && (replay.status === "queued" || replay.status === "claimed" || replay.status === "running")) {
      activated = replay;
    } else if (mine && replay.status === "admitting" && replay.stopRequested) {
      const reason = "The style preview Run was stopped before activation.";
      await dependencies.fail(style.id, job.id, reason);
      dependencies.stopAdmission(identity);
      throw new StylePreviewAdmissionError({
        code: "source-conflict",
        message: reason,
        status: 409,
        projection: await projectStylePreview(style.id, dependencies),
      });
    }
  }
  if (!activated) {
    const reason = "The style preview Run could not activate its initialized receipt.";
    await dependencies.fail(style.id, job.id, reason);
    dependencies.failAdmission(identity, reason);
    throw new StylePreviewAdmissionError({
      code: "source-conflict",
      message: reason,
      status: 409,
      projection: await projectStylePreview(style.id, dependencies),
    });
  }

  /*
   * Activation is the point of no return. A process-local kick failure cannot
   * relabel or roll back durable queued work; startup reconciliation resumes it.
   */
  try { dependencies.ensureWorker(); } catch { /* durable queue ownership is authoritative */ }
  const projection = await projectStylePreview(style.id, dependencies);
  if (!projection) {
    throw new StylePreviewAdmissionError({
      code: "admission-held",
      message: "The queued style preview exists, but its projection is unavailable.",
      status: 503,
    });
  }
  return projection;
}
