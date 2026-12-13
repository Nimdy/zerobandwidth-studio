import { NextResponse, type NextRequest } from "next/server";
import { addShot, FilmPanelShotError, LtxPackageHardwareError, type AddShotInput } from "@/lib/projects/store";
import { validateAddShotInput } from "@/lib/projects/validate";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * Adds a shot at the end of the project's order. Nothing renders.
 * Body: optional `label`, `section`, `energy`, `prompt`, `motionPrompt`, `sceneNumber`,
 * `durationSeconds`, `storyboardPanelId`, `fps`, `width`, `height` and `ltxPackageId`, validated by the
 * same rules as a shot PATCH; unset values take the project's defaults; other keys are ignored. The
 * seed is chosen at random (a `seed` is honoured only on a PATCH) and the shot is born with this
 * machine's still engine.
 * Returns 201 `{ shot }`. 400 on invalid input; 404 when the project is missing; 409 when
 * `ltxPackageId` does not run on this machine, or when `storyboardPanelId` names a Film board panel,
 * since a Film shot is built from its reviewed board.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as unknown;
  const inputError = validateAddShotInput(body);
  if (inputError) {
    return NextResponse.json({ error: inputError }, { status: 400 });
  }
  let shot: Awaited<ReturnType<typeof addShot>>;
  try {
    shot = await addShot(projectId, body as AddShotInput);
  } catch (error) {
    if (error instanceof LtxPackageHardwareError || error instanceof FilmPanelShotError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
  if (!shot) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  return NextResponse.json({ shot }, { status: 201 });
}
