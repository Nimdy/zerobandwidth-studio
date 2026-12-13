import { NextResponse, type NextRequest } from "next/server";
import {
  LAB_CURATION_TAGS_RULE,
  LAB_NOTE_MAX,
  labCurationTags,
  listLabRunChildren,
  readLabRun,
  readLabRunIntent,
  updateLabRunCuration,
  type LabCurationPatch,
} from "@/lib/lab/lab-store";
import { measureReproduction } from "@/lib/lab/lab-reproduction-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * GET: one Lab Run with its lineage (its parent and every variant or
 * reproduction of it) and, for a reproduction, the measured difference from
 * the Run it reproduces. A read: the comparison is computed, not stored.
 */
export async function GET(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  const run = readLabRun(id);
  if (!run) return NextResponse.json({ error: "No such Lab Run." }, { status: 404 });
  /* A take deleted for good answers with what says so, and reads nothing it no longer has. */
  if (run.purgedAt) {
    return NextResponse.json({ error: `This take was deleted permanently (${run.purgedAt}); its receipt stays at /runs/${id}.`, code: "deleted", run: { runId: run.runId, purgedAt: run.purgedAt, trashedAt: run.trashedAt } }, { status: 410, headers: { "cache-control": "no-store" } });
  }
  const parent = run.parentRunId ? readLabRun(run.parentRunId) : null;
  return NextResponse.json({
    run,
    /* The closed intent it was admitted with: what "Change one thing" starts from. */
    intent: readLabRunIntent(id),
    parent,
    children: listLabRunChildren(id),
    reproduction: await measureReproduction(id),
  }, { headers: { "cache-control": "no-store" } });
}

/**
 * PATCH: the artist's curation only, a star, tags and a note. Nothing else a
 * Run carries can be changed here: its recipe is its receipt.
 */
export async function PATCH(request: NextRequest, { params }: Context) {
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Send { starred?, tags?, note? }." }, { status: 400 });
  }
  const unexpected = Object.keys(body).filter((key) => !["starred", "tags", "note"].includes(key));
  if (unexpected.length > 0) {
    return NextResponse.json({ error: `A Lab Run's curation is a star, tags and a note; ${unexpected.join(", ")} cannot change here.` }, { status: 400 });
  }
  const patch: { -readonly [K in keyof LabCurationPatch]: LabCurationPatch[K] } = {};
  if (body.starred !== undefined) {
    if (typeof body.starred !== "boolean") return NextResponse.json({ error: "starred must be true or false." }, { status: 400 });
    patch.starred = body.starred;
  }
  if (body.tags !== undefined) {
    const tags = labCurationTags(body.tags);
    if (!tags) return NextResponse.json({ error: LAB_CURATION_TAGS_RULE }, { status: 400 });
    patch.tags = tags;
  }
  if (body.note !== undefined) {
    if (typeof body.note !== "string" || body.note.length > LAB_NOTE_MAX) {
      return NextResponse.json({ error: `note must be text of up to ${LAB_NOTE_MAX} characters.` }, { status: 400 });
    }
    patch.note = body.note;
  }
  if (readLabRun(id)?.purgedAt) return NextResponse.json({ error: "This take was deleted permanently; it has no curation left to change.", code: "deleted" }, { status: 410 });
  const updated = updateLabRunCuration(id, patch);
  if (!updated) return NextResponse.json({ error: "No such Lab Run." }, { status: 404 });
  return NextResponse.json({ run: readLabRun(id) });
}
