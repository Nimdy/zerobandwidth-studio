import { NextResponse, type NextRequest } from "next/server.js";
import { readDirectorBrainRouting } from "@/lib/director/brain-routing-server";

export const dynamic = "force-dynamic";

/**
 * The Director Brain's routing explorer (`director-brain-routing-v1`; components/director-brain/brain-routing.tsx).
 * Read-only: it calls no model and writes, queues or presses nothing. Without `?projectId=` it returns the implemented
 * catalogue: every Director operation with its family, example wording, prerequisites, semantic adapter (direct or
 * card), typed-words authority (`DIRECTOR_TYPED_BOUND`), deciding and running flags, execution owner and validators,
 * and the unsupported operations with their fixed replies. With `?projectId=` it also reads that project and its
 * conversation with the existing readers and reports which semantic reading applies to it now and each studio kind's
 * availability in its current state, with the reason when it is not available. `switches.semantic` is the server's
 * `ZB_DIRECTOR_SEMANTIC` (on or off): the cards, the semantic reading and the typed-words rule hold only when it is on.
 */
export async function GET(request: NextRequest) {
  const projectId = new URL(request.url).searchParams.get("projectId") || null;
  if (projectId !== null && !/^[A-Za-z0-9_-]{1,100}$/.test(projectId)) return NextResponse.json({ error: "projectId must be a project id." }, { status: 400 });
  const body = await readDirectorBrainRouting(projectId);
  if (!body) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
