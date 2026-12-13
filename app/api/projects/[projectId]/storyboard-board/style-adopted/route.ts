import { NextResponse, type NextRequest } from "next/server";

import { writeLedger } from "@/lib/director/service";
import { getProject } from "@/lib/projects/store";
import {
  resolveAdoptedLook,
  styleAdoptionLedgerFields,
  type AdoptedLook,
} from "@/lib/projects/style-adoption";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * RECORD THAT A PRODUCER CHOSE A LOOK, having compared it against others.
 *
 * This is the only style-preference history this system will have, and the
 * capability worth having is exactly this: a record of what was
 * offered and what was picked, accumulating into something a recommender could
 * one day read.
 *
 * ## Why it is its own route
 *
 * It could ride on the board PATCH that saves the contract. It does not,
 * because that route writes a HASHED board field under a busy guard and this
 * writes an advisory observation -- coupling them would put a telemetry failure
 * on the path of a save that must not fail, and would teach the board's save
 * semantics about the style catalog.
 *
 * ## Why it is not a Director mutation
 *
 * `DIRECTOR_AUTHORITY` fences `canMutateProjects` and `canQueueRenders`. This is
 * neither: it changes no project state and queues nothing. It is an
 * OBSERVATION, which is what `canReview` and `canRecommend` describe, and the
 * Director's own header says it "observes, measures, narrates and recommends".
 * The producer made the decision; this records that they made it.
 *
 * ## What it deliberately does NOT write
 *
 * `director_ledger.outcome_json`, which this observation has no use for.
 * Writing a column for its own sake is scaffolding, however tempting the name
 * is. What was
 * offered and what was chosen go in `evidence` and `thought`, which the Glass
 * Box actually displays -- so this is visible to the producer the moment it is
 * written, rather than one day if a reader is built.
 *
 * THE RULE LIVES IN `lib/projects/style-adoption.ts`, not here.
 *
 * A route module cannot be imported by the test harness -- `next/server` does
 * not resolve outside Next -- so the vocabulary this route enforces would have
 * been untestable inline, which on this project is indistinguishable from
 * unenforced. What is left here is the HTTP shape: parse, resolve, refuse or
 * write.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as {
    adoptedId?: unknown;
    comparedIds?: unknown;
    panelBeat?: unknown;
  } | null;

  const adopted = await resolveAdoptedLook(body?.adoptedId);
  if (!adopted) {
    return NextResponse.json(
      { error: "That is not a look this board offers, and not a style in your library." },
      { status: 400 },
    );
  }
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });

  const compared = (
    await Promise.all(
      (Array.isArray(body?.comparedIds) ? body.comparedIds : [])
        .map((id) => resolveAdoptedLook(id)),
    )
  ).filter((entry): entry is AdoptedLook => entry !== null);

  const beat = typeof body?.panelBeat === "string" && body.panelBeat.trim()
    ? body.panelBeat.trim().slice(0, 120)
    : null;

  const id = writeLedger({
    kind: "style-adopted",
    severity: "info",
    projectId,
    where: "design",
    ...styleAdoptionLedgerFields(adopted, compared, beat),
    recommendation: null,
    status: "observed",
  });

  return NextResponse.json({ id }, { headers: { "Cache-Control": "no-store" } });
}
