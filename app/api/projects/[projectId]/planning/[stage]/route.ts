import {
  acceptFilmPlanDraft,
  filmPlanDraftBody,
  planningResponse,
  previewFilmPlanDraft,
  readPlanningStage,
  savePlanningArtistEdit,
  previewPlanningArtistEdit,
} from "@/lib/projects/planning/planning-route-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; stage: string }> };

/**
 * One planning stage (design §3.2). A delegate: the policy and the refusals
 * live in `planning-route-server`.
 *
 * GET `?key=` lists every version of the stage's artifact for that key, newest
 * first, with findings, metrics and staleness, plus its planning jobs.
 */
export async function GET(request: Request, { params }: Ctx) {
  const { projectId, stage } = await params;
  const key = new URL(request.url).searchParams.get("key") ?? "";
  return planningResponse(() => readPlanningStage(projectId, stage, key));
}

/**
 * Saves the artist's edit of one planning stage's artifact, or previews it without writing.
 * PUT `{ key, content, confirm? }` is the artist's edit: validated by the stage's schema
 * hook, recorded as an `artist-edit` version, accepted, and locked, then projected by the stage
 * (`confirm` names hand-edited panels the projection may replace). Returns `{ artifact, projection }`.
 * Film Pitches, the Film cast and Film places may explicitly use `{ mode: "draft", baseArtifactId, key, content }`
 * to append an unaccepted, unlocked version with no projection or generation.
 * `previewOnly: true` on a Film Shots edit (with its `baseArtifactId`) returns the recomposed content
 * and writes nothing; other stages have no such preview (404).
 *
 * The Film scene timing also takes the artist's PLAN DRAFT (spec P2): `{ structure: { base, ops } }` or
 * `{ structure: { base, undo: true } }`, with `previewOnly: true` for its Review (nothing written) or without it for
 * the one accept of the new timing and every shot list, refused when any base version moved since the draft.
 * 400 on a malformed body; 404 for an unknown project or stage; 409 when the stage belongs to an earlier
 * source mode or a base moved; 413 when `content` is over 1,000,000 characters; 422 when it fails validation.
 */
export async function PUT(request: Request, { params }: Ctx) {
  const { projectId, stage } = await params;
  const body = await request.json().catch(() => undefined);
  if (body && Object.hasOwn(body, "previewOnly") && typeof body.previewOnly !== "boolean") return Response.json({ error: "previewOnly must be boolean." }, { status: 400 });
  // The artist's plan draft (spec P2): its Review writes nothing; its accept records every version or none.
  if (stage === "film-scenes" && filmPlanDraftBody(body)) {
    return planningResponse(() => body.previewOnly === true ? previewFilmPlanDraft(projectId, body) : acceptFilmPlanDraft(projectId, body));
  }
  // The Film editor's preview uses this same validation owner without accepting or writing anything.
  return planningResponse(() => body?.previewOnly === true
    ? previewPlanningArtistEdit(projectId, stage, body)
    : savePlanningArtistEdit(projectId, stage, body));
}
