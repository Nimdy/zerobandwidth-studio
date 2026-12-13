import { NextResponse } from "next/server";
import { readCanvasValidationPreflight } from "@/lib/projects/canvas-validation-preflight-server";
import { commitCanvasValidationSuite } from "@/lib/projects/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/** Exact no-write/no-GPU preview for the Canvas Core 8 validation suite. */
export async function GET(_request: Request, { params }: Ctx) {
  const { projectId } = await params;
  const preflight = await readCanvasValidationPreflight(projectId);
  if (!preflight) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  return NextResponse.json({ preflight });
}

/** Apply only the exact Blueprint hash returned by GET. Configuration only; no GPU work. */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (
    !body
    || Array.isArray(body)
    || Object.keys(body).length !== 1
    || typeof body.blueprintSha256 !== "string"
    || !/^[0-9a-f]{64}$/.test(body.blueprintSha256)
  ) {
    return NextResponse.json(
      { error: "blueprintSha256 is required and must be the only command field." },
      { status: 400 },
    );
  }
  const preflight = await readCanvasValidationPreflight(projectId);
  if (!preflight) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  if (body.blueprintSha256 !== preflight.blueprintSha256) {
    return NextResponse.json(
      { error: "The Canvas inventory or source project changed. Refresh the exact preview.", preflight },
      { status: 409 },
    );
  }
  if (!preflight.applyAllowed) {
    return NextResponse.json(
      { error: "The exact preview has unresolved required inventory.", preflight },
      { status: 409 },
    );
  }
  const commit = await commitCanvasValidationSuite(preflight);
  const status = commit.outcome === "created"
    ? 201
    : commit.outcome === "replayed"
      ? 200
      : commit.outcome === "missing"
        ? 404
        : 409;
  return NextResponse.json(
    {
      ...commit,
      audit: {
        blueprintSha256: preflight.blueprintSha256,
        sourceProjectId: preflight.sourceProject.id,
        projectIds: commit.projects.map((project) => project.id),
        projectsCreated: commit.outcome === "created" ? commit.projects.length : 0,
        jobsCreated: 0,
        readbackVerified: commit.outcome === "created" || commit.outcome === "replayed",
      },
    },
    { status },
  );
}
