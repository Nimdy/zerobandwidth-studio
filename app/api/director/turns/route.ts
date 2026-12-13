import { NextResponse, type NextRequest } from "next/server.js";
import { getProjectReadOnly } from "@/lib/projects/store";
import { directorCapturedTurns, directorProjectHistory } from "@/lib/director/turn-trace-read-server";
import { directorTraceStorage } from "@/lib/director/turn-trace-server";
import type { DirectorTraceOrigin, DirectorTraceState, DirectorTraceSurface } from "@/lib/director/turn-trace";

export const dynamic = "force-dynamic";

const SURFACES: readonly DirectorTraceSurface[] = ["project-conversation", "first-reply", "header-chat"];
const ORIGINS: readonly (DirectorTraceOrigin | "any")[] = ["production", "evaluation", "experiment", "unknown", "any"];
const STATES: readonly DirectorTraceState[] = ["running", "complete", "failed", "abandoned"];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/**
 * The Director Brain's turn list (`director-turn-trace-v1`; docs/DIRECTOR_ARCHITECTURE.md, Observability). Read-only:
 * it starts nothing.
 * `?projectId=` lists that project's Director turns newest first, each a captured trace or, for a turn written before
 * capture, the projection of its stored messages (`capture.source: "message-projection"`). Without a project,
 * `?scope=machine` lists header-chat turns with no project and `?scope=all` every captured turn. Filters: `surface`,
 * `origin` (production by default; `any`, `evaluation`, `experiment`, `unknown`: a turn read off its stored messages, whose origin
 * was never recorded), `state`; pages by `before` (an ISO time, the
 * response's `next`) and `limit` (≤ 100). No artist or model words are returned except the artist's words (whole) of a
 * production project turn, read through the chat's own reader.
 */
export async function GET(request: NextRequest) {
  const search = new URL(request.url).searchParams;
  const projectId = search.get("projectId"), scope = search.get("scope") ?? (projectId ? "project" : "all");
  const surface = search.get("surface"), origin = search.get("origin"), state = search.get("state"), before = search.get("before");
  const limit = Number(search.get("limit") ?? 40);
  if (surface !== null && !SURFACES.includes(surface as DirectorTraceSurface)) return NextResponse.json({ error: `surface must be one of ${SURFACES.join(", ")}.` }, { status: 400 });
  if (origin !== null && !ORIGINS.includes(origin as DirectorTraceOrigin)) return NextResponse.json({ error: `origin must be one of ${ORIGINS.join(", ")}.` }, { status: 400 });
  if (state !== null && !STATES.includes(state as DirectorTraceState)) return NextResponse.json({ error: `state must be one of ${STATES.join(", ")}.` }, { status: 400 });
  if (before !== null && !ISO.test(before)) return NextResponse.json({ error: "before must be an ISO-8601 UTC time (the previous page's next)." }, { status: 400 });
  if (!Number.isFinite(limit) || limit < 1) return NextResponse.json({ error: "limit must be a positive number (at most 100)." }, { status: 400 });
  if (scope !== "project" && scope !== "machine" && scope !== "all") return NextResponse.json({ error: "scope must be project, machine or all." }, { status: 400 });
  const storage = directorTraceStorage();
  if (projectId) {
    if (!(await getProjectReadOnly(projectId))) return NextResponse.json({ error: "Project not found." }, { status: 404 });
    const page = await directorProjectHistory(projectId, { before, limit, origin: origin as DirectorTraceOrigin | "any" | null });
    const rows = page.rows.filter(row => (!surface || row.surface === surface) && (!state || row.state === state));
    return NextResponse.json({ schema: "director-turns-v1", scope: "project", projectId, rows, next: page.next, window: page.window, storage }, { headers: { "Cache-Control": "no-store" } });
  }
  const page = directorCapturedTurns({ scope: scope === "machine" ? "machine" : "all", surface: surface as DirectorTraceSurface | null, origin: origin as DirectorTraceOrigin | "any" | null,
    state: state as DirectorTraceState | null, before, limit });
  return NextResponse.json({ schema: "director-turns-v1", scope, projectId: null, rows: page.rows.map(row => ({ ...row, preview: null })), next: page.next, window: null, storage },
    { headers: { "Cache-Control": "no-store" } });
}
