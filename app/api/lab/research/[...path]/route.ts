import { matchResearchHttpRoute, type ResearchHttpRoute } from "@/lib/lab/lab-research-runs";
import { RESEARCH_HTTP_ROUTES } from "@/lib/research/server-extensions";

export const dynamic = "force-dynamic";

async function dispatch(method: "GET" | "POST", request: Request, context: { params: Promise<{ path: string[] }> }, routes: readonly ResearchHttpRoute[] = RESEARCH_HTTP_ROUTES) {
  const { path } = await context.params;
  const match = matchResearchHttpRoute(routes, method, path);
  if (!match) return Response.json({ error: "No research route answers here. Research routes exist only while their research switch is on." }, { status: 404, headers: { "cache-control": "no-store" } });
  return match.route.handle(request, match.params);
}

/**
 * GET: a read a switched-on research contributor declares under /api/lab/research/ (the server research seam,
 * lib/research/server-extensions.ts). Each contributor's route answers for itself and checks its own switch; with no
 * contributor switched on (always, in a public installation) every path is a 404. Research reads never come from a
 * Forensics case's store.
 */
export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return dispatch("GET", request, context);
}

/**
 * POST: a write a switched-on research contributor declares under /api/lab/research/ (404 when none answers; a public
 * installation declares none). A contributor that queues GPU work queues it in the existing GPU ledger, run by the existing
 * worker under the heavy-work lock and the residency guardian; its result is a research record, never a Forensics receipt.
 */
export async function POST(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return dispatch("POST", request, context);
}
