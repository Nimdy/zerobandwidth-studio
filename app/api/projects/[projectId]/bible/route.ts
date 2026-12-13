import { NextResponse, type NextRequest } from "next/server";
import { ProjectBibleError, projectBibleProjection, readProjectBibleSection } from "@/lib/projects/project-bible-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

function failure(error: unknown) {
  if (error instanceof ProjectBibleError) return NextResponse.json({ error: error.message }, { status: error.status });
  /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
  console.error("A Project Bible request failed", error);
  return NextResponse.json({ error: "The Project Bible could not be read." }, { status: 500 });
}

/** GET: what the Director has read of the manifest, section by section. A pure read. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  try {
    const { projectId } = await params;
    return NextResponse.json({ bible: await projectBibleProjection(projectId) });
  } catch (error) {
    return failure(error);
  }
}

/**
 * POST: read one section on the local brain, the one named by
 * `{ sectionIndex }` or else the first not read. A planning write: no job, no
 * receipt, nothing queued; the pass is recorded like every writers' room pass.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { projectId } = await params;
    const body = (await request.json().catch(() => null)) as { sectionIndex?: unknown } | null;
    const sectionIndex = body?.sectionIndex;
    if (sectionIndex !== undefined && (typeof sectionIndex !== "number" || !Number.isInteger(sectionIndex) || sectionIndex < 1)) {
      return NextResponse.json({ error: "sectionIndex must be a whole number from 1." }, { status: 400 });
    }
    const result = await readProjectBibleSection(projectId, { sectionIndex: sectionIndex as number | undefined });
    return NextResponse.json({ bible: result.view, readSection: result.readSection });
  } catch (error) {
    return failure(error);
  }
}
