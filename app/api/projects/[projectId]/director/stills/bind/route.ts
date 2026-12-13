import {
  DirectorStillBindError,
  bindDirectorStills,
  directorStillEngineChoices,
} from "@/lib/projects/planning/director-stills-server";
import { isStillEngine, type StillEngine } from "@/lib/projects/still-engine";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ projectId: string }> };

function ids(value: unknown, field: string): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > 512 || value.some((entry) => typeof entry !== "string" || !entry.trim() || entry.length > 200)) {
    throw new DirectorStillBindError(`${field} must be a list of shot ids.`, 400);
  }
  return [...new Set(value as string[])];
}

function stillEngine(value: unknown): StillEngine | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isStillEngine(value)) throw new DirectorStillBindError("stillEngine must name a still model this Cockpit knows.", 400);
  return value;
}

/**
 * GET — the still models this machine can bind the Director's stills with, and
 * the one a bind with no model named uses. Read-only; the planning card's
 * still-model picker lists exactly these.
 */
export async function GET() {
  return Response.json(directorStillEngineChoices());
}

/**
 * POST — bind the Director's still directions (design §7.6, S27).
 *
 * For each built shot of a planned panel (or only `shotIds`), drafts the
 * still direction from the panel's plan -- its words by form and pronoun, the
 * group finish, the frame's depth clause, confirmed wardrobe last, and no
 * "Use Image" line -- with the panel's drawing as the composition, and accepts
 * it through the same preview and accept every still direction takes. Text
 * and bindings only: nothing is rendered, and rendering stays the existing
 * labelled render routes. `confirmShotIds` names shots whose hand-edited panel
 * or existing direction the artist agreed to bind over. `stillEngine` names
 * the still model the bound shots draw with; absent is FLUX.2 klein base where
 * this machine draws with it, and a named model this machine cannot draw with
 * is refused before anything binds. Film shots are never bound here: each is
 * reported `refused`, because a Film still's exact instruction and ordered
 * images are reviewed on Still.
 */
export async function POST(request: Request, { params }: Context) {
  try {
    const { projectId } = await params;
    const text = await request.text();
    let body: unknown = {};
    if (text.trim()) {
      try { body = JSON.parse(text) as unknown; }
      catch { throw new DirectorStillBindError("The request body must be valid JSON.", 400); }
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new DirectorStillBindError("The request body must be a JSON object.", 400);
    const raw = body as Record<string, unknown>;
    const engine = stillEngine(raw.stillEngine);
    return Response.json(await bindDirectorStills(projectId, {
      shotIds: ids(raw.shotIds, "shotIds"),
      confirmShotIds: ids(raw.confirmShotIds, "confirmShotIds"),
      ...(engine ? { stillEngine: engine } : {}),
    }));
  } catch (error) {
    if (error instanceof DirectorStillBindError) return Response.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Binding the Director's stills failed", error);
    return Response.json({ error: "The Director's stills could not be bound." }, { status: 500 });
  }
}
