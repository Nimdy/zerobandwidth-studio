import { NextResponse, type NextRequest } from "next/server";
import { DestructiveMaintenanceBusyError } from "@/lib/projects/destructive-admission";
import { LabDeleteError, labDeleteBusyBody, purgeLabRuns } from "@/lib/lab/lab-delete-server";

export const dynamic = "force-dynamic";

/**
 * POST { ids, manifestSha256, confirmEvidence }: delete takes from the Trash
 * permanently, with everything that goes with them (lib/lab/lab-delete-server.ts).
 *
 * It runs inside the library's global destructive-maintenance fence, so while
 * anything renders it is refused with that fence's own 409
 * (DESTRUCTIVE_MAINTENANCE_BUSY, the active jobs named). It refuses, changing
 * nothing, when the manifest has moved since the dialog read it (409 with the
 * fresh one), when a take is not in the Trash or not at rest, and when a take
 * the repository cites is not confirmed by name in `confirmEvidence`.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Send { ids, manifestSha256, confirmEvidence }.", code: "invalid-request" }, { status: 400 });
  }
  const unexpected = Object.keys(body).filter((key) => !["ids", "manifestSha256", "confirmEvidence"].includes(key));
  if (unexpected.length) return NextResponse.json({ error: `A permanent delete takes ids, manifestSha256 and confirmEvidence; ${unexpected.join(", ")} is not one of them.`, code: "invalid-request" }, { status: 400 });
  try {
    const report = await purgeLabRuns({
      ids: body.ids as string[],
      manifestSha256: body.manifestSha256 as string,
      confirmEvidence: (body.confirmEvidence ?? []) as string[],
    });
    return NextResponse.json(report);
  } catch (error) {
    if (error instanceof DestructiveMaintenanceBusyError) return NextResponse.json(labDeleteBusyBody(error), { status: 409 });
    if (error instanceof LabDeleteError) return NextResponse.json(error.body(), { status: error.status });
    throw error;
  }
}
