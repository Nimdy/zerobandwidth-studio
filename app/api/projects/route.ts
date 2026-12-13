import { NextResponse, type NextRequest } from "next/server";
import { createProject, listProjects } from "@/lib/projects/store";
import type { CreateProjectInput } from "@/lib/projects/contracts";
import { validateCreateProjectInput } from "@/lib/projects/validate";
import { ltxModelWeightsHostRefusal } from "@/lib/projects/ltx-run-package";

export const dynamic = "force-dynamic";

/**
 * Lists every project, most recently updated first.
 * Returns `{ projects }`, each a full project record with its shots. Writes nothing.
 */
export async function GET() {
  const projects = await listProjects();
  return NextResponse.json({ projects });
}

/**
 * Creates a project. Nothing renders.
 * Body: `name` (1–120 characters) and optional setup fields: `kind` ("music-video" or "visual"),
 * `castPolicy` ("none", "single" or "ensemble"), `targetDurationSeconds`, `songTitle`, `genre`, `mood`,
 * `colorWorld`, `visualRule`, `aspect`, `fps`, `defaultDurationSeconds`, `defaultMode`, `negativePreset`,
 * `customNegative`, `promptEnhance`, `renderQuality`, `ltxRenderBudgetId`, `styleCatalogId` (a named
 * look, resolved and locked at creation), `filmLook` (overrides that look's grade), `brief`,
 * `directorCastsLibrary` and `ltxModelWeights` ("int8" or "bf16": the weights its clips render with).
 * Returns 201 `{ project }`; 400 on invalid input or a look this studio does not offer; 409 for BF16 weights on a
 * machine that does not run them.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as unknown;
  const invalid = validateCreateProjectInput(body);
  if (invalid) {
    return NextResponse.json(
      { error: invalid },
      { status: 400 },
    );
  }
  const weightsRefusal = ltxModelWeightsHostRefusal((body as CreateProjectInput).ltxModelWeights);
  if (weightsRefusal) return NextResponse.json({ error: weightsRefusal }, { status: 409 });
  const project = await createProject(body as CreateProjectInput);
  return NextResponse.json({ project }, { status: 201 });
}
