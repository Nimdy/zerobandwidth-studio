import { NextResponse, type NextRequest } from "next/server";
import {
  DestructiveMaintenanceBusyError,
  withLibrarySourceMutationMaintenance,
} from "@/lib/projects/destructive-admission";
import { LocationRenderUseError, chooseLocationRenderById } from "@/lib/projects/location-renders-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * PUT `{ runId }`: make one of this location's earlier renders its image again.
 * Refused unless the Run is this location's own succeeded
 * establishing Run, its picture still matches the digest the worker recorded,
 * nothing is rendering, and it was drawn from the record's current words.
 * Queues nothing and writes no receipt: the Run's own receipt is the image's
 * provenance.
 */
export async function PUT(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).join(",") !== "runId" || typeof body.runId !== "string") {
    return NextResponse.json({ error: "Send exactly { runId }." }, { status: 400 });
  }
  const runId = body.runId;
  try {
    return await withLibrarySourceMutationMaintenance(id, "Use an earlier location render", async () => {
      const location = await chooseLocationRenderById(id, runId);
      return NextResponse.json({ location });
    });
  } catch (error) {
    if (error instanceof LocationRenderUseError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof DestructiveMaintenanceBusyError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
